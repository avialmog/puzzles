import type { Direction, PuzzleLanguage } from './types'

/** One line of print, as read off the page. */
export interface ReadLine {
  text: string
  /** Position down the page, in any unit. Starts again at the top of each column. */
  top: number
  bottom: number
  /**
   * Set when the reader was not sure of any word. Such a line may be a drawing, but it may
   * also be a clue, and leaving it out would hand its number to the next one.
   */
  doubtful?: boolean
}

export interface ClueNumbers {
  across: number[]
  down: number[]
}

export type MatchedClues = Record<Direction, Map<number, string>>

const LETTER: Record<PuzzleLanguage, RegExp> = { he: /[א-ת]/g, en: /[A-Za-z]/g }

/** The reader has no digits to choose from in some fonts and picks a letter shaped like one. */
const DIGIT_LOOKALIKES: Record<string, string> = { ו: '1', ס: '0', l: '1', I: '1', O: '0' }

/**
 * A clue number with its punctuation, or what the reader made of it: digits, letters shaped
 * like digits, one or two stray letters before a full stop, or just specks.
 */
const MARKER =
  /^[^\sא-תA-Za-z0-9(]{0,2}\s*(?:([0-9]{1,2}[וסlIO]?|[וסlIO][0-9וסlIO]?(?=\s*[.)]\s*\S)|ו{1,2}(?=\s))|[א-ת]{1,2}(?=[.)]\s*\S))?[^א-תA-Za-z0-9("]*/

interface Clue {
  doubtful?: boolean
  digits: string
  text: string
}

function splitMarker(line: string): Clue {
  const match = line.match(MARKER)
  if (!match) return { digits: '', text: line.trim() }
  const digits = [...(match[1] ?? '')].map((ch) => DIGIT_LOOKALIKES[ch] ?? ch).join('')
  return { digits, text: line.slice(match[0].length).trim() }
}

/** Which list a line is the heading of, if any. Tolerates a misread letter in Hebrew. */
function headingOf(text: string): Direction | null {
  const word = text.replace(/[^א-תA-Za-z]/g, '')
  // מאונך first: misread as מאונן, it would pass for a misread מאוזן.
  if (/^down$/i.test(word) || /^מא?ו?[נג][א-ת]?$/.test(word)) return 'down'
  if (/^across$/i.test(word) || /^מא[א-ת]{0,2}[ןז]$/.test(word)) return 'across'
  return null
}

/** How well the number printed on a line agrees with the number a clue must have. */
function agreement({ digits, doubtful }: Clue, expected: number): number {
  return (doubtful ? PAIRED_DOUBTFUL : PAIRED) + digitsAgreement(digits, String(expected))
}

/**
 * What any pair is worth, whatever its digits say. Numbers are misread far more often than
 * lines are missed, so using every line comes before pleasing one doubtful digit.
 */
const PAIRED = 2
const PAIRED_DOUBTFUL = 0.6

function digitsAgreement(digits: string, wanted: string): number {
  if (digits === '') return 0.6
  if (digits === wanted) return 3
  if (wanted.endsWith(digits) || wanted.startsWith(digits)) return 2
  return 0.2
}

/**
 * Pairs lines with clue numbers, keeping both in order.
 *
 * The numbers are known from the grid, and clues are printed in that order. So a number
 * that was misread, or not read at all, is settled by the lines around it.
 */
function pair(lines: Clue[], numbers: number[]): number[] {
  const rows = lines.length
  const cols = numbers.length
  const best = Array.from({ length: rows + 1 }, () => new Float64Array(cols + 1))
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], best[i + 1][j + 1] + agreement(lines[i], numbers[j]))
    }
  }
  const result = new Array<number>(rows).fill(-1)
  for (let i = 0, j = 0; i < rows && j < cols; ) {
    if (best[i][j] === best[i + 1][j + 1] + agreement(lines[i], numbers[j])) result[i++] = j++
    else if (best[i][j] === best[i + 1][j]) i++
    else j++
  }
  return result
}

/** Attaches each clue read off a page to its number and direction. */
export function matchClues(lines: ReadLine[], expected: ClueNumbers, language: PuzzleLanguage): MatchedClues {
  const matched: MatchedClues = { across: new Map(), down: new Map() }
  const headings = lines.map((line) => headingOf(line.text))
  const hasHeading = headings.some((h) => h !== null)
  const firstHeading = headings.find((h) => h !== null)

  type Entry = { direction: Direction; number: number }
  const all: Entry[] = [
    ...expected.across.map((number): Entry => ({ direction: 'across', number })),
    ...expected.down.map((number): Entry => ({ direction: 'down', number })),
  ]

  function assign(section: ReadLine[], entries: Entry[]) {
    const usable = section
      .map((line) => ({ line, doubtful: line.doubtful, ...splitMarker(line.text) }))
      .filter((clue) => (clue.text.match(LETTER[language]) ?? []).length >= 2)
    let previous: { entry: Entry; line: ReadLine } | null = null
    pair(usable, entries.map((e) => e.number)).forEach((index, i) => {
      const { line, text, digits, doubtful } = usable[i]
      if (index !== -1) {
        previous = { entry: entries[index], line }
        matched[previous.entry.direction].set(previous.entry.number, text)
      } else if (previous && digits === '' && !doubtful) {
        // Directly below the last clue and without a number: the rest of a long clue.
        const gap = line.top - previous.line.bottom
        if (gap > -10 && gap < (previous.line.bottom - previous.line.top) * 0.9) {
          const clues = matched[previous.entry.direction]
          clues.set(previous.entry.number, `${clues.get(previous.entry.number)} ${text}`)
          previous = { ...previous, line }
        }
      }
    })
  }

  if (!hasHeading) {
    assign(lines, all)
    return matched
  }

  // What stands before a DOWN heading, with no ACROSS heading seen, is the end of ACROSS.
  let current: Direction | null = firstHeading === 'down' ? 'across' : null
  const sections: Record<Direction, ReadLine[]> = { across: [], down: [] }
  lines.forEach((line, i) => {
    if (headings[i]) current = headings[i]
    else if (current) sections[current].push(line)
  })
  assign(sections.across, all.filter((e) => e.direction === 'across'))
  assign(sections.down, all.filter((e) => e.direction === 'down'))
  return matched
}
