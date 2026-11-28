import { useEffect, useState, useRef } from 'react';
import { useChristmas } from './ChristmasProvider';
import { CHRISTMAS_CONFIG } from './config';
import { useChristmasSound } from './useChristmasSound';
import { useFinance } from '../context/FinanceContext';

/**
 * Santa sleigh + reindeer flyby animation.
 * - Flies bottom-left → bottom-right in a smooth arc (~9 s).
 * - Shows a "Ho Ho Ho!" speech bubble at mid-flight.
 * - pointer-events: none so it never blocks taps.
 * - Respects prefers-reduced-motion (hidden via CSS).
 * - Reappears occasionally every 3-5 minutes.
 */
export default function Santa() {
  const { soundMuted } = useChristmas();
  const { isLoggedIn } = useFinance();
  const { playHoHoHo } = useChristmasSound(soundMuted);

  const [visible, setVisible] = useState(false);
  const [flightId, setFlightId] = useState(0);
  const hideTimerRef = useRef(null);
  const nextTimerRef = useRef(null);

  const showSanta = () => {
    setFlightId((id) => id + 1);
    setVisible(true);
    playHoHoHo();
    clearTimeout(hideTimerRef.current);
    // flyby takes 9 s; unmount after 10 s
    hideTimerRef.current = setTimeout(() => setVisible(false), 10_000);
  };

  // Initial appearance (first visit this session)
  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const seenSession = sessionStorage.getItem(
      CHRISTMAS_CONFIG.storageKeys.santaSeenSession
    );
    if (!seenSession) {
      const t = setTimeout(() => {
        sessionStorage.setItem(CHRISTMAS_CONFIG.storageKeys.santaSeenSession, '1');
        showSanta();
      }, 1200);
      return () => clearTimeout(t);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Occasional reappearance every 3–5 minutes
  useEffect(() => {
    const scheduleNext = () => {
      const { santaMinIntervalMs: min, santaMaxIntervalMs: max } = CHRISTMAS_CONFIG;
      const delay = Math.floor(Math.random() * (max - min + 1)) + min;
      nextTimerRef.current = setTimeout(() => {
        if (!document.hidden) showSanta();
        scheduleNext();
      }, delay);
    };
    scheduleNext();
    return () => {
      clearTimeout(nextTimerRef.current);
      clearTimeout(hideTimerRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!visible) return null;

  // Bottom offset: above MobileNav when logged in, near bottom otherwise
  const bottomOffset = isLoggedIn
    ? 'calc(5.5rem + env(safe-area-inset-bottom, 0px))'
    : 'calc(1.5rem + env(safe-area-inset-bottom, 0px))';

  return (
    <div
      aria-hidden="true"
      className="xmas-sleigh-wrap"
      style={{ bottom: bottomOffset }}
      key={flightId}
    >
      {/* Speech bubble — appears via CSS animation delay */}
      <div className="xmas-sleigh-bubble">{CHRISTMAS_CONFIG.santaPhrase}</div>

      {/* Sleigh + Reindeer SVG */}
      <svg
        viewBox="0 0 320 90"
        style={{ width: 'clamp(180px, 42vw, 280px)', height: 'auto' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* ── REINDEER (3 silhouettes) ─────────────────────────── */}
        {[0, 1, 2].map((i) => {
          const rx = 20 + i * 48;
          return (
            <g key={i} style={{ animationDelay: `${i * 0.12}s` }}>
              {/* body */}
              <ellipse cx={rx + 10} cy={28} rx={14} ry={8} fill="#8B4513" />
              {/* head */}
              <ellipse cx={rx + 25} cy={18} rx={8} ry={6} fill="#8B4513" />
              {/* antler */}
              <line x1={rx + 25} y1={12} x2={rx + 22} y2={4}  stroke="#6B3A10" strokeWidth="1.5" />
              <line x1={rx + 22} y1={4}  x2={rx + 19} y2={1}  stroke="#6B3A10" strokeWidth="1.2" />
              <line x1={rx + 22} y1={4}  x2={rx + 25} y2={1}  stroke="#6B3A10" strokeWidth="1.2" />
              <line x1={rx + 25} y1={12} x2={rx + 29} y2={5}  stroke="#6B3A10" strokeWidth="1.5" />
              <line x1={rx + 29} y1={5}  x2={rx + 27} y2={2}  stroke="#6B3A10" strokeWidth="1.2" />
              <line x1={rx + 29} y1={5}  x2={rx + 32} y2={2}  stroke="#6B3A10" strokeWidth="1.2" />
              {/* Rudolph nose on lead reindeer */}
              {i === 2 && <circle cx={rx + 33} cy={18} r={3} fill="#FF1744" opacity="0.95" />}
              {/* legs (animated via CSS) */}
              <g style={{ transformOrigin: `${rx + 10}px 36px`, animation: 'reindeerLegs 0.45s ease-in-out infinite alternate' }}>
                <line x1={rx + 4}  y1={36} x2={rx + 2}  y2={52} stroke="#6B3A10" strokeWidth="2" strokeLinecap="round" />
                <line x1={rx + 10} y1={36} x2={rx + 8}  y2={52} stroke="#6B3A10" strokeWidth="2" strokeLinecap="round" />
              </g>
              <g style={{ transformOrigin: `${rx + 16}px 36px`, animation: 'reindeerLegs 0.45s ease-in-out infinite alternate-reverse' }}>
                <line x1={rx + 14} y1={36} x2={rx + 16} y2={52} stroke="#6B3A10" strokeWidth="2" strokeLinecap="round" />
                <line x1={rx + 20} y1={36} x2={rx + 22} y2={52} stroke="#6B3A10" strokeWidth="2" strokeLinecap="round" />
              </g>
              {/* harness rope */}
              <line x1={rx + 24} y1={22} x2={rx + 44} y2={22} stroke="#D4A017" strokeWidth="1.2" strokeDasharray="3,2" />
            </g>
          );
        })}

        {/* ── SLEIGH ───────────────────────────────────────────── */}
        {/* sleigh body */}
        <path d="M168 42 C170 32, 230 28, 240 36 L248 60 C240 65, 172 65, 168 60 Z" fill="#C62828" />
        {/* sleigh runners */}
        <path d="M165 64 Q205 70 250 64" stroke="#8B0000" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M170 68 Q210 76 252 68" stroke="#B71C1C" strokeWidth="2" fill="none" strokeLinecap="round" />
        {/* presents / bag */}
        <rect x="182" y="30" width="20" height="18" rx="3" fill="#1B5E20" />
        <rect x="196" y="30" width="16" height="18" rx="3" fill="#2E7D32" />
        <line x1="192" y1="30" x2="192" y2="48" stroke="#FFD700" strokeWidth="1.5" />
        <line x1="182" y1="39" x2="202" y2="39" stroke="#FFD700" strokeWidth="1.5" />
        {/* gold bow */}
        <circle cx="192" cy="30" r="2.5" fill="#FFD700" />

        {/* ── SANTA ────────────────────────────────────────────── */}
        {/* coat */}
        <ellipse cx="225" cy="38" rx="16" ry="13" fill="#C62828" />
        {/* face */}
        <circle cx="225" cy="22" r="10" fill="#FFD5B8" />
        {/* hat */}
        <path d="M218 16 L222 -2 L232 16 Z" fill="#C62828" />
        <ellipse cx="225" cy="16" rx="8" ry="3" fill="#FFFFFF" />
        <circle cx="222" cy="-2" r="2.5" fill="#FFFFFF" />
        {/* eyes + cheeks */}
        <circle cx="221" cy="20" r="1.5" fill="#1A1A1D" />
        <circle cx="229" cy="20" r="1.5" fill="#1A1A1D" />
        <circle cx="218" cy="23" r="2.5" fill="#FF8A80" opacity="0.75" />
        <circle cx="232" cy="23" r="2.5" fill="#FF8A80" opacity="0.75" />
        {/* beard */}
        <path d="M215 24 Q215 36, 225 36 Q235 36, 235 24 Q229 29, 225 27 Q221 29, 215 24 Z" fill="#FFFFFF" />
        {/* belt */}
        <rect x="212" y="42" width="26" height="5" rx="2" fill="#1A1A1D" />
        <rect x="222" y="42" width="6" height="5" rx="1" fill="#FFD700" />
        {/* gloved hand waving */}
        <ellipse cx="240" cy="34" rx="5" ry="4" fill="#C62828" />
        <circle  cx="244" cy="31" r="3" fill="#C62828" />
        {/* stars in the night */}
        {[[270,8],[285,18],[295,5],[305,22],[260,15]].map(([sx,sy],si) => (
          <circle key={si} cx={sx} cy={sy} r={1.2} fill="#FFD700" opacity={0.7 + si * 0.06} />
        ))}
      </svg>
    </div>
  );
}
