import { Volume2, VolumeX } from 'lucide-react';
import { useChristmas } from './ChristmasProvider';
import { useFinance } from '../context/FinanceContext';
import { useChristmasSound } from './useChristmasSound';

/**
 * Single floating mute/unmute button for the looping Christmas song.
 * Snow is always-on during the season — no snow toggle button.
 * Positioned 44×44 px; thumb-friendly; respects safe-area insets.
 */
export default function ChristmasControls() {
  const { soundMuted, toggleSoundMute } = useChristmas();
  const { isLoggedIn } = useFinance();
  const { play, pause } = useChristmasSound(soundMuted);

  const handleToggle = () => {
    if (soundMuted) {
      // Call play() synchronously inside click handler for iOS Safari support
      play();
    } else {
      pause();
    }
    toggleSoundMute();
  };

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
        onClick={handleToggle}
        aria-label={soundMuted ? 'Unmute Christmas music' : 'Mute Christmas music'}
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
