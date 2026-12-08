import { createCrackleBuffer, createWhiteBuffer, makeImpulse, mtof, rampTo, softClipCurve } from './dsp';
import { CHORD_TONES, STYLES, STYLE_LIST, type PadOptions, type StyleDef, type StyleId, type Voices } from './styles';

const LOOKAHEAD = 0.6; // seconds of audio scheduled ahead of the playhead
/** With shuffle on, move to another style after roughly this long. */
const SHUFFLE_SECONDS = 8 * 60;
const BREAK_TEMPO = 1.08;
const BREAK_BRIGHTNESS = 1.2;

// The scheduler ticks from a Worker: worker timers are not throttled like
// main-thread timers in background tabs, so the music keeps flowing.
const TICKER_SRC =
  "let id=null;onmessage=e=>{if(e.data==='start'){if(id===null)id=setInterval(()=>postMessage(0),50)}else{clearInterval(id);id=null}}";

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

/**
 * Endless generative music in four styles (see styles.ts). The generator owns the
 * clock, harmony and instruments; each style decides what to play on every 16th note.
 * Everything is synthesised with the Web Audio API, so no files or licences are needed.
 */
export class MusicGenerator implements Voices {
  readonly output: GainNode;
  private readonly bus: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly drums: GainNode;
  private readonly keysBus: GainNode;
  private readonly keysIn: BiquadFilterNode;
  private readonly reverbSend: GainNode;
  private readonly reverbReturn: GainNode;
  private readonly wow: GainNode;
  private readonly crackleGain: GainNode;
  private readonly white: AudioBuffer;
  private readonly crackle: AudioBuffer;

  /** Sources still scheduled or sounding, so a stop can silence long pad tails. */
  private readonly live = new Set<AudioScheduledSourceNode>();
  private crackleSrc: AudioBufferSourceNode | null = null;
  private ticker: Worker | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | undefined;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  private style: StyleDef = STYLES.lofi;
  private pendingStyle: StyleDef | null = null;
  private shuffle = false;
  /** Set while a calm break has swapped in Ambient Drift: the style to return to. */
  private styleAfterBreak: StyleDef | null = null;
  private styleStartedAt = 0;
  private energy = 1;
  private key = 0;
  private progression = STYLES.lofi.progressions[0];
  private chordIndex = -1;
  private loops = 0;
  private step = 0;
  private nextTime = 0;
  private dropDrums = false;
  private melodyNotes: number[] = [];
  private melodyIndex = 0;

  /** Called whenever the playing style changes (including shuffle moves). */
  onStyleChange: (style: StyleId) => void = () => {};

  constructor(private readonly ctx: AudioContext) {
    this.output = ctx.createGain();
    this.output.gain.value = 0;

    this.bus = ctx.createGain();
    this.bus.gain.value = 0.55;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = this.style.tone;
    this.tone.Q.value = 0.4;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClipCurve();
    shaper.oversample = '2x';
    this.bus.connect(this.tone).connect(shaper).connect(this.output);

    this.drums = ctx.createGain();
    this.drums.connect(this.bus);

    this.keysIn = ctx.createBiquadFilter();
    this.keysIn.type = 'lowpass';
    this.keysIn.frequency.value = 2200;
    this.keysBus = ctx.createGain();
    this.keysBus.connect(this.keysIn).connect(this.bus);

    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 2.8);
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = this.style.reverb;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.5;
    this.reverbSend.connect(reverb).connect(this.reverbReturn).connect(this.bus);

    // Slow pitch drift ("tape wow") shared by tonal voices.
    const wowLfo = ctx.createOscillator();
    wowLfo.frequency.value = 0.35;
    this.wow = ctx.createGain();
    this.wow.gain.value = 7; // cents
    wowLfo.connect(this.wow);
    wowLfo.start();

    this.crackleGain = ctx.createGain();
    this.crackleGain.gain.value = 0; // off until setCrackle(true)
    const crackleHp = ctx.createBiquadFilter();
    crackleHp.type = 'highpass';
    crackleHp.frequency.value = 1200;
    this.crackleGain.connect(crackleHp).connect(this.output);

