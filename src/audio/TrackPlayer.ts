import { rampTo } from './dsp';

export interface Track {
  title: string;
  artist: string;
  license: string;
  /** File name inside public/tracks/, or an absolute URL. */
  src: string;
  /** Where the track came from (for attribution). */
  sourceUrl?: string;
}

const CROSSFADE = 5; // seconds

const shuffle = (n: number) => {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * Plays the free-licence tracks listed in public/tracks/manifest.json in shuffled
 * order with seamless crossfades. Two <audio> elements alternate so long files are
 * streamed instead of decoded into memory, and both are routed through Web Audio
 * so focus modulation and the volume mixer still apply.
 */
export class TrackPlayer {
  private readonly els: HTMLAudioElement[];
  private readonly gains: GainNode[];
  private list: Track[] = [];
  private loading: Promise<Track[]> | null = null;
  private order: number[] = [];
  private pos = 0;
  private cur = 0;
  private active = false;
  private fading = false;
  private errors = 0;
  private slotTrack: (Track | null)[] = [null, null];
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;

  onChange: (track: Track | null) => void = () => {};
  onFail: () => void = () => {};

  constructor(private readonly ctx: AudioContext, output: AudioNode) {
    this.els = [0, 1].map(() => {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      return el;
    });
    this.gains = this.els.map((el, i) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      ctx.createMediaElementSource(el).connect(g).connect(output);
      el.addEventListener('timeupdate', () => this.onTime(i));
      el.addEventListener('ended', () => {
        if (this.active && i === this.cur && !this.fading) this.crossfade();
      });
      el.addEventListener('playing', () => {
        if (i === this.cur) this.errors = 0;
      });
      el.addEventListener('error', () => {
        if (!this.active || i !== this.cur) return;
        this.errors++;
        if (this.errors >= Math.max(1, this.list.length)) {
          this.stop();
          this.onChange(null);
          this.onFail();
        } else {
          this.startTrack(i);
        }
      });
      return g;
    });
  }

  static async loadManifest(): Promise<Track[]> {
    try {
      const base = import.meta.env.BASE_URL;
      const res = await fetch(`${base}tracks/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) return [];
      const json: unknown = await res.json();
      const raw = (json as { tracks?: unknown }).tracks;
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((t): t is Track => !!t && typeof t.src === 'string' && typeof t.title === 'string')
        .map((t) => ({
          ...t,
          artist: t.artist ?? 'Unknown artist',
          license: t.license ?? 'Unknown licence',
          src: /^(https?:)?\/\//.test(t.src) || t.src.startsWith('/') ? t.src : `${base}tracks/${t.src}`,
        }));
    } catch {
      return [];
    }
  }

  private load() {
    this.loading ??= TrackPlayer.loadManifest().then((list) => {
      this.list = list;
      this.order = shuffle(list.length);
      return list;
    });
    return this.loading;
  }

  /** Resolves false when there are no tracks to play. */
  async play(): Promise<boolean> {
    const list = await this.load();
    if (list.length === 0) return false;
    clearTimeout(this.pauseTimer);
    this.active = true;
    const el = this.els[this.cur];
    if (el.src && !el.ended) {
      void el.play().catch(() => {});
      rampTo(this.gains[this.cur].gain, 1, this.ctx, 1);
      this.onChange(this.slotTrack[this.cur]);
    } else {
      this.startTrack(this.cur);
    }
    return true;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.gains.forEach((g) => rampTo(g.gain, 0, this.ctx, 0.8));
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => {
      if (!this.active) this.els.forEach((el) => el.pause());
    }, 900);
  }

  private startTrack(slot: number) {
    const track = this.list[this.order[this.pos]];
    this.pos++;
    if (this.pos >= this.list.length) {
      this.pos = 0;
      this.order = shuffle(this.list.length);
    }
    this.slotTrack[slot] = track;
    const el = this.els[slot];
    el.src = track.src;
    el.currentTime = 0;
    void el.play().catch(() => {});
    const g = this.gains[slot].gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setValueAtTime(0, this.ctx.currentTime);
    g.linearRampToValueAtTime(1, this.ctx.currentTime + CROSSFADE);
    this.onChange(track);
  }

  private onTime(i: number) {
    if (!this.active || i !== this.cur || this.fading) return;
    const el = this.els[i];
    if (!Number.isFinite(el.duration)) return;
    if (el.duration - el.currentTime <= CROSSFADE) this.crossfade();
  }

  private crossfade() {
    this.fading = true;
    const old = this.cur;
    this.cur = 1 - old;
    rampTo(this.gains[old].gain, 0, this.ctx, CROSSFADE);
    this.startTrack(this.cur);
    setTimeout(() => {
      this.els[old].pause();
      this.fading = false;
    }, CROSSFADE * 1000 + 200);
  }
}
