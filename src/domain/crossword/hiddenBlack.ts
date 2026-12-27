import { clueLines, digitsAgreement, matchClues, splitSections, type Clue, type MatchedClues, type ReadLine } from './clueMatcher'
import { hebrewNumeral, normalizeLetter } from './letters'
import { deriveSlots } from './numbering'
import type { CrosswordSlot, Direction, HiddenClue, HiddenKind, PuzzleLanguage } from './types'

/**
 * Crosswords printed without their black squares, which the solver has to find.
 *
 * - `lines` (Italian): one clue line per row and column, holding all its answers in order
 *   and the number of black squares in it.
 * - `numbers` (white): ordinary numbered clues, but no numbers in the grid.
 *
 * A board is rows of cells in reading order: '' for empty, '#' for black, else a letter.
 */
export type Board = string[][]

export const emptyBoard = (rows: number, cols: number): Board => Array.from({ length: rows }, () => Array<string>(cols).fill(''))

export const isBlack = (cell: string): boolean => cell === '#'

/** The label printed beside a row (`across`) or above a column (`down`). `index` starts at 0. */
export function lineLabel(direction: Direction, index: number, language: PuzzleLanguage): string {
  return direction === 'across' && language === 'he' ? hebrewNumeral(index + 1) : String(index + 1)
}

/** Reads back an edited clue list: one `label. text` per line. */
export function parseClueList(text: string): Map<string, string> {
  const clues = new Map<string, string>()
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([0-9]{1,3}|[א-ת]{1,2})\s*[.)]\s*(.*\S)\s*$/)
    if (match) clues.set(match[1], match[2])
  }
  return clues
}

const COUNT = /(?:[([{|]\s*([0-9]{1,2}|[ווןlI!])\s*[)\]}|.]*|(?<=\s)([0-9]{1,2})[)\]}][.\s]*)\s*$/

/** The black squares a clue line promises, from the number in brackets at its end. */
export function blackCount(clue: string): number | null {
  const match = clue.match(COUNT)
  if (!match) return null
  const read = match[1] ?? match[2]
  return /\d/.test(read) ? Number(read) : 1
}

