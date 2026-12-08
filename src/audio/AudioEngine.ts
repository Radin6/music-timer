import { createNoiseBuffer, rampTo, type NoiseType } from './dsp';
import { LofiGenerator, type SoundMode } from './LofiGenerator';
import { TrackPlayer, type Track } from './TrackPlayer';

export type Modulation = 'off' | 'low' | 'high';
export type MusicSource = 'generated' | 'library';
export type { NoiseType, SoundMode, Track };

export interface EngineOptions {
  mode: SoundMode;
  source: MusicSource;
  musicVolume: number; // 0..1
  noiseType: NoiseType;
  noiseVolume: number; // 0..1
  modulation: Modulation;
  vinyl: boolean;
}

/**
 * Amplitude-modulation rate per mode. Fast (beta-range) modulation for focus,
 * slower (alpha-range) for relaxing. Research on music with ~16 Hz modulation
 * suggests it may help sustained attention, especially for people with
 * attention difficulties; the effect is modest and varies by listener.
 */
const MOD_RATE: Record<SoundMode, number> = { focus: 16, relax: 8, break: 12 };
/** Fraction of the volume removed at the trough of each pulse. */
const MOD_DEPTH: Record<Modulation, number> = { off: 0, low: 0.18, high: 0.38 };
/** Rough loudness matching between noise colours. */
const NOISE_LEVEL: Record<Exclude<NoiseType, 'off'>, number> = { white: 0.22, pink: 0.45, brown: 0.75 };

/**
 * Signal flow:
 *   music (generated | library) → musicGain → modNode (LFO on gain) ┐
 *                                       noise → noiseGain ─────────┴→ master → analyser → speakers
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
  private lofi!: LofiGenerator;
  private tracks!: TrackPlayer;

  private noise: { src: AudioBufferSourceNode; gain: GainNode; type: NoiseType } | null = null;
  private noiseBuffers = new Map<NoiseType, AudioBuffer>();
  private playing = false;
  private sourcesRunning = false;
  private activeSource: MusicSource | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;

  private opts: EngineOptions = {
    mode: 'focus',
    source: 'generated',
    musicVolume: 0.7,
    noiseType: 'off',
    noiseVolume: 0.3,
    modulation: 'low',
    vinyl: false,
  };

  onNowPlaying: (track: Track | null) => void = () => {};

  get isPlaying() {
    return this.playing;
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

    this.lofi = new LofiGenerator(ctx);
    this.lofi.output.connect(this.musicGain);
    this.tracks = new TrackPlayer(ctx, this.musicGain);
    this.tracks.onChange = (t) => this.onNowPlaying(t);
    this.tracks.onFail = () => {
      if (this.activeSource === 'library') this.switchSource('generated');
    };

    this.apply();
    return ctx;
  }

  private apply() {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const o = this.opts;

    this.musicGain.gain.setTargetAtTime(o.musicVolume ** 2, now, 0.08);

    const depth = MOD_DEPTH[o.modulation];
    this.lfo.frequency.setTargetAtTime(MOD_RATE[o.mode], now, 0.3);
    this.modNode.gain.setTargetAtTime(1 - depth / 2, now, 0.3);
    this.lfoDepth.gain.setTargetAtTime(depth / 2, now, 0.3);

    this.lofi.setMode(o.mode);
    this.lofi.setCrackle(o.vinyl);

    const noiseLevel = o.noiseType === 'off' ? 0 : o.noiseVolume ** 2 * NOISE_LEVEL[o.noiseType];
    this.noiseGain.gain.setTargetAtTime(noiseLevel, now, 0.08);

    if (this.sourcesRunning) {
      if ((this.noise?.type ?? 'off') !== o.noiseType) this.startNoise(o.noiseType);
      if (this.activeSource !== o.source) this.switchSource(o.source);
    }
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
      this.switchSource(this.opts.source);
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
      this.lofi.stop();
      this.tracks.stop();
      this.activeSource = null;
      this.startNoise('off');
    }, fadeSeconds * 1000 + 150);
  }

  private switchSource(source: MusicSource) {
    this.activeSource = source;
    if (source === 'library') {
      this.lofi.stop();
      void this.tracks.play().then((ok) => {
        if (!ok && this.activeSource === 'library') this.switchSource('generated');
      });
    } else {
      this.tracks.stop();
      this.lofi.start();
      this.onNowPlaying(null);
    }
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
