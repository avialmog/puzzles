import type { PuzzleLanguage } from './letters'

export type { PuzzleLanguage }

export type Direction = 'across' | 'down'

export interface CrosswordSlot {
  number: number
  direction: Direction
  row: number
  col: number
  length: number
}

export interface CrosswordGrid {
  rows: number
  cols: number
  /** true = blocked/black cell */
  black: boolean[][]
}

export interface ClueInput {
  number: number
  text: string
}

export interface SolvedCrossword {
  /** Row-major letters; '#' marks a black cell. */
  grid: string[][]
}

export interface SolveCrosswordClue {
  number: number
  length: number
  clue: string
  /** Position of the first letter cell of the answer (not the clue cell itself, for arrow-style grids). */
  row: number
  col: number
}

export interface SolveCluesRequest {
  mode: 'clues'
  /** Which language the answers are in; decides the alphabet the solver may use. */
  language: PuzzleLanguage
  rows: number
  cols: number
  black: boolean[][]
  across: SolveCrosswordClue[]
  down: SolveCrosswordClue[]
}

export interface SolveCipherRequest {
  mode: 'cipher'
  /** Which language the answers are in; decides the alphabet the cipher runs over. */
  language: PuzzleLanguage
  rows: number
  cols: number
  black: boolean[][]
  /** Each non-black cell holds a number (typically 1-26); the same number is always the same letter. */
  numbers: number[][]
  /** Pre-given number -> letter mappings, from any "starter" hint cells. */
  knownLetters: Record<number, string>
}

/** How a crossword without black squares gives its clues; see `hiddenBlack.ts`. */
export type HiddenKind = 'lines' | 'numbers'

export interface HiddenClue {
  label: string
  clue: string
  /** Black squares in this row or column; only for `lines`, and null when it could not be read. */
  blacks?: number | null
}

export interface SolveHiddenRequest {
  mode: 'hidden'
  kind: HiddenKind
  language: PuzzleLanguage
  rows: number
  cols: number
  across: HiddenClue[]
  down: HiddenClue[]
  /** `rows` strings in reading order: '#' or a letter where the puzzle prints one, '.' elsewhere. */
  given: string[]
}

export type SolveCrosswordRequest = SolveCluesRequest | SolveCipherRequest | SolveHiddenRequest

export interface SolveCrosswordResponse {
  /** `rows` strings, each exactly `cols` characters: '#' for black, uppercase letter otherwise. */
  grid: string[]
}
