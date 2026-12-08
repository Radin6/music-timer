import { STYLE_LIST, type StyleId } from '../audio/styles';
import type { Settings } from '../store/settings';
import { Card, Segmented, Slider, Toggle } from './controls';
import { StyleIcon } from './StyleIcon';

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onSelectStyle: (style: StyleId) => void;
  playingStyle: StyleId;
  audible: boolean;
  canPreview: boolean;
  previewing: boolean;
  onTogglePreview: () => void;
  onNotifyChange: (on: boolean) => void;
}

export function SettingsPanel(props: Props) {
  const { settings, update } = props;
  return (
    <Card>
      <div className="mb-5">
        <Segmented
          label="Settings section"
          value={settings.settingsTab}
          onChange={(settingsTab) => update({ settingsTab })}
          options={[
            { value: 'general', label: 'General' },
            { value: 'advanced', label: 'Advanced' },
          ]}
        />
      </div>
      {settings.settingsTab === 'general' ? <General {...props} /> : <Advanced {...props} />}
    </Card>
  );
}

function General({ settings, update, onSelectStyle, playingStyle, audible, canPreview, previewing, onTogglePreview }: Props) {
  const playing = STYLE_LIST.find((s) => s.id === playingStyle)!;
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="text-sm text-slate-400">Music style</div>
        <div role="radiogroup" aria-label="Music style" className="grid grid-cols-2 gap-2">
          {STYLE_LIST.map((style) => {
            const selected = audible && settings.shuffle ? style.id === playingStyle : style.id === settings.style;
            return (
              <button
                key={style.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onSelectStyle(style.id)}
                className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                  selected
                    ? 'border-indigo-300 bg-indigo-400/15'
                    : 'border-slate-800 bg-slate-800/40 hover:border-slate-700 hover:bg-slate-800/70'
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    selected ? 'bg-indigo-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  <StyleIcon style={style.id} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-100">{style.label}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-slate-400">{style.blurb}</span>
                </span>
              </button>
            );
          })}
        </div>
        <Toggle
          label="Shuffle styles"
          hint="Start each session with a random style and switch every ~8 minutes"
          checked={settings.shuffle}
          onChange={(shuffle) => update({ shuffle })}
        />
      </div>

      <Slider label="Music" value={settings.musicVolume} onChange={(musicVolume) => update({ musicVolume })} />

      <div className="space-y-2">
        <Segmented
          label="Background noise"
          value={settings.noiseType}
          onChange={(noiseType) => update({ noiseType })}
          options={[
            { value: 'off', label: 'No noise' },
            { value: 'brown', label: 'Brown' },
            { value: 'pink', label: 'Pink' },
            { value: 'white', label: 'White' },
          ]}
        />
        <Slider
          label="Noise"
          value={settings.noiseVolume}
          disabled={settings.noiseType === 'off'}
          onChange={(noiseVolume) => update({ noiseVolume })}
        />
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4 text-xs text-slate-400">
        <span className="flex min-w-0 items-center gap-1.5" aria-live="polite">
          {audible && <StyleIcon style={playing.id} className="h-4 w-4 shrink-0 text-indigo-300" />}
          <span className="truncate">
            {audible ? `Now playing: ${playing.label}${settings.shuffle ? ' (shuffle)' : ''}` : 'Sound starts with the timer'}
          </span>
        </span>
        {canPreview && (
          <button
            type="button"
            onClick={onTogglePreview}
            className="shrink-0 rounded-lg border border-slate-700 px-3 py-1 text-slate-300 hover:bg-slate-800"
          >
            {previewing ? 'Stop preview' : 'Preview'}
          </button>
        )}
      </div>
    </div>
  );
}

function Advanced({ settings, update, onNotifyChange }: Props) {
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="text-sm text-slate-400">Focus modulation</div>
        <Segmented
          label="Focus modulation"
          value={settings.modulation}
          onChange={(modulation) => update({ modulation })}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' },
          ]}
        />
        <p className="text-xs leading-relaxed text-slate-500">
          Fast, rhythmic volume pulses woven into the music. Some listeners, especially people with ADHD, find they make
          it easier to stay on task. Try Low first. It pauses during breaks.
        </p>
      </div>

      <div className="space-y-2">
        <div className="text-sm text-slate-400">Music during breaks</div>
        <Segmented
          label="Music during breaks"
          value={String(settings.breakVolume)}
          onChange={(v) => update({ breakVolume: Number(v) })}
          options={[
            { value: '0', label: 'Off' },
            { value: '0.25', label: '25%' },
            { value: '0.5', label: '50%' },
            { value: '1', label: 'Full' },
          ]}
        />
        <p className="text-xs leading-relaxed text-slate-500">
          Turning the music down tells your brain it's really break time. It fades back up when focus starts.
        </p>
        <Toggle
          label="Calm music during breaks"
          hint="Switch to Ambient Drift, then back to your style when focus starts"
          checked={settings.calmBreaks}
          onChange={(calmBreaks) => update({ calmBreaks })}
        />
      </div>

      <div className="border-t border-slate-800 pt-3">
        <Toggle
          label="Vinyl crackle"
          hint="Soft record hiss and pops on top of the music"
          checked={settings.vinyl}
          onChange={(vinyl) => update({ vinyl })}
        />
        <Toggle
          label="Show digits"
          hint="Hide them if the numbers feel stressful"
          checked={settings.showDigits}
          onChange={(showDigits) => update({ showDigits })}
        />
        <Toggle
          label="Gentle chime"
          hint="A soft bell when a session ends"
          checked={settings.chime}
          onChange={(chime) => update({ chime })}
        />
        <Toggle
          label="Start breaks automatically"
          checked={settings.autoStartBreak}
          onChange={(autoStartBreak) => update({ autoStartBreak })}
        />
        <Toggle
          label="Start next focus automatically"
          checked={settings.autoStartFocus}
          onChange={(autoStartFocus) => update({ autoStartFocus })}
        />
        <Toggle
          label="Notify me"
          hint="A notification when a session ends while this tab is hidden"
          checked={settings.notify}
          onChange={onNotifyChange}
        />
      </div>

      <p className="border-t border-slate-800 pt-4 text-xs leading-relaxed text-slate-500">
        Shortcuts: <kbd className="rounded border border-slate-700 px-1">Space</kbd> start / pause ·{' '}
        <kbd className="rounded border border-slate-700 px-1">F</kbd> focus view
      </p>
    </div>
  );
}
