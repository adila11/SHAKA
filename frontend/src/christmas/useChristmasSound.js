import { useRef, useEffect, useCallback } from 'react';
import { CHRISTMAS_CONFIG } from './config';

/**
 * Ho Ho Ho sound hook with reliable iOS Safari + Android Chrome support.
 *
 * Strategy:
 *   1. On first user gesture (touch / pointer / click / key), create and
 *      immediately play+pause a silent Audio node to unlock the audio context.
 *   2. Preload the mp3 lazily (preload="auto") after unlock so the first play
 *      is instant.
 *   3. `playHoHoHo()` is a no-op when muted, before unlock, or if the asset
 *      is missing (404) — always silently swallowed.
 *
 * @param {boolean} isMuted
 */
export function useChristmasSound(isMuted) {
  const audioRef    = useRef(null);
  const unlockedRef = useRef(false);
  const loadingRef  = useRef(false);

  // Create audio element once
  const getAudio = () => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio();
    a.preload = 'none';
    a.volume  = 0.65;
    // silent ogg fallback first; then mp3
    a.src = CHRISTMAS_CONFIG.audioSrc;   // '/christmas/ho-ho-ho.mp3'
    audioRef.current = a;
    return a;
  };

  // Unlock + preload on first gesture
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const unlock = async () => {
      if (unlockedRef.current || loadingRef.current) return;
      loadingRef.current = true;
      try {
        const a = getAudio();
        a.preload = 'auto';
        // iOS Safari requires a user-gesture-triggered play() to unlock
        const p = a.play();
        if (p) {
          await p;
          a.pause();
          a.currentTime = 0;
        }
      } catch {
        // AbortError / NotAllowedError — file may be missing; that's fine
      } finally {
        unlockedRef.current = true;
        loadingRef.current  = false;
        cleanup();
      }
    };

    const cleanup = () => {
      window.removeEventListener('touchstart',  unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('click',       unlock);
      window.removeEventListener('keydown',     unlock);
    };

    window.addEventListener('touchstart',  unlock, { passive: true, once: true });
    window.addEventListener('pointerdown', unlock, { passive: true, once: true });
    window.addEventListener('click',       unlock, { passive: true, once: true });
    window.addEventListener('keydown',     unlock, { passive: true, once: true });

    return cleanup;
  }, []);

  const playHoHoHo = useCallback(() => {
    if (isMuted || !unlockedRef.current) return;
    try {
      const a = getAudio();
      a.currentTime = 0;
      const p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => { /* missing asset or policy block — silent */ });
      }
    } catch {
      // silent
    }
  }, [isMuted]);

  return { playHoHoHo };
}
