export type NoiseType = 'off' | 'brown' | 'pink' | 'white';

export const mtof = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export function createWhiteBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function fillNoise(out: Float32Array, type: Exclude<NoiseType, 'off'>) {
  if (type === 'white') {
    for (let i = 0; i < out.length; i++) out[i] = (Math.random() * 2 - 1) * 0.5;
  } else if (type === 'pink') {
    // Paul Kellet's refined pink noise filter.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < out.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    // Brown noise: leaky integration of white noise.
    let last = 0;
    for (let i = 0; i < out.length; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      out[i] = last * 3.5;
    }
  }
}

/**
 * A stereo noise loop. The tail is crossfaded into the head so the loop point
 * is inaudible (important for brown noise, which drifts slowly).
 */
export function createNoiseBuffer(ctx: BaseAudioContext, type: Exclude<NoiseType, 'off'>, seconds = 12): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(seconds * sr);
  const fade = Math.floor(0.75 * sr);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(len + fade);
    fillNoise(raw, type);
    const out = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      if (i < fade) {
        const t = (i / fade) * (Math.PI / 2);
        out[i] = raw[len + i] * Math.cos(t) + raw[i] * Math.sin(t);
      } else {
        out[i] = raw[i];
      }
    }
  }
  return buf;
}

/** Gentle tanh saturation for a bit of analogue warmth. */
export function softClipCurve(drive = 1.6, n = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}

/** Synthetic room reverb impulse: exponentially decaying stereo noise. */
export function makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  }
  return buf;
}

/** Faint vinyl hiss with a few soft crackles per second. */
export function createCrackleBuffer(ctx: BaseAudioContext, seconds = 7, popsPerSecond = 3): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.002;
  const pops = Math.round(seconds * popsPerSecond);
  for (let p = 0; p < pops; p++) {
    const i = Math.floor(Math.random() * d.length);
    const amp = (Math.random() * 0.12 + 0.02) * (Math.random() < 0.5 ? -1 : 1);
    const width = 2 + Math.floor(Math.random() * 4);
    for (let k = 0; k < width && i + k < d.length; k++) d[i + k] += amp * (1 - k / width);
  }
  return buf;
}

/** Ramp an AudioParam from its current value without clicks. */
export function rampTo(param: AudioParam, value: number, ctx: BaseAudioContext, seconds: number) {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + Math.max(0.01, seconds));
}
