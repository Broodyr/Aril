import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ThemeMode = 'system' | 'light' | 'dark';

// Read before first paint by public/theme-boot.js; keep the key in sync.
const STORAGE_KEY = 'enkrypt_theme';

const CYCLE: Record<ThemeMode, ThemeMode> = {
  system: 'dark',
  dark: 'light',
  light: 'system',
};

const readStoredMode = (): ThemeMode => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      return stored;
    }
  } catch {
    // ignore
  }
  return 'system';
};

const applyMode = (mode: ThemeMode) => {
  try {
    if (mode === 'system') {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = mode;
    }
  } catch {
    // ignore
  }
};

const persistMode = (mode: ThemeMode) => {
  try {
    if (mode === 'system') {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // ignore
  }
};

export const useThemeStore = defineStore('themeStore', () => {
  const mode = ref<ThemeMode>(readStoredMode());

  const setMode = (value: ThemeMode) => {
    mode.value = value;
    applyMode(value);
    persistMode(value);
  };

  const cycle = () => {
    setMode(CYCLE[mode.value]);
  };

  return {
    mode,
    setMode,
    cycle,
  };
});
