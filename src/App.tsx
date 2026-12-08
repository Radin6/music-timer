import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AudioEngine, type Track } from './audio/AudioEngine';
import { TrackPlayer } from './audio/TrackPlayer';
import { Card, Toggle } from './components/controls';
import { DurationPicker } from './components/DurationPicker';
import { FocusView } from './components/FocusView';
import { SoundPanel } from './components/SoundPanel';
import { TimerDisc } from './components/TimerDisc';
import { addSession, loadHistory, summarize } from './store/history';
import { DEFAULT_SETTINGS } from './store/settings';
import { usePersistentState } from './store/usePersistentState';
import { formatDuration, formatTime } from './timer/format';
import { useTimer, type Phase } from './timer/useTimer';

const MIN = 60_000;
const EXTEND_MS = 5 * MIN;
/** After this much focus without a break, gently suggest one (hyperfocus guard). */
const HYPERFOCUS_MS = 90 * MIN;
const NUDGE_SNOOZE_MS = 30 * MIN;

export default function App() {
  const [settings, update] = usePersistentState('focus-timer:settings', DEFAULT_SETTINGS);
  const [engine] = useState(() => new AudioEngine());
  const [history, setHistory] = useState(loadHistory);
  const [libraryCount, setLibraryCount] = useState(0);
  const [nowPlaying, setNowPlaying] = useState<Track | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [focusView, setFocusView] = useState(false);
  /** Focus time accumulated since the last break. */
  const [focusRunMs, setFocusRunMs] = useState(0);
  const [nudgeSnoozedAt, setNudgeSnoozedAt] = useState(-Infinity);

  const timer = useTimer(settings.focusMin * MIN, (phase, durationMs) => {
    if (phase === 'focus') {
      setHistory(addSession({ at: Date.now(), minutes: Math.round(durationMs / MIN), task: settings.task.trim() }));
      setFocusRunMs((ms) => ms + durationMs);
      if (settings.chime) engine.chime('focusEnd');
      notify('Focus session complete', settings.autoStartBreak ? 'Break started. Stretch, sip some water.' : 'Nice work. Time for a break?');
      if (settings.autoStartBreak) startPhase('break');
      else engine.pause(3);
    } else {
      if (settings.chime) engine.chime('breakEnd');
      notify('Break is over', settings.autoStartFocus ? 'Next focus session started.' : 'Ready when you are.');
      if (settings.autoStartFocus) startPhase('focus');
      else {
        engine.pause(3);
        timer.reset('focus', settings.focusMin * MIN);
      }
    }
  });

  const active = timer.status === 'running' || timer.status === 'paused';
  const soundMode = timer.phase === 'break' && active ? 'break' : settings.soundMode;
  const stats = summarize(history);
  const continuousFocusMs =
    focusRunMs + (timer.phase === 'focus' && active ? timer.durationMs - timer.remainingMs : 0);
  const showNudge = continuousFocusMs >= HYPERFOCUS_MS && continuousFocusMs - nudgeSnoozedAt >= NUDGE_SNOOZE_MS;

  // ---------- effects ----------

  useEffect(() => {
    engine.onNowPlaying = setNowPlaying;
    void TrackPlayer.loadManifest().then((t) => setLibraryCount(t.length));
    if (import.meta.env.DEV) (window as unknown as { __engine: AudioEngine }).__engine = engine;
  }, [engine]);

  useEffect(() => {
    engine.configure({
      mode: soundMode,
      source: settings.source === 'library' && libraryCount > 0 ? 'library' : 'generated',
      musicVolume: settings.musicVolume,
      noiseType: settings.noiseType,
      noiseVolume: settings.noiseVolume,
      modulation: settings.modulation,
      vinyl: settings.vinyl,
    });
  }, [engine, soundMode, settings.source, settings.musicVolume, settings.noiseType, settings.noiseVolume, settings.modulation, settings.vinyl, libraryCount]);

  // The remaining time in the tab title, visible from any other tab.
  useEffect(() => {
    document.title = active
      ? `${formatTime(timer.remainingMs)} · ${timer.phase === 'focus' ? 'Focus' : 'Break'} · Focus Timer`
      : 'Focus Timer';
  }, [active, timer.remainingMs, timer.phase]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setFocusView(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // ---------- actions ----------

  function notify(title: string, body: string) {
    if (!settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (!document.hidden) return;
    try {
      new Notification(title, { body, icon: '/favicon.svg', silent: true });
    } catch {
      /* some mobile browsers only allow notifications from a service worker */
    }
  }

  function startPhase(phase: Phase, ms?: number) {
    const duration = ms ?? (phase === 'focus' ? settings.focusMin : settings.breakMin) * MIN;
    if (phase === 'break') {
      setFocusRunMs(0);
      setNudgeSnoozedAt(-Infinity);
    }
    setPreviewing(false);
    engine.configure({ mode: phase === 'break' ? 'break' : settings.soundMode });
    void engine.play();
    timer.start(phase, duration);
  }

  function pause() {
    timer.pause();
    engine.pause();
  }

  function resume() {
    timer.resume();
    void engine.play();
  }

  function stop() {
    timer.reset('focus', settings.focusMin * MIN);
    engine.pause();
    setPreviewing(false);
  }

  function skip() {
    if (timer.phase === 'focus') startPhase('break');
    else stop();
  }

  function primary() {
    switch (timer.status) {
      case 'idle':
        return startPhase(timer.phase);
      case 'running':
        return pause();
      case 'paused':
        return resume();
      case 'done':
        return startPhase(timer.phase === 'focus' ? 'break' : 'focus');
    }
  }

  function togglePreview() {
    if (previewing) engine.pause();
    else void engine.play();
    setPreviewing(!previewing);
  }

  function enterFocusView() {
    setFocusView(true);
    void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function exitFocusView() {
    setFocusView(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }

  async function setNotify(on: boolean) {
    if (!on || !('Notification' in window)) return update({ notify: false });
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    update({ notify: permission === 'granted' });
  }

  // Keyboard: Space = start/pause, F = focus view, Esc = leave focus view.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandler.current = (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        primary();
      } else if (e.key === 'f' || e.key === 'F') {
        if (focusView) exitFocusView();
        else enterFocusView();
      } else if (e.key === 'Escape' && focusView) {
        exitFocusView();
      }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // ---------- view ----------

  const primaryLabel = {
    idle: stats.todayCount === 0 ? 'Just start' : 'Start focus',
    running: 'Pause',
    paused: 'Resume',
    done: timer.phase === 'focus' ? `Take a ${settings.breakMin}-min break` : 'Start focus',
  }[timer.status];

  const accent = timer.phase === 'focus' ? 'bg-indigo-400 hover:bg-indigo-300' : 'bg-emerald-400 hover:bg-emerald-300';

  const disc = (size: 'md' | 'lg') => (
    <TimerDisc
      phase={timer.phase}
      status={timer.status}
      durationMs={timer.durationMs}
      remainingMs={timer.remainingMs}
      showDigits={settings.showDigits}
      size={size}
    />
  );

  const nudge = showNudge && (
    <div role="status" className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">
      <p>
        You've been focusing for <strong>{formatDuration(continuousFocusMs)}</strong> without a break. A short pause now
        will make the next stretch easier.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => startPhase('break')} className="rounded-lg bg-amber-300 px-3 py-1.5 font-medium text-slate-900 hover:bg-amber-200">
          Take a break
        </button>
        <button type="button" onClick={() => setNudgeSnoozedAt(continuousFocusMs)} className="rounded-lg px-3 py-1.5 text-amber-200 hover:bg-amber-400/10">
          Not now
        </button>
      </div>
    </div>
  );

  const doneFocus = timer.status === 'done' && timer.phase === 'focus';

  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          Focus Timer
        </h1>
        <div className="flex gap-2 text-xs text-slate-400">
          <span className="rounded-full bg-slate-900 px-3 py-1.5">
            Today: {stats.todayCount} {stats.todayCount === 1 ? 'session' : 'sessions'} · {formatDuration(stats.todayMinutes * MIN)}
          </span>
          {stats.streak > 1 && <span className="rounded-full bg-slate-900 px-3 py-1.5">{stats.streak}-day streak</span>}
        </div>
      </header>

      <main className="grid flex-1 gap-6 lg:grid-cols-[1.15fr_1fr]">
        <Card className="flex flex-col items-center gap-6">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold tracking-widest uppercase ${
              timer.phase === 'focus' ? 'bg-indigo-400/15 text-indigo-300' : 'bg-emerald-400/15 text-emerald-300'
            }`}
          >
            {timer.phase === 'focus' ? 'Focus' : 'Break'}
            {timer.status === 'paused' && ' · paused'}
          </span>

          {disc('md')}

          <label className="w-full max-w-sm">
            <span className="sr-only">What are you working on?</span>
            <input
              type="text"
              value={settings.task}
              onChange={(e) => update({ task: e.target.value })}
              placeholder="What are you working on?"
              maxLength={120}
              className="w-full rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-center text-slate-100 outline-none placeholder:text-slate-500 focus:border-indigo-400/60"
            />
          </label>

          {doneFocus && (
            <p className="text-center text-slate-300">
              Nice work! That's {Math.round(timer.durationMs / MIN)} focused minutes.
            </p>
          )}

          <div className="flex w-full max-w-sm flex-col gap-3">
            <button
              type="button"
              onClick={primary}
              className={`w-full rounded-2xl py-4 text-lg font-semibold text-slate-950 transition-colors ${accent}`}
            >
              {primaryLabel}
            </button>
            <div className="flex justify-center gap-2 text-sm">
              {doneFocus && (
                <>
                  <SecondaryButton onClick={() => startPhase('focus', EXTEND_MS)}>+5 min</SecondaryButton>
                  <SecondaryButton onClick={stop}>Finish</SecondaryButton>
                </>
              )}
              {active && (
                <>
                  {timer.phase === 'focus' && <SecondaryButton onClick={() => timer.extend(EXTEND_MS)}>+5 min</SecondaryButton>}
                  <SecondaryButton onClick={skip}>{timer.phase === 'focus' ? 'Skip to break' : 'End break'}</SecondaryButton>
                  <SecondaryButton onClick={stop}>Stop</SecondaryButton>
                </>
              )}
              <SecondaryButton onClick={enterFocusView}>Focus view</SecondaryButton>
            </div>
          </div>

          {nudge}

          <div className="w-full max-w-sm border-t border-slate-800 pt-5">
            <DurationPicker
              focusMin={settings.focusMin}
              breakMin={settings.breakMin}
              disabled={active}
              onFocusChange={(focusMin) => {
                update({ focusMin });
                if (timer.status === 'idle' || timer.status === 'done') timer.reset('focus', focusMin * MIN);
              }}
              onBreakChange={(breakMin) => update({ breakMin })}
            />
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <SoundPanel
            settings={settings}
            update={update}
            libraryCount={libraryCount}
            nowPlaying={nowPlaying}
            audible={active || previewing}
            canPreview={!active}
            previewing={previewing}
            onTogglePreview={togglePreview}
          />

          <Card title="Options">
            <Toggle label="Show digits" hint="Hide them if the numbers feel stressful" checked={settings.showDigits} onChange={(showDigits) => update({ showDigits })} />
            <Toggle label="Gentle chime" hint="A soft bell when a session ends" checked={settings.chime} onChange={(chime) => update({ chime })} />
            <Toggle label="Start breaks automatically" checked={settings.autoStartBreak} onChange={(autoStartBreak) => update({ autoStartBreak })} />
            <Toggle label="Start next focus automatically" checked={settings.autoStartFocus} onChange={(autoStartFocus) => update({ autoStartFocus })} />
            <Toggle label="Notify me" hint="A notification when a session ends while this tab is hidden" checked={settings.notify} onChange={(on) => void setNotify(on)} />
          </Card>

          <p className="px-2 text-xs leading-relaxed text-slate-600">
            Shortcuts: <kbd className="rounded border border-slate-700 px-1">Space</kbd> start / pause ·{' '}
            <kbd className="rounded border border-slate-700 px-1">F</kbd> focus view
          </p>
        </div>
      </main>

      <footer className="mt-10 text-center text-xs leading-relaxed text-slate-600">
        Focus Timer is a productivity aid, not a medical device or a treatment for ADHD. Everything stays on this device.
      </footer>

      {focusView && (
        <FocusView onClose={exitFocusView}>
          {disc('lg')}
          {settings.task && <p className="max-w-xl text-center text-xl text-slate-300">{settings.task}</p>}
          <button type="button" onClick={primary} className={`rounded-2xl px-10 py-3 font-semibold text-slate-950 transition-colors ${accent}`}>
            {primaryLabel}
          </button>
          {nudge}
        </FocusView>
      )}
    </div>
  );
}

function SecondaryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl px-3 py-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200">
      {children}
    </button>
  );
}
