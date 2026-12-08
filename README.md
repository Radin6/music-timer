# Focus Timer

A calm focus timer with built-in lofi music, made with ADHD brains in mind.
There are no accounts and no backend: everything runs and stays in the browser.

## Features

- **Visual timer**: a shrinking disc ("Time Timer" style). Digits are optional, and the
  remaining time is also shown in the tab title.
- **Focus / break cycles**: 15 / 25 / 50 / 90-minute presets or a custom length, with
  breaks that can start automatically, a gentle chime, and `+5 min` extensions.
- **Four generated music styles**: Lofi Beats, Ambient Drift, Soft Piano and Electronic
  Pulse, all composed live with the Web Audio API, so no audio files or licences are
  needed. **Shuffle** starts each session with a random style and moves to another
  roughly every 8 minutes.
- **Noise**: brown, pink or white, mixed under the music.
- **Focus modulation**: optional rapid amplitude modulation (16 Hz for focus, 8 Hz for
  relax) at Off, Low or High intensity.
- **ADHD-friendly touches**: one-tap "Just start", a "What are you working on?" anchor,
  a distraction-free focus view (`F`) with screen wake lock, a hyperfocus nudge after
  90 minutes without a break, a low-key daily count and streak.

## Develop

```powershell
npm install
npm run dev
```

`npm run build` type-checks and writes a static site to `dist/`, ready for any static
host (Vercel, Netlify, Cloudflare Pages).

## Structure

```
src/
  audio/        AudioEngine (mixer + modulation), MusicGenerator (clock + instruments),
                styles (the four styles' harmony and patterns), dsp helpers
  timer/        useTimer (timestamp-based, drift-free), formatting
  components/   TimerDisc, SettingsPanel (General | Advanced), DurationPicker, FocusView, controls
  store/        persisted settings and session history (localStorage)
```

Focus Timer is a productivity aid, not a medical device or a treatment for ADHD.
