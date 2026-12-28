/** ID corto aleatorio con prefijo: newId('g') → 'g_4k2j9x0a1b'. */
export function newId(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return `${prefix}_${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
}
