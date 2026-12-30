// Browsers do not have Node's Buffer.
export const toHex = (bytes) => Array.from(bytes, (one) => one.toString(16).padStart(2, '0')).join('');

export const fromHex = (text) => {
  if (!/^([0-9a-f]{2})*$/.test(text)) throw new Error('This is no hash');
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
};

export const fromBase64 = (text) => Uint8Array.from(atob(text), (one) => one.charCodeAt(0));
