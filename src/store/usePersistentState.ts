import { useCallback, useEffect, useState } from 'react';

/** Object state persisted to localStorage. Falls back to defaults if storage is unavailable. */
export function usePersistentState<T extends object>(key: string, defaults: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<T>) } : defaults;
    } catch {
      return defaults;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* private mode or storage full: settings just won't persist */
    }
  }, [key, value]);

  const update = useCallback((patch: Partial<T>) => setValue((v) => ({ ...v, ...patch })), []);
  return [value, update] as const;
}
