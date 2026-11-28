import { useEffect, useRef } from 'react';
import { useChristmas } from './ChristmasProvider';

/**
 * Full-screen phone-optimized falling snow canvas.
 * - Mounted once at the App root so it persists across route changes.
 * - pointer-events: none; z-index: 35 (above content, below header z-40 / modals z-50 / toasts z-9999).
 * - ~35 flakes on mobile, ~95 on desktop.
 * - Pauses when tab is hidden, caps devicePixelRatio at 2, respects prefers-reduced-motion.
 */
export default function Snow() {
  const { snowEnabled } = useChristmas();
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!snowEnabled || typeof window === 'undefined') return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId = null;
    let isHidden = document.hidden;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let flakes = [];

    const createFlakes = (w, h) => {
      const isMobile = w < 768;
      const count = isMobile ? 35 : 95;
      return Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        radius: Math.random() * 2.5 + 1.2,
        speedY: Math.random() * 0.9 + 0.45,
        speedX: Math.random() * 0.4 - 0.2,
        opacity: Math.random() * 0.55 + 0.35,
      }));
    };

    const setupCanvas = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      flakes = createFlakes(width, height);
    };

    setupCanvas();

    const draw = () => {
      if (isHidden) return;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY;
        f.x += f.speedX;

        if (f.y > height + 5) {
          f.y = -5;
          f.x = Math.random() * width;
        }
        if (f.x > width + 5) f.x = -5;
        if (f.x < -5) f.x = width + 5;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${f.opacity})`;
        ctx.fill();
      }

      animationFrameId = requestAnimationFrame(draw);
    };

    const handleVisibilityChange = () => {
      isHidden = document.hidden;
      if (!isHidden) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = requestAnimationFrame(draw);
      } else {
        cancelAnimationFrame(animationFrameId);
      }
    };

    const handleResize = () => {
      setupCanvas();
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (!isHidden) {
      animationFrameId = requestAnimationFrame(draw);
    }

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [snowEnabled]);

  if (!snowEnabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[35]"
    />
  );
}
