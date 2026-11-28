import { Snowflake, Volume2, VolumeX } from 'lucide-react';
import { useChristmas } from './ChristmasProvider';
import { useFinance } from '../context/FinanceContext';

/**
 * Floating, thumb-friendly 44x44px controls to toggle snow & mute/unmute Santa audio.
 * Positioned away from MobileNav and respecting safe-area insets.
 */
export default function ChristmasControls() {
  const { snowEnabled, toggleSnow, soundMuted, toggleSoundMute } = useChristmas();
  const { isLoggedIn } = useFinance();

  return (
    <div
      className="fixed z-[42] flex flex-col gap-2"
      style={{
        bottom: isLoggedIn
          ? 'calc(5.25rem + env(safe-area-inset-bottom, 0px))'
          : 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
        left: 'max(0.75rem, env(safe-area-inset-left, 0px))',
      }}
    >
      <button
        type="button"
        onClick={toggleSnow}
        aria-label={snowEnabled ? 'Disable falling snow' : 'Enable falling snow'}
        title={snowEnabled ? 'Snow On' : 'Snow Off'}
        className={`w-11 h-11 rounded-full border shadow-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
          snowEnabled
            ? 'bg-[#C62828] text-white border-[#B71C1C]'
            : 'bg-white text-[#5A4646] border-[#F0D0D0]'
        }`}
      >
        <Snowflake className="w-5 h-5" />
      </button>

      <button
        type="button"
        onClick={toggleSoundMute}
        aria-label={soundMuted ? 'Unmute Santa sound' : 'Mute Santa sound'}
        title={soundMuted ? 'Sound Muted' : 'Sound On'}
        className={`w-11 h-11 rounded-full border shadow-lg flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
          !soundMuted
            ? 'bg-[#1B5E20] text-white border-[#1B5E20]'
            : 'bg-white text-[#5A4646] border-[#F0D0D0]'
        }`}
      >
        {soundMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
      </button>
    </div>
  );
}