    this.white = createWhiteBuffer(ctx, 1);
    this.crackle = createCrackleBuffer(ctx);
  }

  get currentStyle(): StyleId {
    return (this.pendingStyle ?? this.style).id;
  }

  /** Switch style (user choice). While playing, the change lands on the next bar line. */
  setStyle(id: StyleId) {
    const next = STYLES[id];
    // Picked during a calm break: play it now and keep it after the break too.
    if (this.styleAfterBreak) this.styleAfterBreak = next;
    this.queueStyle(next);
  }

  private queueStyle(next: StyleDef) {
    if (!this.running) {
      this.applyStyle(next);
    } else if (next !== this.style || this.pendingStyle) {
      this.pendingStyle = next === this.style ? null : next;
    }
  }

  setShuffle(on: boolean) {
    if (on === this.shuffle) return;
    this.shuffle = on;
    this.styleStartedAt = this.ctx.currentTime;
  }

  /**
   * Breaks either switch to calm Ambient Drift (and back to the previous style
   * afterwards) or play the same style a little brighter and faster.
   */
  setBreak(isBreak: boolean, calm: boolean) {
    const wantCalm = isBreak && calm;
    this.energy = isBreak && !calm ? 1.4 : 1;
    if (wantCalm && !this.styleAfterBreak) {
      this.styleAfterBreak = this.pendingStyle ?? this.style;
      this.queueStyle(STYLES.ambient);
    } else if (!wantCalm && this.styleAfterBreak) {
      const back = this.styleAfterBreak;
      this.styleAfterBreak = null;
      this.queueStyle(back);
    }
    this.updateTone();
  }

  /** Vinyl crackle texture, separate from the noise layer. */
  setCrackle(on: boolean) {
    this.crackleGain.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.15);
  }

  get modRate() {
    return (this.pendingStyle ?? this.style).modRate;
  }

  start() {
    clearTimeout(this.stopTimer);
    if (!this.running) {
      this.running = true;
      if (this.shuffle && !this.styleAfterBreak) this.applyStyle(pick(STYLE_LIST));
      this.key = Math.floor(Math.random() * 12);
      this.resetHarmony();
      this.step = 0;
      this.dropDrums = false;
      this.nextTime = this.ctx.currentTime + 0.1;
      this.styleStartedAt = this.ctx.currentTime;

      this.crackleSrc = this.ctx.createBufferSource();
      this.crackleSrc.buffer = this.crackle;
      this.crackleSrc.loop = true;
      this.crackleSrc.connect(this.crackleGain);
      this.crackleSrc.start();
      this.startTicker();
    }
    rampTo(this.output.gain, 1, this.ctx, 1.2);
  }

  stop() {
    if (!this.running) return;
    rampTo(this.output.gain, 0, this.ctx, 0.8);
    clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      this.running = false;
      this.stopTicker();
      this.crackleSrc?.stop();
      this.crackleSrc?.disconnect();
      this.crackleSrc = null;
      // Silence anything still ringing (ambient pads last ~20 s) so it can't
      // reappear if playback restarts soon.
      for (const src of this.live) {
        try {
          src.stop();
        } catch {
          /* not started */
        }
      }
      this.live.clear();
      if (this.pendingStyle) this.applyStyle(this.pendingStyle);
    }, 1000);
  }

  // ---------- scheduling ----------

  private applyStyle(style: StyleDef) {
    this.style = style;
    this.pendingStyle = null;
    this.styleStartedAt = this.ctx.currentTime;
    this.reverbReturn.gain.setTargetAtTime(style.reverb, this.ctx.currentTime, 0.5);
    this.updateTone();
    this.resetHarmony();
    this.onStyleChange(style.id);
  }

  private resetHarmony() {
    this.progression = pick(this.style.progressions);
    this.chordIndex = -1;
    this.loops = 0;
    const base = 60 + this.key;
    this.melodyNotes = [12, 24]
      .flatMap((oct) => this.style.scale.map((s) => base + oct + s))
      .filter((n) => n >= 70 && n <= 90);
    this.melodyIndex = Math.floor(this.melodyNotes.length / 2);
  }

  private updateTone() {
    const cutoff = this.style.tone * (this.energy > 1 ? BREAK_BRIGHTNESS : 1);
    this.tone.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.8);
  }

  private startTicker() {
    try {
      if (!this.ticker) {
        const url = URL.createObjectURL(new Blob([TICKER_SRC], { type: 'text/javascript' }));
        this.ticker = new Worker(url);
        URL.revokeObjectURL(url);
        this.ticker.onmessage = () => this.schedule();
      }
      this.ticker.postMessage('start');
    } catch {
      this.fallbackTimer = setInterval(() => this.schedule(), 50);
    }
    this.schedule();
  }

  private stopTicker() {
    this.ticker?.postMessage('stop');
    clearInterval(this.fallbackTimer);
  }

  private get sixteenth() {
    return 60 / (this.style.bpm * (this.energy > 1 ? BREAK_TEMPO : 1)) / 4;
  }

  private schedule() {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    if (this.nextTime < now - 0.2) this.nextTime = now + 0.05; // recover after a stall
    while (this.nextTime < now + LOOKAHEAD) {
      this.playStep(this.nextTime);
      this.nextTime += this.sixteenth;
      this.step++;
    }
  }

  private playStep(t: number) {
    let s = this.step % 16;

    if (s === 0) {
      if (this.shuffle && !this.styleAfterBreak && !this.pendingStyle && t - this.styleStartedAt >= SHUFFLE_SECONDS) {
        this.pendingStyle = pick(STYLE_LIST.filter((x) => x !== this.style));
      }
      if (this.pendingStyle) {
        this.applyStyle(this.pendingStyle);
        this.step = 0; // start the new style on a clean downbeat
        s = 0;
      }
    }

    const style = this.style;
    const bar = Math.floor(this.step / 16);
    const chordChange = s === 0 && bar % style.barsPerChord === 0;

    if (s === 0) {
      if (bar % 4 === 0) this.dropDrums = style.breakdowns && bar > 0 && Math.random() < 0.12;
      if (chordChange) this.nextChord();
    }

    const [degree, quality] = this.progression[Math.max(0, this.chordIndex)];
    const sixteenth = this.sixteenth;
    style.play(this, {
      s,
      bar,
      t,
      swung: s % 2 === 1 ? t + sixteenth * style.swing : t,
      beat: sixteenth * 4,
      sixteenth,
      chordChange,
      root: 48 + ((this.key + degree) % 12),
      tones: CHORD_TONES[quality],
      energy: this.energy,
      dropDrums: this.dropDrums,
    });
  }

  private nextChord() {
    this.chordIndex++;
    if (this.chordIndex >= this.progression.length) {
      this.chordIndex = 0;
      this.loops++;
      if (this.loops % 2 === 0 && Math.random() < 0.4 && this.style.progressions.length > 1) {
        this.progression = pick(this.style.progressions.filter((p) => p !== this.progression));
      }
    }
  }

  melodyNote(): number {
    this.melodyIndex = Math.min(this.melodyNotes.length - 1, Math.max(0, this.melodyIndex + Math.floor(rand(-2, 3))));
    return this.melodyNotes[this.melodyIndex];
  }

  // ---------- voices ----------

  private track<T extends AudioScheduledSourceNode>(src: T, wow = false): T {
    this.live.add(src);
    if (wow && src instanceof OscillatorNode) this.wow.connect(src.detune);
    src.addEventListener('ended', () => {
      this.live.delete(src);
      if (wow && src instanceof OscillatorNode) {
        try {
          this.wow.disconnect(src.detune);
        } catch {
          /* already disconnected */
        }
      }
    });
    return src;
  }

  private osc(type: OscillatorType, freq: number, wow = false) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    return this.track(o, wow);
  }

  /** Electric-piano-ish tone: sine body plus a quickly decaying "tine" overtone. */
  epiano(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx;
    const f = mtof(midi);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.012);
    amp.gain.setTargetAtTime(vel * 0.35, t + 0.012, 0.6);
    amp.gain.setTargetAtTime(0, t + dur, 0.25);
    const body = this.osc('sine', f, true);
    body.detune.value = rand(-4, 4);
    const tine = this.osc('triangle', f * 2, true);
    const tineAmp = ctx.createGain();
    tineAmp.gain.setValueAtTime(0.3, t);
    tineAmp.gain.setTargetAtTime(0, t, 0.12);
    body.connect(amp);
    tine.connect(tineAmp).connect(amp);
    amp.connect(this.keysBus);
    amp.connect(this.reverbSend);
    const end = t + dur + 1.5;
    body.start(t);
    tine.start(t);
    body.stop(end);
    tine.stop(end);
  }

  /** Felt piano: soft hammer, warm body, natural decay (shorter for high notes). */
  piano(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx;
    const f = mtof(midi);
    const decay = Math.max(1.2, 4 - (midi - 48) * 0.06);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.006);
    amp.gain.exponentialRampToValueAtTime(vel * 0.05, t + decay);
    amp.gain.setTargetAtTime(0, t + dur, 0.35);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(6000, f * 7), t);
    lp.frequency.exponentialRampToValueAtTime(Math.min(3000, f * 3), t + 0.6);
    const body = this.osc('triangle', f);
    const fund = this.osc('sine', f);
    const fundAmp = ctx.createGain();
    fundAmp.gain.value = 0.8;
    body.detune.value = rand(-3, 3);
    body.connect(lp);
    fund.connect(fundAmp).connect(lp);
    lp.connect(amp);
    amp.connect(this.keysBus);
    amp.connect(this.reverbSend);
    const end = t + Math.min(dur + 1.5, decay + 0.5);
    body.start(t);
    fund.start(t);
    body.stop(end);
    fund.stop(end);
  }

  pad(midi: number, t: number, dur: number, level: number, opts: PadOptions = {}) {
    const { attack = Math.min(1.2, dur / 2), release = 0.8, wave = 'sawtooth', cutoff = 900 } = opts;
    const ctx = this.ctx;
    const osc = this.osc(wave, mtof(midi), true);
    osc.detune.value = rand(-6, 6);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + attack);
    amp.gain.setTargetAtTime(0, t + dur, release);
    osc.connect(lp).connect(amp);
    amp.connect(this.keysBus);
    amp.connect(this.reverbSend);
    osc.start(t);
    osc.stop(t + dur + release * 5);
  }

  bass(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx;
    const f = mtof(midi);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.015);
    amp.gain.setTargetAtTime(vel * 0.6, t + 0.02, 0.3);
    amp.gain.setTargetAtTime(0, t + dur, 0.08);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const o1 = this.osc('sine', f);
    const o2 = this.osc('triangle', f);
    const o2Amp = ctx.createGain();
    o2Amp.gain.value = 0.3;
    o1.connect(amp);
    o2.connect(o2Amp).connect(amp);
    amp.connect(lp).connect(this.bus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.6);
    o2.stop(t + dur + 0.6);
  }

  /** Short synth pluck with a closing filter, for arpeggios. */
  pluck(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx;
    const osc = this.osc('sawtooth', mtof(midi));
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(350, t + dur + 0.1);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.15);
    osc.connect(lp).connect(amp);
    amp.connect(this.keysBus);
    amp.connect(this.reverbSend);
    osc.start(t);
    osc.stop(t + dur + 0.2);
  }

  bell(midi: number, t: number, vel: number, decay: number) {
    const ctx = this.ctx;
    const f = mtof(midi);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel * rand(0.7, 1), t + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0005, t + decay);
    const o1 = this.osc('sine', f, true);
    const o2 = this.osc('sine', f * 2, true);
    const o2Amp = ctx.createGain();
    o2Amp.gain.value = 0.15;
    o1.connect(amp);
    o2.connect(o2Amp).connect(amp);
    amp.connect(this.keysIn);
    const send = ctx.createGain();
    send.gain.value = 1.6;
    amp.connect(send).connect(this.reverbSend);
    o1.start(t);
    o2.start(t);
    o1.stop(t + decay + 0.2);
    o2.stop(t + decay + 0.2);
  }

  kick(t: number, vel: number) {
    const ctx = this.ctx;
    const osc = this.osc('sine', 130);
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(vel, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc.connect(amp).connect(this.drums);
    osc.start(t);
    osc.stop(t + 0.5);
  }

  private noiseHit(t: number, filterType: BiquadFilterType, freq: number, vel: number, decay: number) {
    const ctx = this.ctx;
    const src = this.track(ctx.createBufferSource());
    src.buffer = this.white;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = 0.7;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(vel, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + decay);
    src.connect(filter).connect(amp).connect(this.drums);
    src.start(t, rand(0, 0.5));
    src.stop(t + decay + 0.05);
    return amp;
  }

  snare(t: number, vel: number) {
    this.noiseHit(t, 'bandpass', 1700, vel, 0.2).connect(this.reverbSend);
    const osc = this.osc('triangle', 190);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(vel * 0.4, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(amp).connect(this.drums);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  hat(t: number, vel: number, open = false) {
    this.noiseHit(t, 'highpass', 7500, vel, open ? 0.25 : 0.045);
  }

  pump(t: number, depth: number) {
    const g = this.keysBus.gain;
    g.setValueAtTime(1 - depth, t);
    g.setTargetAtTime(1, t + 0.01, 0.09);
  }
}

