// The last bridge that this visitor protected, so that they can check it.
const KEY = 'drawbridge.last';

export function remember(contract) {
  try { localStorage.setItem(KEY, contract); } catch { /* A private window. Then we forget. */ }
}

export function last() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
