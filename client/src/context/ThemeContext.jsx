import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const KEY = 'deployhub-theme-v1';
const accents = {
  coral: { name: 'Signal coral', color: '#E2553B' },
  blue: { name: 'Signal blue', color: '#3D6FD8' },
  green: { name: 'Signal green', color: '#2C8A66' },
  amber: { name: 'Signal amber', color: '#B7791F' },
};
const ThemeContext = createContext(null);

/** Loads saved appearance preferences and falls back to the default theme. */
function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    const legacyAccent = { violet: 'blue', cyan: 'blue', slate: 'blue', mint: 'green', apricot: 'coral', berry: 'coral', iris: 'blue' }[saved?.accent];
    const accent = legacyAccent || (accents[saved?.accent] ? saved.accent : 'coral');
    return { mode: saved?.mode === 'dark' ? 'dark' : 'light', accent };
  } catch {
    return { mode: 'light', accent: 'coral' };
  }
}

/** Applies and persists the selected theme and accent color. */
export function ThemeProvider({ children }) {
  const [preferences, setPreferences] = useState(readPreferences);
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.mode;
    document.documentElement.dataset.accent = preferences.accent;
    localStorage.setItem(KEY, JSON.stringify(preferences));
  }, [preferences]);
  const value = useMemo(() => ({
    ...preferences,
    accents,
    setMode: (mode) => setPreferences((p) => ({ ...p, mode })),
    setAccent: (accent) => setPreferences((p) => ({ ...p, accent })),
    toggleMode: () => setPreferences((p) => ({ ...p, mode: p.mode === 'dark' ? 'light' : 'dark' })),
  }), [preferences]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Returns the theme controls from the nearest ThemeProvider. */
export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
