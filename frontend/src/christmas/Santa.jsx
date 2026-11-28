import { useEffect, useState, useRef } from 'react';
import { X } from 'lucide-react';
import { useChristmas } from './ChristmasProvider';
import { CHRISTMAS_CONFIG } from './config';
import { useChristmasSound } from './useChristmasSound';
import { useFinance } from '../context/FinanceContext';

/**
 * Lightweight animated SVG Santa peeking from the bottom-right corner.
 * - Sized for phones (~28vw, capped at 140px).
 * - Positioned safely above MobileNav and respects env(safe-area-inset-*).
 * - Appears on Login page and first visit of session, then occasionally every 3-5 minutes.
 * - Never blocks taps or form inputs; includes a 44x44px close button.
 */
export default function Santa() {
  const { soundMuted } = useChristmas();
  const { currentScreen, isLoggedIn } = useFinance();
  const { playHoHoHo } = useChristmasSound(soundMuted);

  const [visible, setVisible] = useState(false);
  const hideTimerRef = useRef(null);
  const nextTimerRef = useRef(null);

  const showSanta = () => {
    setVisible(true);
    playHoHoHo();

    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      setVisible(false);
    }, CHRISTMAS_CONFIG.santaDisplayDurationMs);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const isLoginScreen = currentScreen === 'login' || !isLoggedIn;
    const seenSession = sessionStorage.getItem(CHRISTMAS_CONFIG.storageKeys.santaSeenSession);

    if (isLoginScreen || !seenSession) {
      sessionStorage.setItem(CHRISTMAS_CONFIG.storageKeys.santaSeenSession, '1');
      const initialDelay = setTimeout(() => {
        showSanta();
      }, 900);

      return () => clearTimeout(initialDelay);
    }
  }, [currentScreen, isLoggedIn]);

  // Occasional reappearance every 3-5 minutes
  useEffect(() => {
    const scheduleNext = () => {
      const min = CHRISTMAS_CONFIG.santaMinIntervalMs;
      const max = CHRISTMAS_CONFIG.santaMaxIntervalMs;
      const delay = Math.floor(Math.random() * (max - min + 1)) + min;

      nextTimerRef.current = setTimeout(() => {
        if (!document.hidden) {
          showSanta();
        }
        scheduleNext();
      }, delay);
    };

    scheduleNext();

    return () => {
      clearTimeout(nextTimerRef.current);
      clearTimeout(hideTimerRef.current);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed z-[45] pointer-events-none flex flex-col items-end animate-in fade-in slide-in-from-bottom-4 duration-500"
      style={{
        bottom: isLoggedIn
          ? 'calc(5.25rem + env(safe-area-inset-bottom, 0px))'
          : 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
        right: 'max(0.75rem, env(safe-area-inset-right, 0px))',
      }}
    >
      {/* Speech Bubble */}
      <div className="pointer-events-auto relative mb-1.5 mr-2 max-w-[200px] rounded-2xl bg-white border-2 border-[#C62828] px-3 py-2 shadow-xl text-[#1A1A1D]">
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label="Close Santa greeting"
          className="absolute -top-3 -left-3 w-11 h-11 flex items-center justify-center rounded-full cursor-pointer"
        >
          <span className="w-6 h-6 rounded-full bg-[#C62828] text-white flex items-center justify-center shadow-md">
            <X className="w-3.5 h-3.5" />
          </span>
        </button>
        <p className="text-xs font-bold leading-snug text-[#B71C1C] pl-2">
          {CHRISTMAS_CONFIG.santaPhrase}
        </p>
        {/* Bubble tail */}
        <span
          aria-hidden="true"
          className="absolute -bottom-2 right-6 w-3 h-3 bg-white border-r-2 border-b-2 border-[#C62828] rotate-45"
        />
      </div>

      {/* Lightweight SVG Santa (28vw on mobile, max 132px) */}
      <div className="pointer-events-auto w-[28vw] min-w-[96px] max-w-[132px] drop-shadow-xl select-none">
        <svg viewBox="0 0 120 110" className="w-full h-auto" aria-hidden="true">
          {/* Hat */}
          <path d="M25 46 C30 14, 82 8, 95 36 L88 46 Z" fill="#C62828" />
          <circle cx="96" cy="37" r="9" fill="#FFFFFF" />
          <rect x="22" y="42" width="68" height="12" rx="6" fill="#FFFFFF" />
          {/* Face */}
          <circle cx="56" cy="64" r="22" fill="#FFD5B8" />
          {/* Eyes */}
          <circle cx="48" cy="60" r="2.5" fill="#1A1A1D" />
          <circle cx="64" cy="60" r="2.5" fill="#1A1A1D" />
          {/* Cheeks */}
          <circle cx="42" cy="66" r="3.5" fill="#FF8A80" opacity="0.7" />
          <circle cx="70" cy="66" r="3.5" fill="#FF8A80" opacity="0.7" />
          {/* Nose */}
          <circle cx="56" cy="65" r="4" fill="#E53935" />
          {/* Beard */}
          <path d="M34 68 C32 95, 80 95, 78 68 C70 76, 42 76, 34 68 Z" fill="#FFFFFF" />
          {/* Mustache */}
          <path d="M40 69 Q48 74 56 69 Q64 74 72 69 Q64 64 56 67 Q48 64 40 69 Z" fill="#F5F9FF" />
          {/* Shoulders / Coat */}
          <path d="M26 92 C28 82, 84 82, 86 92 L90 108 L22 108 Z" fill="#C62828" />
          <rect x="51" y="88" width="10" height="20" fill="#FFFFFF" />
          <circle cx="56" cy="96" r="2" fill="#FFD700" />
        </svg>
      </div>
    </div>
  );
}
