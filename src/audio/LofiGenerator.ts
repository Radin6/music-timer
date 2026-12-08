import { createCrackleBuffer, createWhiteBuffer, makeImpulse, mtof, rampTo, softClipCurve } from './dsp';

export type SoundMode = 'focus' | 'relax' | 'break';

interface ModeConfig {
  bpm: number;
  barsPerChord: number;
  /** Master low-pass cutoff (Hz): lower = darker, softer. */
  tone: number;
  kick: number;
  snare: number;
  hat: number;
  keys: number;
  pad: number;
  bass: number;
  melodyProb: number;
}

const MODES: Record<SoundMode, ModeConfig> = {
  focus: { bpm: 74, barsPerChord: 1, tone: 2600, kick: 0.55, snare: 0.2, hat: 0.06, keys: 0.15, pad: 0.025, bass: 0.3, melodyProb: 0.06 },
  relax: { bpm: 60, barsPerChord: 2, tone: 1700, kick: 0.3, snare: 0, hat: 0.03, keys: 0.13, pad: 0.06, bass: 0.24, melodyProb: 0.05 },
  break: { bpm: 84, barsPerChord: 1, tone: 3400, kick: 0.55, snare: 0.24, hat: 0.07, keys: 0.16, pad: 0.02, bass: 0.28, melodyProb: 0.1 },
};

// Rootless jazz voicings (semitones above the chord root); the bass carries the root.
const VOICINGS = {
  maj9: [4, 7, 11, 14],
  m9: [3, 7, 10, 14],
  m11: [3, 7, 10, 17],
  dom13: [4, 10, 14, 21],
} as const;
type Quality = keyof typeof VOICINGS;
type Chord = readonly [degree: number, quality: Quality];

const PROGRESSIONS: readonly (readonly Chord[])[] = [
  [[2, 'm9'], [7, 'dom13'], [0, 'maj9'], [9, 'm9']], // ii V I vi
  [[0, 'maj9'], [9, 'm9'], [2, 'm11'], [7, 'dom13']], // I vi ii V
  [[5, 'maj9'], [4, 'm9'], [2, 'm9'], [0, 'maj9']], // IV iii ii I
  [[9, 'm9'], [5, 'maj9'], [0, 'maj9'], [7, 'dom13']], // vi IV I V
  [[5, 'maj9'], [5, 'm9'], [4, 'm11'], [9, 'm9']], // IV iv iii vi
];

const PENTATONIC = [0, 2, 4, 7, 9];

// 16-step hit probabilities for a laid-back boom-bap groove.
const KICK = [1, 0, 0, 0, 0, 0, 0, 0.2, 0, 0, 0.85, 0, 0, 0, 0, 0.08];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.06];
const HAT = [0.9, 0.12, 0.85, 0.2, 0.9, 0.12, 0.85, 0.3, 0.9, 0.12, 0.85, 0.2, 0.9, 0.12, 0.85, 0.35];

const SWING = 0.22; // off-beat 16ths are delayed by this fraction of a 16th
const LOOKAHEAD = 0.6; // seconds of audio scheduled ahead of the playhead

// The scheduler ticks from a Worker: worker timers are not throttled like
// main-thread timers in background tabs, so the music keeps flowing.
const TICKER_SRC =
  "let id=null;onmessage=e=>{if(e.data==='start'){if(id===null)id=setInterval(()=>postMessage(0),50)}else{clearInterval(id);id=null}}";

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

/**
 * Endless generative lofi: jazzy chord progressions, a swung drum groove,
 * walking-ish bass, sparse pentatonic melody, tape wow and vinyl crackle.
 * Everything is synthesised with the Web Audio API, so no files or licences are needed.
 */
export class LofiGenerator {
  readonly output: GainNode;
  private readonly bus: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly drums: GainNode;
  private readonly keysIn: BiquadFilterNode;
  private readonly reverbSend: GainNode;
  private readonly wow: GainNode;
  private readonly crackleGain: GainNode;
  private readonly white: AudioBuffer;
  private readonly crackle: AudioBuffer;

  private crackleSrc: AudioBufferSourceNode | null = null;
  private ticker: Worker | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | undefined;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  private cfg: ModeConfig = MODES.focus;
  private key = 0;
  private progression = PROGRESSIONS[0];
  private chordIndex = -1;
  private loops = 0;
  private step = 0;
  private nextTime = 0;
  private dropDrums = false;
  private melodyNotes: number[] = [];
  private melodyIndex = 0;

