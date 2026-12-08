export type StyleId = 'lofi' | 'ambient' | 'piano' | 'pulse';

export type Quality = 'maj7' | 'maj9' | 'm7' | 'm9' | 'm11' | 'dom13' | 'add9' | 'sus2';
/** Chord tones in semitones above the root (root included). */
export const CHORD_TONES: Record<Quality, readonly number[]> = {
  maj7: [0, 4, 7, 11],
  maj9: [0, 4, 7, 11, 14],
  m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14],
  m11: [0, 3, 7, 10, 17],
  dom13: [0, 4, 10, 14, 21],
  add9: [0, 4, 7, 14],
  sus2: [0, 2, 7, 14],
};
/** [scale degree in semitones from the key, chord quality] */
export type Chord = readonly [number, Quality];

export interface PadOptions {
  attack?: number;
  release?: number;
  wave?: OscillatorType;
  cutoff?: number;
}

/** Instruments a style can play. Implemented by MusicGenerator. */
export interface Voices {
  epiano(midi: number, t: number, dur: number, vel: number): void;
  piano(midi: number, t: number, dur: number, vel: number): void;
  pad(midi: number, t: number, dur: number, level: number, opts?: PadOptions): void;
  bass(midi: number, t: number, dur: number, vel: number): void;
  pluck(midi: number, t: number, dur: number, vel: number): void;
  bell(midi: number, t: number, vel: number, decay: number): void;
  kick(t: number, vel: number): void;
  snare(t: number, vel: number): void;
  hat(t: number, vel: number, open?: boolean): void;
  /** Sidechain-style duck of the chords on each kick. */
  pump(t: number, depth: number): void;
  /** Next note of a gentle random-walk melody on the style's scale. */
  melodyNote(): number;
}

export interface StepInfo {
  /** 16th-note position within the bar, 0..15. */
  s: number;
  bar: number;
  t: number;
  /** t with swing applied on off-beat 16ths. */
  swung: number;
  beat: number;
  sixteenth: number;
  chordChange: boolean;
  /** Chord root as MIDI, 48..59. */
  root: number;
  tones: readonly number[];
  /** 1 during focus, a little higher during breaks. */
  energy: number;
  /** True during an occasional drum breakdown. */
  dropDrums: boolean;
}

export interface StyleDef {
  id: StyleId;
  label: string;
  blurb: string;
  bpm: number;
  barsPerChord: number;
  swing: number;
  /** Master low-pass cutoff in Hz: lower is darker and softer. */
  tone: number;
  reverb: number;
  /** Focus-modulation rate in Hz. */
  modRate: number;
  scale: readonly number[];
  progressions: readonly (readonly Chord[])[];
  /** Whether occasional drum breakdowns happen. */
  breakdowns: boolean;
  play(v: Voices, st: StepInfo): void;
}

const MAJOR_PENTA = [0, 2, 4, 7, 9];
const MINOR_PENTA = [0, 3, 5, 7, 10];

const rand = (min = 0, max = 1) => min + Math.random() * (max - min);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

/** Rootless voicing in a comfortable mid register (the bass carries the root). */
export function rootless(root: number, tones: readonly number[]) {
  return tones
    .filter((i) => i !== 0)
    .map((i) => {
      let n = root + i;
      while (n > 76) n -= 12;
      return n;
    });
}

function strum(v: Voices, notes: number[], t: number, dur: number, vel: number) {
  notes.forEach((n, i) => v.epiano(n, t + i * 0.018 + rand(0, 0.008), dur, vel * rand(0.85, 1)));
}

// ---------------------------------------------------------------------------

const KICK = [1, 0, 0, 0, 0, 0, 0, 0.2, 0, 0, 0.85, 0, 0, 0, 0, 0.08];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.06];
const HAT = [0.9, 0.12, 0.85, 0.2, 0.9, 0.12, 0.85, 0.3, 0.9, 0.12, 0.85, 0.2, 0.9, 0.12, 0.85, 0.35];

const lofi: StyleDef = {
  id: 'lofi',
  label: 'Lofi Beats',
  blurb: 'Jazzy keys over a slow, swung beat',
  bpm: 74,
  barsPerChord: 1,
  swing: 0.22,
  tone: 2600,
  reverb: 0.35,
  modRate: 16,
  scale: MAJOR_PENTA,
  breakdowns: true,
  progressions: [
    [[2, 'm9'], [7, 'dom13'], [0, 'maj9'], [9, 'm9']],
    [[0, 'maj9'], [9, 'm9'], [2, 'm11'], [7, 'dom13']],
    [[5, 'maj9'], [4, 'm9'], [2, 'm9'], [0, 'maj9']],
    [[9, 'm9'], [5, 'maj9'], [0, 'maj9'], [7, 'dom13']],
    [[5, 'maj9'], [5, 'm9'], [4, 'm11'], [9, 'm9']],
  ],
  play(v, { s, t, swung, beat, root, tones, chordChange, energy, dropDrums }) {
    const voicing = rootless(root, tones);
    if (s === 0) {
      if (chordChange) {
        strum(v, voicing, t, beat * 4, 0.15);
        voicing.forEach((n) => v.pad(n, t, beat * 4, 0.025));
      }
      v.bass(root - 12, t, beat * 1.6, 0.3);
    }
    if (s === 10) {
      if (Math.random() < 0.3) strum(v, voicing, swung, beat * 1.5, 0.075);
      if (Math.random() < 0.55) v.bass(root - 12 + pick([0, 7, 12]), swung, beat * 0.9, 0.24);
    }
    if (!dropDrums) {
      if (Math.random() < KICK[s]) v.kick(swung, 0.55);
      if (Math.random() < SNARE[s]) v.snare(swung, 0.2 * rand(0.85, 1));
      if (Math.random() < HAT[s]) v.hat(swung, 0.06 * rand(0.55, 1), s === 14 && Math.random() < 0.3);
    }
    if (s % 2 === 0 && Math.random() < 0.06 * energy) v.bell(v.melodyNote(), swung, 0.08, 1.6);
  },
};

