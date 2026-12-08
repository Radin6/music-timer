const FOCUS_PRESETS = [15, 25, 50, 90];
const BREAK_PRESETS = [5, 10, 15, 20];

function Chips({
  label,
  presets,
  value,
  onChange,
  disabled,
  custom,
}: {
  label: string;
  presets: number[];
  value: number;
  onChange: (min: number) => void;
  disabled: boolean;
  custom?: boolean;
}) {
  const isCustom = !presets.includes(value);
  return (
    <fieldset disabled={disabled} className="space-y-2 disabled:opacity-50">
      <legend className="mb-2 text-sm text-slate-400">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {presets.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={value === m}
            onClick={() => onChange(m)}
            className={`min-w-14 rounded-xl px-3 py-2 text-sm tabular-nums transition-colors ${
              value === m ? 'bg-slate-100 font-medium text-slate-900' : 'bg-slate-800/60 text-slate-300 hover:bg-slate-700/60'
            }`}
          >
            {m} min
          </button>
        ))}
        {custom && (
          <label
            className={`flex items-center gap-1 rounded-xl px-3 py-2 text-sm ${
              isCustom ? 'bg-slate-100 text-slate-900' : 'bg-slate-800/60 text-slate-300'
            }`}
          >
            <span className="sr-only">Custom minutes</span>
            <input
              type="number"
              min={1}
              max={240}
              inputMode="numeric"
              placeholder="Custom"
              value={isCustom ? value : ''}
              onChange={(e) => {
                const n = Math.round(Number(e.target.value));
                if (n >= 1 && n <= 240) onChange(n);
              }}
              className="w-16 bg-transparent tabular-nums outline-none placeholder:text-slate-400"
            />
            {isCustom && <span>min</span>}
          </label>
        )}
      </div>
    </fieldset>
  );
}

export function DurationPicker({
  focusMin,
  breakMin,
  onFocusChange,
  onBreakChange,
  disabled,
}: {
  focusMin: number;
  breakMin: number;
  onFocusChange: (min: number) => void;
  onBreakChange: (min: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-4">
      <Chips label="Focus length" presets={FOCUS_PRESETS} value={focusMin} onChange={onFocusChange} disabled={disabled} custom />
      <Chips label="Break length" presets={BREAK_PRESETS} value={breakMin} onChange={onBreakChange} disabled={disabled} />
    </div>
  );
}
