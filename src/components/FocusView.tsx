import { useEffect, type ReactNode } from 'react';

/**
 * Distraction-free full-screen view: just the disc, the task, and one button.
 * Keeps the screen awake where the Wake Lock API is supported.
 */
export function FocusView({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release();
          else lock = l;
        })
        .catch(() => {});
    };
    acquire();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // The browser drops the lock when the tab is hidden; take it again on return.
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Focus view"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 bg-slate-950 p-6"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 rounded-xl px-3 py-2 text-sm text-slate-500 hover:bg-slate-900 hover:text-slate-300"
      >
        Exit focus view <kbd className="ml-1 rounded border border-slate-700 px-1 text-xs">Esc</kbd>
      </button>
      {children}
    </div>
  );
}
