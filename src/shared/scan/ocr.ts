import { createWorker, PSM, type Worker } from 'tesseract.js'
import { ALPHABETS, type PuzzleLanguage } from '../../domain/crossword/letters'

// Re-exported so no page has to import tesseract.js itself: every worker in the app
// should come from here, with the local model path already set.
export { PSM }

/**
 * Where the Tesseract language models are served from.
 *
 * They are committed under `public/tessdata`, so scanning needs no network at all. The
 * default would fetch them from a CDN on every first use, which an app whose progress
 * lives in `localStorage` has no business depending on.
 *
 * The two files are deliberately from different tiers. Hebrew uses the accurate model
 * (2.1 MB) because Hebrew is the hard case here; English uses the fast one (1.9 MB
 * instead of 10.9 MB) because it is only ever asked for single characters out of a
 * whitelist, where the accurate model earns nothing.
 */
const LANG_PATH = `${import.meta.env.BASE_URL}tessdata`

const TESSERACT_LANG: Record<PuzzleLanguage, string> = { he: 'heb', en: 'eng' }

/** Digits are the same in both languages, so digit-only scans always use the English model. */
const DIGIT_LANG = 'eng'

async function make(lang: string): Promise<Worker> {
  return createWorker(lang, undefined, { langPath: LANG_PATH, gzip: true })
}

/**
 * A worker that reads printed digits out of a cell.
 *
 * The mode is the caller's: a Sudoku cell holds one digit (`SINGLE_CHAR`), a codeword
 * cell holds a number up to 22 and needs `SINGLE_WORD` to keep both digits together.
 */
export async function createDigitWorker(whitelist: string, mode: PSM = PSM.SINGLE_CHAR): Promise<Worker> {
  const worker = await make(DIGIT_LANG)
  await worker.setParameters({
    tessedit_pageseg_mode: mode,
    tessedit_char_whitelist: whitelist,
  })
  return worker
}

/** A worker that reads one printed letter per cell, in the given language. */
export async function createLetterWorker(language: PuzzleLanguage): Promise<Worker> {
  const worker = await make(TESSERACT_LANG[language])
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_CHAR,
    tessedit_char_whitelist: ALPHABETS[language].scanLetters.join(''),
  })
  return worker
}

/**
 * A worker that reads a block of running text — a clue, or a whole clue list.
 *
 * No whitelist: clues contain spaces, digits and punctuation, and restricting the
 * character set would mangle them.
 */
export async function createTextWorker(language: PuzzleLanguage, mode: PSM = PSM.SINGLE_BLOCK): Promise<Worker> {
  const worker = await make(TESSERACT_LANG[language])
  await worker.setParameters({ tessedit_pageseg_mode: mode })
  return worker
}
