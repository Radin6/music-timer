import { useCallback, useEffect, useRef, useState } from 'react';

export type Phase = 'focus' | 'break';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'done';

export interface TimerState {
  phase: Phase;
  status: TimerStatus;
  durationMs: number;
  remainingMs: number;
  /** Wall-clock end time while running. Remaining time is always derived from it,
   *  so background-tab timer throttling can never make the countdown drift. */
  endAt: number | null;
}

export function useTimer(initialMs: number, onComplete: (phase: Phase, durationMs: number) => void) {
  const [state, setState] = useState<TimerState>({
    phase: 'focus',
    status: 'idle',
    durationMs: initialMs,
    remainingMs: initialMs,
    endAt: null,
  });

  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const { status, endAt, phase, durationMs } = state;

  useEffect(() => {
    if (status !== 'running' || endAt === null) return;
    let fired = false;
    const tick = () => {
      if (fired) return;
      const remaining = endAt - Date.now();
      if (remaining <= 0) {
        fired = true;
        setState((s) => ({ ...s, status: 'done', remainingMs: 0, endAt: null }));
        onCompleteRef.current(phase, durationMs);
      } else {
        setState((s) => (s.endAt === endAt ? { ...s, remainingMs: remaining } : s));
      }
    };
    tick();
    const id = setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [status, endAt, phase, durationMs]);

  const start = useCallback((nextPhase: Phase, ms: number) => {
    setState({ phase: nextPhase, status: 'running', durationMs: ms, remainingMs: ms, endAt: Date.now() + ms });
  }, []);

  const pause = useCallback(() => {
    setState((s) =>
      s.status === 'running' && s.endAt !== null
        ? { ...s, status: 'paused', remainingMs: Math.max(0, s.endAt - Date.now()), endAt: null }
        : s,
    );
  }, []);

  const resume = useCallback(() => {
    setState((s) => (s.status === 'paused' ? { ...s, status: 'running', endAt: Date.now() + s.remainingMs } : s));
  }, []);

  const reset = useCallback((nextPhase: Phase, ms: number) => {
    setState({ phase: nextPhase, status: 'idle', durationMs: ms, remainingMs: ms, endAt: null });
  }, []);

  /** Adds time to a running or paused session. */
  const extend = useCallback((ms: number) => {
    setState((s) => {
      if (s.status === 'running' && s.endAt !== null) {
        return { ...s, durationMs: s.durationMs + ms, endAt: s.endAt + ms, remainingMs: s.remainingMs + ms };
      }
      if (s.status === 'paused') {
        return { ...s, durationMs: s.durationMs + ms, remainingMs: s.remainingMs + ms };
      }
      return s;
    });
  }, []);

  return { ...state, start, pause, resume, reset, extend };
}
