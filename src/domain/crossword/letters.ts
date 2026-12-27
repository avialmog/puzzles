export type PuzzleLanguage = 'he' | 'en'

/**
 * Hebrew has five letters with a different shape at the end of a word (sofit): the model
 * will naturally write שלום with a final mem. A crossword cell cannot afford that: the
 * same cell is the end of the across answer and the middle of the down answer, so the
 * two entries would disagree about what letter is in it. Israeli crosswords therefore
 * use the standard form everywhere, and so do we — the model is told to, and anything it
 * returns anyway is folded back here.
 */
const FINAL_TO_STANDARD: Record<string, string> = {
  'ך': 'כ',
  'ם': 'מ',
  'ן': 'נ',
  'ף': 'פ',
  'ץ': 'צ',
}

export interface Alphabet {
  /** How to name the language inside a prompt. */
  name: string
  /** Letters the solver may use, in order. */
  letters: string[]
  /**
   * Every letter OCR may legitimately read off a printed grid. Wider than `letters` in
   * Hebrew: a printed puzzle can show a final form even though a solver should not
   * produce one, and OCR's job is to report what is on the page.
   */
  scanLetters: string[]
  /** Matches exactly one letter of `scanLetters`. */
  pattern: RegExp
}

const HEBREW_STANDARD = [...'אבגדהוזחטיכלמנסעפצקרשת']
const HEBREW_FINALS = [...'ךםןףץ']
const ENGLISH = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']

export const ALPHABETS: Record<PuzzleLanguage, Alphabet> = {
  he: {
    name: 'Hebrew',
    letters: HEBREW_STANDARD,
    scanLetters: [...HEBREW_STANDARD, ...HEBREW_FINALS],
    pattern: /[א-ת]/,
  },
  en: { name: 'English', letters: ENGLISH, scanLetters: ENGLISH, pattern: /[A-Za-z]/ },
}

/**
 * The first letter of this language found in a line of OCR output, or '' if there is
 * none. Hebrew is returned exactly as read — unlike a solved cell, a scanned cell should
 * not be second-guessed.
 */
export function firstLetterOf(text: string, language: PuzzleLanguage): string {
  const match = text.match(ALPHABETS[language].pattern)
  if (!match) return ''
  return language === 'he' ? match[0] : match[0].toUpperCase()
}

/**
 * One cell's letter as it should be stored, or null if the model put something there that
 * is not a letter of this language at all.
 */
export function normalizeLetter(ch: string | undefined, language: PuzzleLanguage): string | null {
  if (!ch) return null
  if (!ALPHABETS[language].pattern.test(ch)) return null
  return language === 'he' ? (FINAL_TO_STANDARD[ch] ?? ch) : ch.toUpperCase()
}

/**
 * Folds the model's answer onto our own black-cell pattern.
 *
 * The structure is ours and is not up for negotiation — only the letters in white cells
 * come from the model. A cell it could not fill becomes '?', which the UI shows as a gap
 * for the user to finish rather than as a wrong letter.
 */
export function cleanSolvedGrid(black: boolean[][], modelGrid: string[], language: PuzzleLanguage): string[] {
  return black.map((blackRow, r) =>
    blackRow
      .map((isBlack, c) => {
        if (isBlack) return '#'
        return normalizeLetter(modelGrid[r]?.[c], language) ?? '?'
      })
      .join(''),
  )
}

const NUMERAL_ONES = ['', ...'אבגדהוזחט']
const NUMERAL_TENS = ['', ...'יכלמ']

/** 1 -> א, 11 -> יא, 15 -> טו: how a Hebrew puzzle labels its rows. Good up to 49. */
export function hebrewNumeral(n: number): string {
  // 15 and 16 would spell out part of the divine name, so they are written 9+6 and 9+7.
  if (n === 15) return 'טו'
  if (n === 16) return 'טז'
  return NUMERAL_TENS[Math.floor(n / 10)] + NUMERAL_ONES[n % 10]
}

/** The number a Hebrew label stands for, or 0 for letters that are no such label. */
export function hebrewNumeralValue(label: string): number {
  for (let n = 1; n < 50; n++) if (hebrewNumeral(n) === label) return n
  return 0
}