/** A clue line as read, tidied: `*` between answers and one clean count at the end. */
function tidyLine(text: string, count: number | undefined): string {
  const total = count ?? blackCount(text)
  const body = text
    .replace(COUNT, '')
    // A count the reader could not make out leaves only its bracket.
    .replace(/[([{|][^א-תA-Za-z]{0,3}$/, '')
    // The small star is read as a quotation mark now and then; a real one touches a word.
    .replace(/\s+(?:["'״”*+°=>]|\*\S?)\s+/g, ' * ')
    .trim()
  return total === null ? body : `${body} (${total})`
}

/**
 * Lines without the rules that these puzzles print above their clues, because they work
 * differently from a usual crossword. Clues end in a count, and the rules do not.
 */
function withoutRules(lines: ReadLine[]): ReadLine[] {
  const counted = lines.map((line) => line.count !== undefined || blackCount(line.text) !== null)
  if (counted.filter(Boolean).length < 5) return lines
  let first = counted.indexOf(true)
  // The count of the first clue itself may have been missed.
  if (first > 0 && /\s\*\s/.test(lines[first - 1].text) && !/^\D{0,3}הסימן/.test(lines[first - 1].text)) first--
  // The headings are needed to tell the two lists apart.
  const headings = lines.slice(0, first).filter((line) => splitSections([line]) !== null)
  return [...headings, ...lines.slice(first)]
}

/** Clues of an Italian crossword, by row and by column. */
export function matchLineClues(lines: ReadLine[], rows: number, cols: number, language: PuzzleLanguage): MatchedClues {
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
  lines = withoutRules(lines)
  const counts = new Map(lines.filter((l) => l.count !== undefined).map((l) => [l, l.count]))
  // The count rides along in the text, where a wrapped clue brings it to the right place.
  const withCounts = lines.map((line) =>
    counts.has(line) ? { ...line, text: `${line.text.replace(COUNT, '').replace(/[([{|][^א-תA-Za-z]{0,3}$/, '')} (${line.count})` } : line,
  )
  const matched = matchClues(withCounts, { across: upTo(rows), down: upTo(cols) }, language, true)
  for (const clues of [matched.across, matched.down]) {
    for (const [number, text] of clues) clues.set(number, tidyLine(text, undefined))
  }
  return matched
}

/**
 * Lines without drawings, and without what stands apart at the foot of a column.
 *
 * Nothing else tells them from clues here, where the numbers are not known beforehand.
 */
function withoutStrays(lines: ReadLine[]): ReadLine[] {
  const columns: ReadLine[][] = []
  lines.forEach((line, i) => {
    if (i === 0 || line.top < lines[i - 1].top) columns.push([])
    columns.at(-1)!.push(line)
  })
  return columns.flatMap((column) => {
    const steps = column.slice(1).map((line, i) => line.top - column[i].top)
    const usual = [...steps].sort((a, b) => a - b)[steps.length >> 1]
    // From the foot up, so that a drawing or a heading in mid-column cuts nothing off.
    const gap = steps.findIndex((step, i) => step > usual * 1.9 && column.length - i - 1 <= 4 && column.length > 6)
    const kept = gap === -1 ? column : column.slice(0, gap + 1)
    // An unclear line with no word in it is a badly read clue when it stands between two
    // clues, and otherwise a bit of a drawing.
    const weak = kept.map((line) => line.doubtful && !/[א-תA-Za-z]{4}/.test(line.text))
    return kept.filter((_, i) => !weak[i] || (weak[i - 1] === false && weak[i + 1] === false))
  })
}

/**
 * Clues of a white crossword, whose numbers appear nowhere but beside the clues.
 *
 * Read numbers are often wrong, but the lists must fit together: both count upwards, and
 * between them they use every number from 1 on, some of them twice. The numbering that
 * agrees best with what was read, out of all that fit, is found with dynamic programming.
 */
export function numberClues(lines: ReadLine[], language: PuzzleLanguage): MatchedClues {
  const own = withoutStrays(lines)
  const sections = splitSections(own) ?? { across: own, down: [] }
  const across = joinWrapped(clueLines(sections.across, language))
  const down = joinWrapped(clueLines(sections.down, language))
  const A = across.length
  const D = down.length
  const N = A + D + 1

  const worth = (clue: Clue, n: number) => (clue.doubtful ? 0.8 : 2) + digitsAgreement(clue.digits, String(n))
  type Step = 'across' | 'down' | 'both' | 'dropAcross' | 'dropDown' | null
  const at = (i: number, j: number, n: number) => (i * (D + 1) + j) * (N + 1) + n
  const best = new Float64Array((A + 1) * (D + 1) * (N + 1))
  const step: Step[] = new Array<Step>(best.length).fill(null)

  for (let i = A; i >= 0; i--) {
    for (let j = D; j >= 0; j--) {
      for (let n = N - 1; n >= 1; n--) {
        let top = i === A && j === D ? 0 : -Infinity
        let how: Step = null
        const consider = (value: number, next: Step) => {
          if (value > top) {
            top = value
            how = next
          }
        }
        if (i < A && j < D) consider(worth(across[i], n) + worth(down[j], n) + best[at(i + 1, j + 1, n + 1)], 'both')
        if (i < A) consider(worth(across[i], n) + best[at(i + 1, j, n + 1)], 'across')
        if (j < D) consider(worth(down[j], n) + best[at(i, j + 1, n + 1)], 'down')
        if (i < A) consider(best[at(i + 1, j, n)], 'dropAcross')
        if (j < D) consider(best[at(i, j + 1, n)], 'dropDown')
        best[at(i, j, n)] = top
        step[at(i, j, n)] = how
      }
    }
  }

  const matched: MatchedClues = { across: new Map(), down: new Map() }
  for (let i = 0, j = 0, n = 1; i < A || j < D; ) {
    const how = step[at(i, j, n)]
    if (how === null) break
    if (how === 'across' || how === 'both') matched.across.set(n, across[i].text)
    if (how === 'down' || how === 'both') matched.down.set(n, down[j].text)
    if (how === 'across' || how === 'both' || how === 'dropAcross') i++
    if (how === 'down' || how === 'both' || how === 'dropDown') j++
    if (how === 'across' || how === 'down' || how === 'both') n++
  }
  return matched
}

function joinWrapped<T extends Clue & { line: ReadLine }>(clues: T[]): T[] {
  const joined: T[] = []
  for (const clue of clues) {
    const last = joined.at(-1)
    // A stray sign in front is what is left of a number that could not be read.
    const unread = /^[^\sא-תA-Za-z0-9("']/.test(clue.line.text)
    if (clue.continues && !unread && last) last.text = `${last.text} ${clue.text}`
    else joined.push({ ...clue })
  }
  return joined
}

/** Numbering of a board as it stands, with only the black squares found so far. */
export function boardSlots(board: Board): CrosswordSlot[] {
  return deriveSlots({ rows: board.length, cols: board[0].length, black: board.map((row) => row.map(isBlack)) })
}

/** Whether a board numbers itself exactly as the clues of a white crossword do. */
export function numberingFits(board: Board, across: Iterable<string>, down: Iterable<string>): boolean {
  const slots = boardSlots(board)
  const same = (direction: Direction, labels: Iterable<string>) => {
    const have = slots.filter((s) => s.direction === direction).map((s) => String(s.number))
    const want = new Set(labels)
    return want.size > 0 && have.length === want.size && have.every((n) => want.has(n))
  }
  return same('across', across) && same('down', down)
}

export function countBlack(cells: string[]): number {
  return cells.filter(isBlack).length
}

/** What a solver returned, as a board. Squares that were given in print stay as they are. */
export function cleanHiddenGrid(rows: number, cols: number, modelGrid: string[], given: string[], language: PuzzleLanguage): string[] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const fixed = given[r]?.[c]
      if (fixed && fixed !== '.') return fixed
      const cell = modelGrid[r]?.[c]
      return cell === '#' ? '#' : (normalizeLetter(cell, language) ?? '?')
    }).join(''),
  )
}

/** Clue lists as sent to the solver. */
export function hiddenClues(clues: Map<string, string>, kind: HiddenKind): HiddenClue[] {
  return [...clues].map(([label, clue]) => (kind === 'lines' ? { label, clue: clue.replace(COUNT, '').trim(), blacks: blackCount(clue) } : { label, clue }))
}
