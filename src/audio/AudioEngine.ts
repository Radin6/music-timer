import { createNoiseBuffer, rampTo, type NoiseType } from './dsp';
import { MusicGenerator } from './MusicGenerator';
import type { StyleId } from './styles';

export type Modulation = 'off' | 'low' | 'high';
export type { NoiseType, StyleId };

export interface EngineOptions {
  style: StyleId;
  shuffle: boolean;
  isBreak: boolean;
  musicVolume: number; // 0..1
  /** Music level during breaks, relative to musicVolume (0 = silent). */
  breakVolume: number;
  /** Switch to Ambient Drift during breaks. */
  calmBreaks: boolean;
  noiseType: NoiseType;
  noiseVolume: number; // 0..1
  modulation: Modulation;
  vinyl: boolean;
}

/**
 * Fraction of the volume removed at the trough of each pulse. The rate comes from
 * the style: fast (~16 Hz) for focus styles, slower for ambient. Research on music
 * with ~16 Hz modulation suggests it may help sustained attention, especially for
 * people with attention difficulties; the effect is modest and varies by listener.
 */
const MOD_DEPTH: Record<Modulation, number> = { off: 0, low: 0.18, high: 0.38 };
/** Rough loudness matching between noise colours. */
const NOISE_LEVEL: Record<Exclude<NoiseType, 'off'>, number> = { white: 0.22, pink: 0.45, brown: 0.75 };

