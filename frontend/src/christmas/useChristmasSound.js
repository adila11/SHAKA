import { useRef, useEffect, useCallback } from 'react';
import { CHRISTMAS_CONFIG } from './config';

/**
 * Background Christmas song hook:
 * - Loops continuously (`audio.loop = true`).
 * - Attempts to play immediately when the app opens (if not muted).
 * - If the browser blocks unmuted autoplay on load, starts automatically on the
 *   first user interaction (tap, click, or key press).
 * - Pauses immediately on mute and resumes cleanly on unmute.
 *
 * @param {boolean} isMuted
 */
export function useChristmasSound(isMuted) {
  const audioRef = useRef(null);
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const getAudio = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio(CHRISTMAS_CONFIG.audioSrc);
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0.65;
    audioRef.current = a;
    return a;
  }, []);

  const play = useCallback(() => {
    try {
      const a = getAudio();
      const p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay blocked until user gesture; gesture listener will start it
        });
      }
    } catch {
      // Ignore audio errors
    }
  }, [getAudio]);

  const pause = useCallback(() => {
    try {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    } catch {
      // Ignore audio errors
    }
  }, []);

  // Auto-play on web open + gesture fallback if browser blocks autoplay
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const a = getAudio();
    let started = false;

    const cleanup = () => {
      window.removeEventListener('touchend', tryStartOnGesture);
      window.removeEventListener('pointerup', tryStartOnGesture);
      window.removeEventListener('click', tryStartOnGesture);
      window.removeEventListener('keydown', tryStartOnGesture);
    };

    const tryStartOnGesture = () => {
      if (started || isMutedRef.current) return;
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          started = true;
          cleanup();
        }).catch(() => {});
      } else {
        started = true;
        cleanup();
      }
    };

    if (!isMutedRef.current) {
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          started = true;
        }).catch(() => {
          // Blocked by browser autoplay policy; start on first tap/click/key
          window.addEventListener('touchend', tryStartOnGesture, { passive: true });
          window.addEventListener('pointerup', tryStartOnGesture, { passive: true });
          window.addEventListener('click', tryStartOnGesture, { passive: true });
          window.addEventListener('keydown', tryStartOnGesture, { passive: true });
        });
      }
    }

    return () => {
      cleanup();
      a.pause();
    };
  }, [getAudio]);

  // Sync mute/unmute state with audio playback
  useEffect(() => {
    if (isMuted) {
      pause();
    } else {
      play();
    }
  }, [isMuted, play, pause]);

  return { play, pause };
}
