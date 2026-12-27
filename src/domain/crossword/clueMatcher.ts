import { hebrewNumeralValue } from './letters'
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
  /** Whether the line runs to the far side of its column, so that the clue may go on below. */
  full?: boolean
  /**
   * Whether something is printed where the clue number belongs, readable or not. A line with
   * nothing there goes on from the one above, or is no clue at all.
   */
  numbered?: boolean
  /** Set when the spacing shows a line here that the reader skipped. Its text is empty. */
  lost?: boolean
  /** The number in brackets at the end of the line, when a second reading was made of it. */
  count?: number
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

export interface Clue {
  /** No number is printed beside it, and the line above had no room left. */
  continues?: boolean
  doubtful?: boolean
  numbered?: boolean
  digits: string
  text: string
}

/** A row label such as ג or יא, as the rows of an Italian crossword have. */
const LETTER_LABEL = /^[^\sא-ת0-9]{0,2}\s*([א-ת]{1,2})\s*[.)]\s*(?=\S)/

/** With `letters`, a label may be a Hebrew numeral, and is returned as the number it stands for. */
function splitMarker(line: string, letters = false): Clue {
  const label = letters ? line.match(LETTER_LABEL) : null
  if (label) return { digits: String(hebrewNumeralValue(label[1])), text: line.slice(label[0].length).trim() }
  const match = line.match(MARKER)
  if (!match) return { digits: '', text: line.trim() }
  const digits = [...(match[1] ?? '')].map((ch) => DIGIT_LOOKALIKES[ch] ?? ch).join('')
  return { digits, text: line.slice(match[0].length).trim() }
}

/** Which list a line is the heading of, if any. Tolerates a misread letter in Hebrew. */
function headingOf(text: string): Direction | null {
  if (/^[^א-ת]*מאוזן[^א-ת]*$/.test(text)) return 'across'
  if (/^[^א-ת]*מאונך[^א-ת]*$/.test(text)) return 'down'
  // A heading stands alone; a clue of one short word has a number or a full stop.
  if (/[.\d]/.test(text)) return null
  const word = text.replace(/[^א-תA-Za-z]/g, '')
  // מאונך first: misread as מאונן, it would pass for a misread מאוזן.
  if (/^down$/i.test(word) || /^(?:מא?ו?|או)[נג][א-ת]?$/.test(word)) return 'down'
  if (/^across$/i.test(word) || /^(?:מא[א-ת]{0,2}|או)[ןז]$/.test(word)) return 'across'
  return null
}

/** Books say at the foot of the page where the solutions are. */
const FOOTER = /פתרונות בעמ|הפתרונות|solutions? (?:on|begin|start)/i

/** How well the number printed on a line agrees with the number a clue must have. */
function agreement({ digits, doubtful, numbered, continues }: Clue, expected: number): number {
  if (continues) return 0.1
  return PAIRED * (doubtful ? DOUBT : 1) * (numbered === false && digits === '' ? DOUBT : 1) + digitsAgreement(digits, String(expected))
}

/**
 * What any pair is worth, whatever its digits say. Numbers are misread far more often than
 * lines are missed, so using every line comes before pleasing one doubtful digit.
 */
const PAIRED = 2
/** What is left of that for each sign that a line may not be a clue. */
const DOUBT = 0.4

export function digitsAgreement(digits: string, wanted: string): number {
  if (digits === '') return 0.6
  if (digits === wanted) return 3
  // The first digit gets lost at the edge of a page; the last one hardly ever does.
  if (wanted.endsWith(digits)) return 2
  if (wanted.startsWith(digits)) return 0.8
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

/** Lines that may be clues, with their numbers split off and wrapped lines marked. */
export function clueLines(section: ReadLine[], language: PuzzleLanguage, letterLabels = false): (Clue & { line: ReadLine })[] {
  return section
    .filter((line) => !FOOTER.test(line.text))
    .map((line) => ({ line, doubtful: line.doubtful, numbered: line.numbered, ...splitMarker(line.text, letterLabels) }))
    .map((clue, i, all) => ({
      ...clue,
      continues: clue.digits === '' && clue.numbered === false && i > 0 && all[i - 1].line.full === true,
    }))
    .filter((clue) => clue.line.lost || (clue.text.match(LETTER[language]) ?? []).length >= 2)
}

/** Splits a page at its ACROSS and DOWN headings, or null when it has neither. */
export function splitSections(lines: ReadLine[]): Record<Direction, ReadLine[]> | null {
  const headings = lines.map((line) => headingOf(line.text))
  const firstHeading = headings.find((h) => h !== null)
  if (!firstHeading) return null

  // What stands before a DOWN heading, with no ACROSS heading seen, is the end of ACROSS.
  let current: Direction | null = firstHeading === 'down' ? 'across' : null
  const sections: Record<Direction, ReadLine[]> = { across: [], down: [] }
  // A short first line without a full stop is that ACROSS heading, smudged.
  const smudged = firstHeading === 'down' ? lines.findIndex((line) => /[א-תA-Za-z]/.test(line.text)) : -1
  lines.forEach((line, i) => {
    if (i === smudged && !headings[i] && /^[^.\d]{1,6}$/.test(line.text)) return
    if (headings[i]) current = headings[i]
    // The wider gap below a heading is not a lost line.
    else if (current && !(line.lost && (headings[i - 1] || headings[i + 1]))) sections[current].push(line)
  })
  return sections
}

/**
 * Attaches each clue read off a page to its number and direction.
 *
 * With `letterRows`, the across clues may be labelled א, ב, ג instead of 1, 2, 3.
 */
export function matchClues(lines: ReadLine[], expected: ClueNumbers, language: PuzzleLanguage, letterRows = false): MatchedClues {
  const matched: MatchedClues = { across: new Map(), down: new Map() }
  type Entry = { direction: Direction; number: number }
  const all: Entry[] = [
    ...expected.across.map((number): Entry => ({ direction: 'across', number })),
    ...expected.down.map((number): Entry => ({ direction: 'down', number })),
  ]

  function assign(section: ReadLine[], entries: Entry[]) {
    const usable = clueLines(section, language, letterRows)
    let previous: { entry: Entry; line: ReadLine } | null = null
    pair(usable, entries.map((e) => e.number)).forEach((index, i) => {
      const { line, text, digits, doubtful } = usable[i]
      if (index !== -1) {
        previous = { entry: entries[index], line }
        if (!line.lost) matched[previous.entry.direction].set(previous.entry.number, text)
      } else if (previous && digits === '' && !doubtful && !line.numbered && !line.lost && previous.line.full !== false) {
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

  const sections = splitSections(lines)
  if (!sections) {
    assign(lines, all)
    return matched
  }
  assign(sections.across, all.filter((e) => e.direction === 'across'))
  assign(sections.down, all.filter((e) => e.direction === 'down'))
  return matched
}
