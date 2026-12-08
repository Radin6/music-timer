import type { Track } from '../audio/AudioEngine';
import type { Settings } from '../store/settings';
import { Card, Segmented, Slider, Toggle } from './controls';

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  libraryCount: number;
  nowPlaying: Track | null;
  audible: boolean;
  canPreview: boolean;
  previewing: boolean;
  onTogglePreview: () => void;
}

export function SoundPanel({ settings, update, libraryCount, nowPlaying, audible, canPreview, previewing, onTogglePreview }: Props) {
  const usingLibrary = settings.source === 'library' && libraryCount > 0;

  return (
    <Card title="Sound">
      <div className="space-y-5">
        <div className="space-y-2">
          <Segmented
            label="Sound mode"
            value={settings.soundMode}
            onChange={(soundMode) => update({ soundMode })}
            options={[
              { value: 'focus', label: 'Focus' },
              { value: 'relax', label: 'Relax' },
            ]}
          />
          <Segmented
            label="Music source"
            value={usingLibrary ? 'library' : 'generated'}
            onChange={(source) => update({ source })}
            options={[
              { value: 'generated', label: 'Generated lofi' },
              {
                value: 'library',
                label: libraryCount > 0 ? `Library (${libraryCount})` : 'Library',
                disabled: libraryCount === 0,
                title: libraryCount === 0 ? 'Add tracks to public/tracks/manifest.json' : undefined,
              },
            ]}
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
          {!usingLibrary && (
            <Toggle
              label="Vinyl crackle"
              hint="Soft record hiss and pops on the generated lofi"
              checked={settings.vinyl}
              onChange={(vinyl) => update({ vinyl })}
            />
          )}
        </div>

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
            Fast, rhythmic volume pulses woven into the music. Some listeners, especially people with ADHD, find
            they make it easier to stay on task. Try Low first.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4 text-xs text-slate-400">
          <span className="min-w-0 truncate" aria-live="polite">
            {!audible
              ? 'Sound starts with the timer'
              : nowPlaying
                ? `${nowPlaying.title} · ${nowPlaying.artist} · ${nowPlaying.license}`
                : 'Generative lofi, composed live and never repeats'}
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
    </Card>
  );
}
