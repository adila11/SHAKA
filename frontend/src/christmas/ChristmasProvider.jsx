import { createContext, useContext, useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { isChristmasSeason, getChristmasOverride } from './isChristmasSeason';
import { CHRISTMAS_CONFIG } from './config';

const Snow = lazy(() => import('./Snow'));
const Santa = lazy(() => import('./Santa'));
const ChristmasControls = lazy(() => import('./ChristmasControls'));
const GarlandStrip = lazy(() => import('./GarlandStrip'));

const ChristmasContext = createContext({
  isChristmas: false,
  snowEnabled: true,
  soundMuted: false,
  toggleSnow: () => {},
  toggleSoundMute: () => {},
  config: CHRISTMAS_CONFIG,
});

const FESTIVE_FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='30' fill='%23C62828'/%3E%3Cpath d='M32 12 L48 42 H16 Z' fill='%231B5E20'/%3E%3Crect x='29' y='42' width='6' height='8' fill='%23FFD700'/%3E%3Ccircle cx='32' cy='12' r='4' fill='%23FFD700'/%3E%3C/svg%3E";

export function ChristmasProvider({ children }) {
  const [isChristmas, setIsChristmas] = useState(() => {
    const override = getChristmasOverride();
    if (override === 'on') return true;
    if (override === 'off') return false;
    return isChristmasSeason(new Date());
  });

  const [snowEnabled, setSnowEnabled] = useState(() => {
    if (typeof localStorage === 'undefined') return true;
    const saved = localStorage.getItem(CHRISTMAS_CONFIG.storageKeys.snowEnabled);
    return saved === null ? true : saved === 'true';
  });

  const [soundMuted, setSoundMuted] = useState(() => {
    if (typeof localStorage === 'undefined') return false;
    const saved = localStorage.getItem(CHRISTMAS_CONFIG.storageKeys.soundMuted);
    return saved === 'true';
  });

  const toggleSnow = useCallback(() => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CHRISTMAS_CONFIG.storageKeys.snowEnabled, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const toggleSoundMute = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CHRISTMAS_CONFIG.storageKeys.soundMuted, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Optional server season check when no preview/env override is active
  useEffect(() => {
    const override = getChristmasOverride();
    if (override !== null) return;

    const apiBase =
      import.meta.env.VITE_API_BASE_URL ||
      import.meta.env.VITE_API_URL ||
      'http://localhost:5000/api';

    const controller = new AbortController();
    fetch(`${apiBase}/season`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.active === 'boolean') {
          setIsChristmas(data.active);
        }
      })
      .catch(() => {
        // Fall back silently to device date
      });

    return () => controller.abort();
  }, []);

  // Apply body.christmas class, stylesheet, theme-color, favicon, and PWA manifest
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    const iconLink = document.querySelector('link[rel="icon"]');
    const manifestLink = document.querySelector('link[rel="manifest"]');
    let manifestBlobUrl = null;

    if (isChristmas) {
      import('./christmas.css');
      document.body.classList.add('christmas');
      document.documentElement.classList.add('christmas');

      if (metaTheme) {
        metaTheme.setAttribute('content', CHRISTMAS_CONFIG.themeColor);
      }
      if (iconLink) {
        iconLink.setAttribute('href', FESTIVE_FAVICON);
      }

      if (manifestLink) {
        fetch('/manifest.webmanifest')
          .then((r) => (r.ok ? r.json() : null))
          .then((manifest) => {
            if (!manifest) return;
            const festiveManifest = {
              ...manifest,
              theme_color: CHRISTMAS_CONFIG.themeColor,
              background_color: '#F5F9FF',
            };
            const blob = new Blob([JSON.stringify(festiveManifest)], {
              type: 'application/manifest+json',
            });
            manifestBlobUrl = URL.createObjectURL(blob);
            manifestLink.setAttribute('href', manifestBlobUrl);
          })
          .catch(() => {});
      }
    } else {
      document.body.classList.remove('christmas');
      document.documentElement.classList.remove('christmas');
      if (metaTheme) {
        metaTheme.setAttribute('content', CHRISTMAS_CONFIG.defaultThemeColor);
      }
      if (iconLink) {
        iconLink.setAttribute('href', '/Logo.png');
      }
      if (manifestLink) {
        manifestLink.setAttribute('href', '/manifest.webmanifest');
      }
    }

    return () => {
      document.body.classList.remove('christmas');
      document.documentElement.classList.remove('christmas');
      if (manifestBlobUrl) {
        URL.revokeObjectURL(manifestBlobUrl);
      }
    };
  }, [isChristmas]);

  return (
    <ChristmasContext.Provider
      value={{
        isChristmas,
        snowEnabled,
        soundMuted,
        toggleSnow,
        toggleSoundMute,
        config: CHRISTMAS_CONFIG,
      }}
    >
      {children}
      {isChristmas && (
        <Suspense fallback={null}>
          <GarlandStrip />
          <Snow />
          <Santa />
          <ChristmasControls />
        </Suspense>
      )}
    </ChristmasContext.Provider>
  );
}

export function useChristmas() {
  return useContext(ChristmasContext);
}
