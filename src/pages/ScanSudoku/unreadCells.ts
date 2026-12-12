/** Identifies a cell in the `unread` set. */
export const cellKey = (r: number, c: number) => `${r}-${c}`

export interface CellRef {
  r: number
  c: number
}

/**
 * The next unresolved cell in reading order, starting after `from`, wrapping once.
 *
 * Hunting for yellow cells by eye on a phone is the slowest part of fixing a scan, and the
 * one place a cell gets left behind. The app already knows where they are.
 *
 * It wraps so that resolving the last one sends you back to any earlier cell still open —
 * you can start anywhere and still be walked through all of them. `from` is checked last
 * rather than skipped: if it is the only cell left unresolved, it is still the answer,
 * because it still needs one. Walking the list cannot stall on it, because the caller
 * resolving a cell removes it from the set before asking for the next.
 */
export function nextUnread(unread: Set<string>, from: CellRef | null, gridSize: number): CellRef | null {
  const cells = gridSize * gridSize
  const start = from ? from.r * gridSize + from.c + 1 : 0

  for (let i = 0; i < cells; i++) {
    const at = (start + i) % cells
    const r = Math.floor(at / gridSize)
    const c = at % gridSize
    if (unread.has(cellKey(r, c))) return { r, c }
  }

  return null
}
