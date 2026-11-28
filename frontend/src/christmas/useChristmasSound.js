import { useRef, useEffect, useCallback } from 'react';
import { CHRISTMAS_CONFIG } from './config';

/**
 * Reliable audio hook for iOS Safari, Android Chrome, and Desktop browsers.
 *
 * Fixes:
 * - If Santa triggers before the user's first tap (browser blocks autoplay),
 *   queues `pendingPlayRef` so the first tap/click immediately starts playback.
 * - Keeps gesture listeners active until `play()` actually resolves (some
 *   browsers reject `touchstart` and require `click`/`touchend`).
 * - Immediately pauses audio when `isMuted` becomes true.
 *
 * @param {boolean} isMuted
 */
export function useChristmasSound(isMuted) {
  const audioRef = useRef(null);
  const unlockedRef = useRef(false);
  const unlockingRef = useRef(false);
  const pendingPlayRef = useRef(false);
  const isMutedRef = useRef(isMuted);
  const prevMutedRef = useRef(isMuted);

  isMutedRef.current = isMuted;

  const getAudio = () => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio(CHRISTMAS_CONFIG.audioSrc);
    a.preload = 'auto';
    a.volume = 0.65;
    audioRef.current = a;
    return a;
  };

  // Pause immediately when muted; resume/play queued audio when unmuted
  useEffect(() => {
    const a = audioRef.current;
    if (isMuted && a && !a.paused) {
      a.pause();
    } else if (!isMuted && prevMutedRef.current && pendingPlayRef.current) {
      pendingPlayRef.current = false;
      const target = getAudio();
      target.currentTime = 0;
      target.play().catch(() => {});
    }
    prevMutedRef.current = isMuted;
  }, [isMuted]);

  // Unlock audio on first valid user gesture
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const cleanup = () => {
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('pointerup', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
    };

    const unlock = async () => {
      if (unlockedRef.current || unlockingRef.current) return;
      unlockingRef.current = true;
      try {
        const a = getAudio();
        const shouldPlayNow = pendingPlayRef.current && !isMutedRef.current;
        const p = a.play();
        if (p) await p;
        unlockedRef.current = true;
        cleanup();

        if (shouldPlayNow) {
          pendingPlayRef.current = false;
        } else {
          a.pause();
          a.currentTime = 0;
        }
      } catch {
        // Keep listeners attached until a valid activation gesture succeeds
      } finally {
        unlockingRef.current = false;
      }
    };

    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('pointerup', unlock, { passive: true });
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });

    return cleanup;
  }, []);

  const playHoHoHo = useCallback(() => {
    if (isMutedRef.current) {
      pendingPlayRef.current = true;
      return;
    }

    try {
      const a = getAudio();
      a.currentTime = 0;
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          unlockedRef.current = true;
          pendingPlayRef.current = false;
        }).catch(() => {
          // Browser blocked autoplay before user gesture; play on first tap
          pendingPlayRef.current = true;
        });
      }
    } catch {
      pendingPlayRef.current = true;
    }
  }, []);

  return { playHoHoHo };
}
