import type { Modulation, NoiseType, StyleId } from '../audio/AudioEngine';

export interface Settings {
  focusMin: number;
  breakMin: number;
  style: StyleId;
  shuffle: boolean;
  musicVolume: number;
  breakVolume: number;
  calmBreaks: boolean;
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
  settingsTab: 'general' | 'advanced';
}

export const DEFAULT_SETTINGS: Settings = {
  focusMin: 25,
  breakMin: 5,
  style: 'lofi',
  shuffle: false,
  musicVolume: 0.7,
  breakVolume: 0.25,
  calmBreaks: true,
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
  settingsTab: 'general',
};
