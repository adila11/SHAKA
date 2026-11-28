/**
 * Subtle festive string-lights garland strip displayed at the top of the viewport
 * during the Christmas season without causing layout shift.
 */
const BULB_COLORS = ['#FFD700', '#FFFFFF', '#C62828', '#1B5E20'];

export default function GarlandStrip() {
  const bulbs = Array.from({ length: 18 }, (_, i) => ({
    id: i,
    color: BULB_COLORS[i % BULB_COLORS.length],
    delay: `${(i % 4) * 0.4}s`,
  }));

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[41] xmas-garland-strip"
      style={{ top: 'env(safe-area-inset-top, 0px)' }}
    >
      {bulbs.map((b) => (
        <span
          key={b.id}
          className="xmas-bulb"
          style={{
            backgroundColor: b.color,
            boxShadow: `0 0 6px ${b.color}`,
            animationDelay: b.delay,
          }}
        />
      ))}
    </div>
  );
}
