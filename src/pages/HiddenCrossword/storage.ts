import type { Board } from '../../domain/crossword/hiddenBlack'
import type { HiddenKind, PuzzleLanguage } from '../../domain/crossword/types'

/** A puzzle in progress. These take an hour to solve, so it has to survive a closed tab. */
export interface SavedPuzzle {
  kind: HiddenKind
  language: PuzzleLanguage
  acrossText: string
  downText: string
  board: Board
  /** What the puzzle prints in its grid, so that clearing the board keeps it. */
  given: Board
}

const KEY = 'puzzles.hiddenCrossword'

export function loadPuzzle(): SavedPuzzle | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedPuzzle | null
    return saved?.board?.[0]?.length ? saved : null
  } catch {
    return null
  }
}

export function storePuzzle(puzzle: SavedPuzzle): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(puzzle))
  } catch {
    // Storage may be full or switched off; the puzzle still works, it just is not kept.
  }
}
