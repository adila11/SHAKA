import { useRef, useEffect, useCallback } from 'react';
import { CHRISTMAS_CONFIG } from './config';

/**
 * Unlocks audio on the first user interaction (touch/click/keydown)
 * to comply with mobile browser autoplay policies.
 * Never throws or logs noisy errors if the audio file is missing or blocked.
 *
 * @param {boolean} isMuted
 */
export function useChristmasSound(isMuted) {
  const audioRef = useRef(null);
  const unlockedRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const unlock = () => {
      if (unlockedRef.current) return;
      unlockedRef.current = true;

      if (!audioRef.current) {
        const audio = new Audio(CHRISTMAS_CONFIG.audioSrc);
        audio.preload = 'none';
        audio.volume = 0.7;
        audioRef.current = audio;
      }

      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
    };

    window.addEventListener('touchstart', unlock, { passive: true, once: true });
    window.addEventListener('pointerdown', unlock, { passive: true, once: true });
    window.addEventListener('click', unlock, { passive: true, once: true });
    window.addEventListener('keydown', unlock, { passive: true, once: true });

    return () => {
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const playHoHoHo = useCallback(() => {
    if (isMuted || !unlockedRef.current) return;

    try {
      if (!audioRef.current) {
        audioRef.current = new Audio(CHRISTMAS_CONFIG.audioSrc);
        audioRef.current.volume = 0.7;
      }
      audioRef.current.currentTime = 0;
      const playPromise = audioRef.current.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Silently ignore autoplay block or missing asset
        });
      }
    } catch {
      // Silently ignore audio errors
    }
  }, [isMuted]);

  return { playHoHoHo };
}
