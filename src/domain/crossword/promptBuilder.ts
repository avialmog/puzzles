import { ALPHABETS, type PuzzleLanguage } from './letters'
import type { HiddenClue, SolveCipherRequest, SolveCluesRequest, SolveCrosswordClue, SolveHiddenRequest } from './types'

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

function formatHiddenClues(clues: HiddenClue[]): string {
  return clues
    .map((c) => {
      const blacks = c.blacks === undefined ? '' : ` [black squares: ${c.blacks ?? 'not readable'}]`
      return `${c.label}. ${c.clue || UNREAD_CLUE}${blacks}`
    })
    .join('\n')
}

const HIDDEN_RULES = {
  lines: [
    'This is an "Italian" crossword. The black squares are not shown and the clues are not numbered.',
    'There is one line of clues for every row (ACROSS, top to bottom) and every column (DOWN, in reading order). It gives the clues of all answers in that row or column, in order, separated by *, and how many black squares the row or column has.',
    'Answers in a line are separated by one or more black squares. A single letter between black squares, or at an edge, has no clue but still counts as a white square.',
    'The number of black squares in every row and column must come out exactly as given; the totals for rows and for columns are the same number.',
  ],
  numbers: [
    'This is a "white" crossword: an ordinary numbered crossword whose black squares and numbers are not shown.',
    'Place the black squares so that standard numbering gives exactly the clue numbers listed. Going through the white squares in reading order, a square gets the next number if an across answer of 2 or more letters starts there, or a down answer does, or both.',
    'Every number must be an across start, a down start or both, exactly as the two lists say.',
  ],
}

export function buildHiddenPrompt(request: SolveHiddenRequest): string {
  const givenAny = request.given.some((row) => /[^.]/.test(row))
  return [
    `Here is a crossword of ${request.rows} rows by ${request.cols} columns.`,
    ...HIDDEN_RULES[request.kind],
    '',
    ...(givenAny ? ["Squares printed in the puzzle ('#' black, '.' unknown). These are certain:", request.given.join('\n'), ''] : []),
    'ACROSS clues:',
    formatHiddenClues(request.across),
    '',
    'DOWN clues:',
    formatHiddenClues(request.down),
    '',
    ...(request.language === 'he'
      ? ['The puzzle reads right to left. Every row above, and every row of your answer, is in reading order: its first cell is the rightmost square on the page, and column 1 is the rightmost column.']
      : []),
    'The clues were read from a photo by software, so letters, numbers and separators may be wrong here and there, and the start or end of a line may be cut off.',
    `Find the black squares and the letters. The clues and the answers are in ${ALPHABETS[request.language].name}. Every across and down answer must agree on the letters they share.`,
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