const ambient: StyleDef = {
  id: 'ambient',
  label: 'Ambient Drift',
  blurb: 'Slow evolving pads and soft bells, no beat',
  bpm: 60,
  barsPerChord: 4,
  swing: 0,
  tone: 2400,
  reverb: 0.7,
  modRate: 10,
  scale: MAJOR_PENTA,
  breakdowns: false,
  progressions: [
    [[0, 'maj9'], [5, 'maj9'], [9, 'm9'], [7, 'sus2']],
    [[0, 'add9'], [4, 'm7'], [5, 'maj9'], [0, 'maj9']],
    [[9, 'm9'], [5, 'maj9'], [0, 'add9'], [7, 'sus2']],
  ],
  play(v, { s, bar, t, beat, root, tones, chordChange, energy }) {
    const chordDur = beat * 16;
    if (s === 0 && chordChange) {
      rootless(root, tones).forEach((n, i) =>
        v.pad(n, t + i * 0.4, chordDur, 0.08, { attack: 4, release: 4, wave: 'triangle', cutoff: 1400 }),
      );
      v.pad(root - 12, t, chordDur, 0.13, { attack: 3, release: 4, wave: 'sine', cutoff: 400 });
    }
    if (s % 4 === 0 && Math.random() < 0.12 * energy) v.bell(v.melodyNote(), t, 0.08, 4);
    if (s === 8 && bar % 2 === 1 && Math.random() < 0.3) v.bell(v.melodyNote() + 12, t, 0.025, 5);
  },
};

const ARP_PATTERN = [0, 1, 2, 3, 4, 3, 2, 1];

const piano: StyleDef = {
  id: 'piano',
  label: 'Soft Piano',
  blurb: 'Gentle broken chords on a felt piano',
  bpm: 68,
  barsPerChord: 1,
  swing: 0.08,
  tone: 3200,
  reverb: 0.45,
  modRate: 16,
  scale: MAJOR_PENTA,
  breakdowns: false,
  progressions: [
    [[0, 'maj7'], [9, 'm7'], [5, 'maj7'], [7, 'sus2']],
    [[5, 'maj7'], [7, 'add9'], [4, 'm7'], [9, 'm7']],
    [[0, 'add9'], [7, 'add9'], [9, 'm7'], [5, 'maj7']],
  ],
  play(v, { s, t, beat, root, tones, energy }) {
    const third = tones[1];
    const fifth = tones[2];
    const arp = [root, root + fifth, root + 12, root + 12 + third, root + 12 + fifth];
    if (s === 0) v.piano(root - 12, t, beat * 4, 0.17);
    if (s % 2 === 0) {
      const jitter = rand(-0.008, 0.008);
      v.piano(arp[ARP_PATTERN[s / 2]], t + jitter, beat * 1.5, (s === 0 ? 0.11 : 0.075) * rand(0.8, 1));
    }
    if (s % 4 === 0 && Math.random() < 0.12 * energy) v.piano(v.melodyNote(), t, beat * 2, 0.1);
  },
};

const pulse: StyleDef = {
  id: 'pulse',
  label: 'Electronic Pulse',
  blurb: 'Steady beat and rippling synths for energy',
  bpm: 92,
  barsPerChord: 2,
  swing: 0,
  tone: 3000,
  reverb: 0.3,
  modRate: 16,
  scale: MINOR_PENTA,
  breakdowns: true,
  progressions: [
    [[0, 'm9'], [8, 'maj9'], [3, 'add9'], [10, 'add9']],
    [[0, 'm11'], [5, 'm9'], [8, 'maj9'], [7, 'm7']],
    [[0, 'm9'], [10, 'add9'], [8, 'maj9'], [10, 'sus2']],
  ],
  play(v, { s, bar, t, beat, sixteenth, root, tones, chordChange, energy, dropDrums }) {
    const voicing = rootless(root, tones);
    if (s === 0 && chordChange) {
      voicing.forEach((n) => v.pad(n, t, beat * 8, 0.03, { attack: 0.6, release: 1.2, wave: 'sawtooth', cutoff: 1100 }));
    }
    if (!dropDrums) {
      if (s % 4 === 0) {
        v.kick(t, 0.5);
        v.pump(t, 0.55);
      }
      if (s % 4 === 2) v.hat(t, 0.05 * rand(0.8, 1));
      if (energy > 1 && s % 4 === 3 && Math.random() < 0.4) v.hat(t, 0.025);
      if (s === 4 || s === 12) v.snare(t, 0.1);
    }
    if (s % 2 === 0) v.bass(root - 12 + (s % 8 === 6 ? 12 : 0), t, sixteenth * 1.6, 0.22);
    const sorted = [...voicing].sort((a, b) => a - b);
    const cycle = [...sorted, ...sorted.slice(1, -1).reverse()];
    v.pluck(cycle[(bar * 16 + s) % cycle.length], t, sixteenth * 0.9, 0.05);
  },
};

export const STYLES: Record<StyleId, StyleDef> = { lofi, ambient, piano, pulse };
export const STYLE_LIST: StyleDef[] = [lofi, ambient, piano, pulse];
