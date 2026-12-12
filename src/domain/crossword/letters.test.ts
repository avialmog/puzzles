import { describe, expect, it } from 'vitest'
import { ALPHABETS, cleanSolvedGrid, firstLetterOf, normalizeLetter } from './letters'

describe('firstLetterOf', () => {
  it('pulls one letter out of noisy OCR output', () => {
    expect(firstLetterOf(' \n b \n', 'en')).toBe('B')
    expect(firstLetterOf('|ש|\n', 'he')).toBe('ש')
  })

  it('returns nothing when OCR read no letter of that language', () => {
    expect(firstLetterOf('7', 'he')).toBe('')
    expect(firstLetterOf('ש', 'en')).toBe('')
    expect(firstLetterOf('', 'he')).toBe('')
  })

  it('reports a Hebrew final form as printed instead of folding it', () => {
    // A solved cell gets normalised; a scanned cell is evidence about the page, and the
    // puzzle may genuinely print a final form. See normalizeLetter for the other case.
    expect(firstLetterOf('ם', 'he')).toBe('ם')
    expect(normalizeLetter('ם', 'he')).toBe('מ')
  })

  it('can read back every letter OCR is allowed to produce', () => {
    for (const lang of ['he', 'en'] as const) {
      for (const letter of ALPHABETS[lang].scanLetters) {
        expect(firstLetterOf(letter, lang)).not.toBe('')
      }
    }
  })
})

describe('normalizeLetter', () => {
  it('uppercases English letters', () => {
    expect(normalizeLetter('a', 'en')).toBe('A')
    expect(normalizeLetter('Z', 'en')).toBe('Z')
  })

  it('keeps standard Hebrew letters as they are', () => {
    expect(normalizeLetter('א', 'he')).toBe('א')
    expect(normalizeLetter('ש', 'he')).toBe('ש')
  })

  it('folds every Hebrew final form onto its standard form', () => {
    expect(normalizeLetter('ך', 'he')).toBe('כ')
    expect(normalizeLetter('ם', 'he')).toBe('מ')
    expect(normalizeLetter('ן', 'he')).toBe('נ')
    expect(normalizeLetter('ף', 'he')).toBe('פ')
    expect(normalizeLetter('ץ', 'he')).toBe('צ')
  })

  it('rejects a letter of the other language', () => {
    expect(normalizeLetter('A', 'he')).toBeNull()
    expect(normalizeLetter('א', 'en')).toBeNull()
  })

  it('rejects digits, punctuation, spaces and nothing at all', () => {
    for (const ch of ['5', '-', ' ', '#', '?', '', undefined]) {
      expect(normalizeLetter(ch, 'he')).toBeNull()
      expect(normalizeLetter(ch, 'en')).toBeNull()
    }
  })

  it('accepts every letter of its own alphabet', () => {
    for (const lang of ['he', 'en'] as const) {
      for (const letter of ALPHABETS[lang].letters) {
        expect(normalizeLetter(letter, lang)).not.toBeNull()
      }
    }
  })
})

describe('cleanSolvedGrid', () => {
  const black = [
    [false, false, true],
    [false, false, false],
  ]

  it('is the regression this fix exists for: a Hebrew answer survives', () => {
    // Before the language was threaded through, every Hebrew cell came back '?'.
    const grid = cleanSolvedGrid(black, ['שלג', 'ברזל'], 'he')
    expect(grid).toEqual(['של#', 'ברז'])
  })

  it('normalises a final form, wherever the model put it', () => {
    // 'מים' ends in a final mem, which in a grid has to be written as a standard one.
    const grid = cleanSolvedGrid(black, ['שלג', 'מים'], 'he')
    expect(grid[1]).toBe('מימ')
  })

  it('keeps our black-cell pattern even when the model disagrees', () => {
    const grid = cleanSolvedGrid(black, ['ABC', 'DEF'], 'en')
    expect(grid).toEqual(['AB#', 'DEF'])
  })

  it("marks a cell the model could not fill with '?'", () => {
    const grid = cleanSolvedGrid(black, ['A C', 'D-F'], 'en')
    expect(grid).toEqual(['A?#', 'D?F'])
  })

  it('fills in rows the model omitted entirely', () => {
    const grid = cleanSolvedGrid(black, ['AB'], 'en')
    expect(grid).toEqual(['AB#', '???'])
  })
})
