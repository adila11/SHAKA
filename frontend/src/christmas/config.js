/**
 * Central configuration for the Christmas seasonal theme.
 * Edit phrases, audio path, and appearance intervals in one place.
 */
export const CHRISTMAS_CONFIG = {
  // Configurable Santa speech bubble phrase
  santaPhrase: 'Ho Ho Ho! Merry Christmas!',
  loginGreeting: 'Merry Christmas!',
  // Audio asset path (relative to public/)
  audioSrc: '/christmas/ho-ho-ho.mp3',
  // Theme color used for <meta name="theme-color"> & PWA manifest during season
  themeColor: '#C62828',
  defaultThemeColor: '#0e0e10',
  // Santa occasional re-appearance interval (3 to 5 minutes)
  santaMinIntervalMs: 3 * 60 * 1000,
  santaMaxIntervalMs: 5 * 60 * 1000,
  // Auto-hide Santa after showing (ms)
  santaDisplayDurationMs: 9000,
  // LocalStorage keys for user preferences
  storageKeys: {
    snowEnabled: 'shaka_xmas_snow',
    soundMuted: 'shaka_xmas_muted',
    santaSeenSession: 'shaka_xmas_santa_seen',
  },
};
