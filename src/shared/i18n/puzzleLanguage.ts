import type { PuzzleLanguage } from '../../domain/crossword/letters'

/**
 * Which language a scanned puzzle is assumed to be in: whichever the interface is in.
 *
 * i18next hands out tags like 'he', 'he-IL' or 'en-US', so this matches on the prefix.
 * Anything that is not Hebrew falls back to English, because the solver has exactly two
 * alphabets and English is the safer default for a tag we do not recognise.
 */
export function puzzleLanguageFrom(tag: string | undefined): PuzzleLanguage {
  return tag?.toLowerCase().startsWith('he') ? 'he' : 'en'
}