/**
 * Signal flow:
 *   generated music → musicGain → modNode (LFO on gain) ┐
 *                         noise → noiseGain ────────────┴→ master → analyser → speakers
 *   chimes go straight to the speakers so they're heard while music fades.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private modNode!: GainNode;
  private lfo!: OscillatorNode;
  private lfoDepth!: GainNode;
  private noiseGain!: GainNode;
  private analyser!: AnalyserNode;
  private music!: MusicGenerator;

  private noise: { src: AudioBufferSourceNode; gain: GainNode; type: NoiseType } | null = null;
  private noiseBuffers = new Map<NoiseType, AudioBuffer>();
  private playing = false;
  private sourcesRunning = false;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  /** Last style the user picked, so unrelated option changes don't undo a shuffle move. */
  private appliedStyle: StyleId | null = null;
  private wasBreak = false;

  private opts: EngineOptions = {
    style: 'lofi',
    shuffle: false,
    isBreak: false,
    musicVolume: 0.7,
    breakVolume: 0.25,
    calmBreaks: true,
    noiseType: 'off',
    noiseVolume: 0.5,
    modulation: 'low',
    vinyl: false,
  };

  /** Called when the playing style changes, e.g. when shuffle moves on. */
  onStyleChange: (style: StyleId) => void = () => {};

  get isPlaying() {
    return this.playing;
  }

  /** Play this style now, even if shuffle had moved on from it. */
  selectStyle(style: StyleId) {
    this.opts.style = style;
    this.appliedStyle = style;
    this.music?.setStyle(style);
  }

  configure(patch: Partial<EngineOptions>) {
    this.opts = { ...this.opts, ...patch };
    if (this.ctx) this.apply();
  }

  private init(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext({ latencyHint: 'playback' });
    this.ctx = ctx;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.analyser).connect(ctx.destination);

    this.modNode = ctx.createGain();
    this.modNode.connect(this.master);
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth).connect(this.modNode.gain);
    this.lfo.start();

    this.musicGain = ctx.createGain();
    this.musicGain.connect(this.modNode);

    this.noiseGain = ctx.createGain();
    this.noiseGain.connect(this.master);

    this.music = new MusicGenerator(ctx);
    this.music.output.connect(this.musicGain);
    this.music.onStyleChange = (style) => {
      this.applyModulation();
      this.onStyleChange(style);
    };

    this.apply();
    return ctx;
  }

  private apply() {
    const ctx = this.ctx!;
    const o = this.opts;

    // Breaks: the music steps back (slow fade) so it's clearly time to rest.
    const breakChanged = o.isBreak !== this.wasBreak;
    this.wasBreak = o.isBreak;
    const level = (o.musicVolume * (o.isBreak ? o.breakVolume : 1)) ** 2;
    this.musicGain.gain.setTargetAtTime(level, ctx.currentTime, breakChanged ? 1.2 : 0.08);

    this.music.setShuffle(o.shuffle);
    if (o.style !== this.appliedStyle) {
      this.appliedStyle = o.style;
      this.music.setStyle(o.style);
    }
    this.music.setBreak(o.isBreak, o.calmBreaks);
    this.music.setCrackle(o.vinyl);
    this.applyModulation();

    const noiseLevel = o.noiseType === 'off' ? 0 : o.noiseVolume ** 2 * NOISE_LEVEL[o.noiseType];
    this.noiseGain.gain.setTargetAtTime(noiseLevel, ctx.currentTime, 0.08);
    if (this.sourcesRunning && (this.noise?.type ?? 'off') !== o.noiseType) this.startNoise(o.noiseType);
  }

  private applyModulation() {
    const now = this.ctx!.currentTime;
    // Modulation is a focus aid, so it rests during breaks.
    const depth = this.opts.isBreak ? 0 : MOD_DEPTH[this.opts.modulation];
    this.lfo.frequency.setTargetAtTime(this.music.modRate, now, 0.3);
    this.modNode.gain.setTargetAtTime(1 - depth / 2, now, 0.3);
    this.lfoDepth.gain.setTargetAtTime(depth / 2, now, 0.3);
  }

  async play() {
    const ctx = this.init();
    clearTimeout(this.stopTimer);
    this.playing = true;
    if (ctx.state !== 'running') await ctx.resume();
    if (!this.playing) return; // paused while resuming
    if (!this.sourcesRunning) {
      this.sourcesRunning = true;
      this.startNoise(this.opts.noiseType);
      this.music.start();
    }
    rampTo(this.master.gain, 1, ctx, 2.5);
  }

  pause(fadeSeconds = 1.5) {
    if (!this.ctx || !this.playing) return;
    this.playing = false;
    rampTo(this.master.gain, 0, this.ctx, fadeSeconds);
    clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      if (this.playing) return;
      this.sourcesRunning = false;
      this.music.stop();
      this.startNoise('off');
    }, fadeSeconds * 1000 + 150);
  }

  private startNoise(type: NoiseType) {
    const ctx = this.ctx!;
    if (this.noise) {
      const old = this.noise;
      rampTo(old.gain.gain, 0, ctx, 0.5);
      old.src.stop(ctx.currentTime + 0.6);
      this.noise = null;
    }
    if (type === 'off') return;
    let buffer = this.noiseBuffers.get(type);
    if (!buffer) {
      buffer = createNoiseBuffer(ctx, type);
      this.noiseBuffers.set(type, buffer);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.noiseGain);
    src.start();
    rampTo(gain.gain, 1, ctx, 0.8);
    this.noise = { src, gain, type };
  }

  /** A soft two-note bell. Rising for "focus done", falling for "break over". */
  chime(kind: 'focusEnd' | 'breakEnd') {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state !== 'running') void ctx.resume();
    const notes = kind === 'focusEnd' ? [784, 1047] : [1047, 784];
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(ctx.destination);
    notes.forEach((f, i) => {
      const t = ctx.currentTime + 0.05 + i * 0.4;
      for (const [ratio, amp] of [[1, 1], [2.76, 0.25], [5.4, 0.08]] as const) {
        const osc = ctx.createOscillator();
        osc.frequency.value = f * ratio;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.22 * amp, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8 / ratio);
        osc.connect(g).connect(out);
        osc.start(t);
        osc.stop(t + 3);
      }
    });
  }

  /** Current output level (peak and RMS, 0..1). Handy for meters and debugging. */
  level(): { peak: number; rms: number } {
    if (!this.ctx) return { peak: 0, rms: 0 };
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    let peak = 0;
    let sum = 0;
    for (const v of data) {
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
    return { peak, rms: Math.sqrt(sum / data.length) };
  }
}
