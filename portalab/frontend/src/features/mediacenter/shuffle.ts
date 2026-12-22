// drawn at each load of the page: its first history entry always has the same key (« default »)
const LOAD = Math.floor(Math.random() * 2_147_483_647);

/**
 * Issue 659: the seed of a shuffled list, from its history entry's key: a step back finds the same order, a new
 * visit (or the app opened again) another. The server shuffles, the same seed keeping the pages in order.
 */
export function seedOf(key: string): number {
  let hash = LOAD;
  for (const char of key) hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) | 0;
  return Math.abs(hash) % 2_147_483_647;
}
