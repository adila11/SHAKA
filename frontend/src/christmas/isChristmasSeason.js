/**
 * Single source of truth for Christmas season activation.
 * Active from Nov 25 through Jan 1 inclusive every year,
 * handling the Dec -> Jan year boundary.
 *
 * @param {Date} [date=new Date()]
 * @returns {boolean}
 */
export function isChristmasSeason(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return false;
  }

  const month = date.getMonth(); // 0 = Jan, 10 = Nov, 11 = Dec
  const day = date.getDate();

  // Nov 25 - Nov 30
  if (month === 10 && day >= 25) return true;
  // Dec 1 - Dec 31
  if (month === 11) return true;
  // Jan 1
  if (month === 0 && day === 1) return true;

  return false;
}

const PREVIEW_STORAGE_KEY = 'shaka_christmas_preview';

/**
 * Reads URL query (?christmas=on|off), persists to sessionStorage,
 * and checks VITE_FORCE_CHRISTMAS / REACT_APP_FORCE_CHRISTMAS env vars.
 *
 * @returns {'on'|'off'|null}
 */
export function getChristmasOverride() {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const queryVal = params.get('christmas');
      if (queryVal === 'on' || queryVal === 'off') {
        sessionStorage.setItem(PREVIEW_STORAGE_KEY, queryVal);
        return queryVal;
      }
      const stored = sessionStorage.getItem(PREVIEW_STORAGE_KEY);
      if (stored === 'on' || stored === 'off') {
        return stored;
      }
    } catch {
      // Ignore storage access errors
    }
  }

  const envForce =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FORCE_CHRISTMAS) ||
    (typeof process !== 'undefined' && process.env?.REACT_APP_FORCE_CHRISTMAS);

  if (envForce === 'true' || envForce === 'on' || envForce === '1') return 'on';
  if (envForce === 'false' || envForce === 'off' || envForce === '0') return 'off';

  return null;
}