  constructor(private readonly ctx: AudioContext) {
    this.output = ctx.createGain();
    this.output.gain.value = 0;

    this.bus = ctx.createGain();
    this.bus.gain.value = 0.55;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = this.cfg.tone;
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
    this.keysIn.connect(this.bus);

    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 2.4);
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.35;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.5;
    this.reverbSend.connect(reverb).connect(reverbReturn).connect(this.bus);

    // Slow pitch drift ("tape wow") shared by all tonal voices.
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

  /** Vinyl crackle texture, separate from the noise layer. */
  setCrackle(on: boolean) {
    this.crackleGain.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.15);
  }

  setMode(mode: SoundMode) {
    this.cfg = MODES[mode];
    this.tone.frequency.setTargetAtTime(this.cfg.tone, this.ctx.currentTime, 0.8);
  }

  start() {
    clearTimeout(this.stopTimer);
    if (!this.running) {
      this.running = true;
      this.key = Math.floor(Math.random() * 12);
      this.progression = pick(PROGRESSIONS);
      this.chordIndex = -1;
      this.loops = 0;
      this.step = 0;
      this.dropDrums = false;
      this.nextTime = this.ctx.currentTime + 0.1;
      const base = 60 + this.key;
      this.melodyNotes = [12, 24]
        .flatMap((oct) => PENTATONIC.map((s) => base + oct + s))
        .filter((n) => n >= 70 && n <= 90);
      this.melodyIndex = Math.floor(this.melodyNotes.length / 2);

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
    }, 1000);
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
    return 60 / this.cfg.bpm / 4;
  }

  private schedule() {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    if (this.nextTime < now - 0.2) this.nextTime = now + 0.05; // recover after a stall
    while (this.nextTime < now + LOOKAHEAD) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += this.sixteenth;
      this.step++;
    }
  }

  private currentChord() {
    const [degree, quality] = this.progression[Math.max(0, this.chordIndex)];
    const root = 48 + ((this.key + degree) % 12);
    const notes = VOICINGS[quality].map((i) => {
      let n = root + i;
      while (n > 76) n -= 12;
      return n;
    });
    return { root, notes };
  }

  private nextChord() {
    this.chordIndex++;
    if (this.chordIndex >= this.progression.length) {
      this.chordIndex = 0;
      this.loops++;
      if (this.loops % 2 === 0 && Math.random() < 0.4) {
        const others = PROGRESSIONS.filter((p) => p !== this.progression);
        this.progression = pick(others);
      }
    }
  }

  private playStep(step: number, t: number) {
    const cfg = this.cfg;
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const beat = 60 / cfg.bpm;
    const swung = s % 2 === 1 ? t + this.sixteenth * SWING : t;

    if (s === 0) {
      if (bar % 4 === 0) this.dropDrums = bar > 0 && Math.random() < 0.12;
      const chordChange = bar % cfg.barsPerChord === 0;
      if (chordChange) this.nextChord();
      const { root, notes } = this.currentChord();
      if (chordChange) {
        this.playChord(notes, t, beat * 4 * cfg.barsPerChord, 1);
        if (cfg.pad > 0) notes.forEach((n) => this.pad(n, t, beat * 4 * cfg.barsPerChord));
      } else if (Math.random() < 0.6) {
        this.playChord(notes, t, beat * 4, 0.55);
      }
      this.bass(root - 12, t, beat * 1.6, cfg.bass);
    }

    if (s === 10) {
      const { root, notes } = this.currentChord();
      if (cfg.barsPerChord === 1 && Math.random() < 0.3) this.playChord(notes, swung, beat * 1.5, 0.5);
      if (Math.random() < 0.55) this.bass(root - 12 + pick([0, 7, 12]), swung, beat * 0.9, cfg.bass * 0.8);
    }

    if (!this.dropDrums) {
      if (cfg.kick > 0 && Math.random() < KICK[s]) this.kick(swung, cfg.kick);
      if (cfg.snare > 0 && Math.random() < SNARE[s]) this.snare(swung, cfg.snare * rand(0.85, 1));
      if (cfg.hat > 0 && Math.random() < HAT[s]) this.hat(swung, cfg.hat * rand(0.55, 1), s === 14 && Math.random() < 0.3);
    }

    if (s % 2 === 0 && Math.random() < cfg.melodyProb) this.melody(swung);
  }

  // ---------- voices ----------

  private withWow(osc: OscillatorNode) {
    this.wow.connect(osc.detune);
    osc.onended = () => {
      try {
        this.wow.disconnect(osc.detune);
      } catch {
        /* already disconnected */
      }
    };
  }

  private playChord(notes: number[], t: number, dur: number, vel: number) {
    notes.forEach((n, i) => this.epiano(n, t + i * 0.018 + rand(0, 0.008), dur, this.cfg.keys * vel * rand(0.85, 1)));
  }

  /** Electric-piano-ish tone: sine body plus a quickly decaying "tine" overtone. */
  private epiano(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx;
    const f = mtof(midi);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.012);
    amp.gain.setTargetAtTime(vel * 0.35, t + 0.012, 0.6);
    amp.gain.setTargetAtTime(0, t + dur, 0.25);

    const body = ctx.createOscillator();
    body.frequency.value = f;
    body.detune.value = rand(-4, 4);

    const tine = ctx.createOscillator();
    tine.type = 'triangle';
    tine.frequency.value = f * 2;
    const tineAmp = ctx.createGain();
    tineAmp.gain.setValueAtTime(0.3, t);
    tineAmp.gain.setTargetAtTime(0, t, 0.12);

    body.connect(amp);
    tine.connect(tineAmp).connect(amp);
    amp.connect(this.keysIn);
    amp.connect(this.reverbSend);
    this.withWow(body);
    this.withWow(tine);
    const end = t + dur + 1.5;
    body.start(t);
    tine.start(t);
    body.stop(end);
    tine.stop(end);
  }

  private pad(midi: number, t: number, dur: number) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = mtof(midi);
    osc.detune.value = rand(-6, 6);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(this.cfg.pad, t + Math.min(1.2, dur / 2));
    amp.gain.setTargetAtTime(0, t + dur, 0.8);
    osc.connect(lp).connect(amp);
    amp.connect(this.keysIn);
    amp.connect(this.reverbSend);
    this.withWow(osc);
    osc.start(t);
    osc.stop(t + dur + 4);
  }

  private bass(midi: number, t: number, dur: number, vel: number) {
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
    const o1 = ctx.createOscillator();
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = f;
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

  private kick(t: number, vel: number) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(vel, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc.connect(amp).connect(this.drums);
    osc.start(t);
    osc.stop(t + 0.5);
  }

  private noiseHit(t: number, filterType: BiquadFilterType, freq: number, vel: number, decay: number, out: AudioNode) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = 0.7;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(vel, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + decay);
    src.connect(filter).connect(amp).connect(out);
    src.start(t, rand(0, 0.5));
    src.stop(t + decay + 0.05);
    return amp;
  }

  private snare(t: number, vel: number) {
    const body = this.noiseHit(t, 'bandpass', 1700, vel, 0.2, this.drums);
    body.connect(this.reverbSend);
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 190;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(vel * 0.4, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(amp).connect(this.drums);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  private hat(t: number, vel: number, open: boolean) {
    this.noiseHit(t, 'highpass', 7500, vel, open ? 0.25 : 0.045, this.drums);
  }

  private melody(t: number) {
    this.melodyIndex = Math.min(
      this.melodyNotes.length - 1,
      Math.max(0, this.melodyIndex + Math.floor(rand(-2, 3))),
    );
    const ctx = this.ctx;
    const f = mtof(this.melodyNotes[this.melodyIndex]);
    const amp = ctx.createGain();
    const vel = 0.08 * rand(0.7, 1);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0005, t + 1.6);
    const o1 = ctx.createOscillator();
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.frequency.value = f * 2;
    const o2Amp = ctx.createGain();
    o2Amp.gain.value = 0.15;
    o1.connect(amp);
    o2.connect(o2Amp).connect(amp);
    amp.connect(this.keysIn);
    const send = ctx.createGain();
    send.gain.value = 1.6;
    amp.connect(send).connect(this.reverbSend);
    this.withWow(o1);
    this.withWow(o2);
    o1.start(t);
    o2.start(t);
    o1.stop(t + 1.8);
    o2.stop(t + 1.8);
  }
}
