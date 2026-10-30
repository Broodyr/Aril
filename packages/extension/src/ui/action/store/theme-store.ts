import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'enkrypt_theme';

const readStoredTheme = (): ThemeMode | null => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      return stored;
    }
  } catch {
    // ignore
  }
  return null;
};

const getSystemTheme = (): ThemeMode => {
  try {
    if (
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    // ignore
  }
  return 'light';
};

const applyTheme = (mode: ThemeMode) => {
  try {
    document.documentElement.dataset.theme = mode;
  } catch {
    // ignore
  }
};

const persistTheme = (mode: ThemeMode) => {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
};

const getInitialTheme = (): ThemeMode => {
  try {
    const datasetTheme = document.documentElement.dataset.theme;
    if (datasetTheme === 'dark' || datasetTheme === 'light') {
      return datasetTheme;
    }
  } catch {
    // ignore
  }

  const stored = readStoredTheme();
  if (stored) {
    return stored;
  }

  return getSystemTheme();
};

export const useThemeStore = defineStore('themeStore', () => {
  const mode = ref<ThemeMode>(getInitialTheme());

  const isDark = computed(() => mode.value === 'dark');

  const setMode = (value: ThemeMode) => {
    mode.value = value;
    applyTheme(value);
    persistTheme(value);
  };

  const toggle = () => {
    setMode(mode.value === 'dark' ? 'light' : 'dark');
  };

  const init = () => {
    const stored = readStoredTheme();
    setMode(stored || getSystemTheme());
  };

  return {
    mode,
    isDark,
    init,
    setMode,
    toggle,
  };
});
