import { useCallback, useEffect, useState } from 'react';

type SiteTheme = 'dark' | 'light';

function readInitialTheme(): SiteTheme {
  try {
    return window.localStorage.getItem('fg-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function useSiteTheme(): { theme: SiteTheme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<SiteTheme>(readInitialTheme);

  useEffect(() => {
    try {
      window.localStorage.setItem('fg-theme', theme);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    document.documentElement.style.backgroundColor = theme === 'light' ? '#f5faf7' : '#040605';
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return { theme, toggleTheme };
}
