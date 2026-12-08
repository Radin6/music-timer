import type { Modulation, MusicSource, NoiseType } from '../audio/AudioEngine';

export interface Settings {
  focusMin: number;
  breakMin: number;
  soundMode: 'focus' | 'relax';
  source: MusicSource;
  musicVolume: number;
  noiseType: NoiseType;
  noiseVolume: number;
  modulation: Modulation;
  vinyl: boolean;
  showDigits: boolean;
  chime: boolean;
  autoStartBreak: boolean;
  autoStartFocus: boolean;
  notify: boolean;
  task: string;
}

export const DEFAULT_SETTINGS: Settings = {
  focusMin: 25,
  breakMin: 5,
  soundMode: 'focus',
  source: 'generated',
  musicVolume: 0.7,
  noiseType: 'off',
  noiseVolume: 0.5,
  modulation: 'low',
  vinyl: false,
  showDigits: true,
  chime: true,
  autoStartBreak: true,
  autoStartFocus: false,
  notify: false,
  task: '',
};
