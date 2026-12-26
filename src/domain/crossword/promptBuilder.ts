import { ALPHABETS, type PuzzleLanguage } from './letters'
import type { SolveCipherRequest, SolveCluesRequest, SolveCrosswordClue } from './types'

/**
 * What the model is allowed to write in a cell.
 *
 * Hebrew needs the extra sentence about final forms: a cell sits in both an across and a
 * down answer, so if the model ends a word with ם the crossing entry would need מ in the
 * same square. Israeli crosswords use the standard form throughout for exactly that
 * reason. `letters.ts` also folds any final form that slips through.
 */
function letterRule(language: PuzzleLanguage): string {
  if (language === 'he') {
    return [
      'Answers are Hebrew words written in Hebrew letters, no niqqud, no punctuation and no spaces.',
      'Use only the standard form of every letter, never a final (sofit) form: write מ and not ם, נ and not ן, כ and not ך, פ and not ף, צ and not ץ — even at the end of a word.',
      'A square belongs to both its across and its down answer, so the two must agree on the one letter in it, and only the standard forms let them.',
    ].join(' ')
  }
  return 'Answers are uppercase English letters only, no punctuation or spaces.'
}

/** Stands in for a clue the scan could not read; its answer comes from the crossings. */
const UNREAD_CLUE = '[clue not readable]'

function buildDiagram(request: SolveCluesRequest): string {
  const grid: string[][] = request.black.map((row) => row.map((isBlack) => (isBlack ? '#' : '.')))

  // Mark each clue's answer-start cell with its number, so the model can line up
  // clue numbers with grid positions instead of inferring them from list order alone.
  for (const clue of [...request.across, ...request.down]) {
    grid[clue.row][clue.col] = String(clue.number)
  }

  return grid.map((row) => row.join(' ')).join('\n')
}

function formatClueList(clues: SolveCrosswordClue[]): string {
  return clues.map((c) => `${c.number}. ${c.clue || UNREAD_CLUE} (${c.length})`).join('\n')
}

export function buildCrosswordPrompt(request: SolveCluesRequest): string {
  return [
    `Here is a crossword grid, ${request.rows} rows by ${request.cols} columns. '#' marks a black/blocked cell; '.' marks a cell to be filled with a letter.`,
    '',
    buildDiagram(request),
    '',
    'ACROSS clues (clue number, text, and answer length in parentheses):',
    formatClueList(request.across),
    '',
    'DOWN clues:',
    formatClueList(request.down),
    '',
    ...(request.language === 'he'
      ? ['The puzzle reads right to left. Every row above, and every row of your answer, is in reading order: its first cell is the rightmost square on the page.']
      : []),
    'The clues were read from a photo by software, so a letter here and there may be wrong.',
    `Solve the crossword. The clues and the answers are in ${ALPHABETS[request.language].name}. Every across and down answer must be consistent with the letters it shares with crossing entries.`,
    letterRule(request.language),
  ].join('\n')
}

function buildCipherDiagram(request: SolveCipherRequest): string {
  const grid: string[][] = request.black.map((row, r) =>
    row.map((isBlack, c) => (isBlack ? '#' : String(request.numbers[r][c]))),
  )
  return grid.map((row) => row.join(' ')).join('\n')
}

export function buildCipherPrompt(request: SolveCipherRequest): string {
  const alphabet = ALPHABETS[request.language]
  const knownEntries = Object.entries(request.knownLetters)
  const knownText =
    knownEntries.length > 0
      ? knownEntries
          .map(([num, letter]) => `${num} = ${request.language === 'he' ? letter : letter.toUpperCase()}`)
          .join(', ')
      : '(none given)'

  return [
    `Here is a codeword (cipher) crossword grid, ${request.rows} rows by ${request.cols} columns. '#' marks a black/blocked cell. Every other cell shows a number from 1-${alphabet.letters.length}.`,
    '',
    buildCipherDiagram(request),
    '',
    `The same number always represents the same letter everywhere in the grid, and different numbers represent different letters: a 1-to-1 substitution cipher over the ${alphabet.letters.length} letters of the ${alphabet.name} alphabet (${alphabet.letters.join(' ')}).`,
    `There are no separate clues - every horizontal and vertical run of 2+ non-black cells must form a valid ${alphabet.name} word once the numbers are replaced by their letters.`,
    '',
    `Known number-to-letter mappings: ${knownText}`,
    '',
    'Solve for the complete number-to-letter mapping and return the fully solved grid using the actual letters, not the numbers.',
    letterRule(request.language),
  ].join('\n')
}
