import type { Phase, TimerStatus } from '../timer/useTimer';
import { formatTime } from '../timer/format';

interface Props {
  phase: Phase;
  status: TimerStatus;
  durationMs: number;
  remainingMs: number;
  showDigits: boolean;
  size?: 'md' | 'lg';
}

const C = 140; // viewBox centre
const R = 116; // wedge radius

const COLORS: Record<Phase, string> = {
  focus: 'var(--color-indigo-400)',
  break: 'var(--color-emerald-400)',
};

/**
 * "Time Timer" style disc: a coloured wedge that shrinks as time passes.
 * Seeing time as a disappearing shape is often easier to read at a glance than digits.
 */
export function TimerDisc({ phase, status, durationMs, remainingMs, showDigits, size = 'md' }: Props) {
  const fraction = durationMs > 0 ? Math.min(1, Math.max(0, remainingMs / durationMs)) : 0;
  const color = COLORS[phase];

  let wedge = null;
  if (fraction >= 0.9999) {
    wedge = <circle cx={C} cy={C} r={R} fill={color} />;
  } else if (fraction > 0) {
    const angle = fraction * 2 * Math.PI;
    const x = C + R * Math.sin(angle);
    const y = C - R * Math.cos(angle);
    const largeArc = fraction > 0.5 ? 1 : 0;
    wedge = <path d={`M ${C} ${C} L ${C} ${C - R} A ${R} ${R} 0 ${largeArc} 1 ${x} ${y} Z`} fill={color} />;
  }

  const ticks = Array.from({ length: 60 }, (_, i) => {
    const major = i % 5 === 0;
    const a = (i / 60) * 2 * Math.PI;
    const r1 = major ? 124 : 128;
    const r2 = 134;
    return (
      <line
        key={i}
        x1={C + r1 * Math.sin(a)}
        y1={C - r1 * Math.cos(a)}
        x2={C + r2 * Math.sin(a)}
        y2={C - r2 * Math.cos(a)}
        stroke="var(--color-slate-600)"
        strokeWidth={major ? 2.5 : 1}
        strokeLinecap="round"
      />
    );
  });

  const label = `${formatTime(remainingMs)} remaining in ${phase}`;
  const dim = status === 'paused' || status === 'done';

  return (
    <div className="flex flex-col items-center gap-4">
      <svg
        viewBox="0 0 280 280"
        role="img"
        aria-label={label}
        className={`${size === 'lg' ? 'w-[min(80vw,60vh)]' : 'w-64 sm:w-72'} h-auto transition-opacity duration-500 ${dim ? 'opacity-60' : ''}`}
      >
        <circle cx={C} cy={C} r={R} fill="var(--color-slate-900)" />
        {wedge}
        {ticks}
        <circle cx={C} cy={C} r={9} fill="var(--color-slate-950)" stroke="var(--color-slate-700)" strokeWidth={2} />
      </svg>
      {showDigits && (
        <div
          className={`font-mono tabular-nums tracking-tight text-slate-200 ${size === 'lg' ? 'text-6xl' : 'text-5xl'}`}
          aria-hidden="true"
        >
          {formatTime(remainingMs)}
        </div>
      )}
    </div>
  );
}
