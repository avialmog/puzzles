import { describe, expect, it } from 'vitest'
import { buildCipherPrompt, buildCrosswordPrompt } from './promptBuilder'
import type { SolveCipherRequest, SolveCluesRequest } from './types'

// . . #        1 2 #
// . . .   -->  3 . 4     (numbers are the derived slot-start positions)
// # . .        # 5 .
const request: SolveCluesRequest = {
  mode: 'clues',
  language: 'en',
  rows: 3,
  cols: 3,
  black: [
    [false, false, true],
    [false, false, false],
    [true, false, false],
  ],
  across: [
    { number: 1, length: 2, clue: 'Feline pet', row: 0, col: 0 },
    { number: 3, length: 3, clue: 'Opposite of out', row: 1, col: 0 },
    { number: 5, length: 2, clue: 'Afternoon nap', row: 2, col: 1 },
  ],
  down: [
    { number: 1, length: 2, clue: 'Automobile', row: 0, col: 0 },
    { number: 2, length: 3, clue: 'Mythical giant', row: 0, col: 1 },
    { number: 4, length: 2, clue: 'Beverage, briefly', row: 1, col: 2 },
  ],
}

describe('buildCrosswordPrompt', () => {
  const prompt = buildCrosswordPrompt(request)

  it('includes the grid dimensions', () => {
    expect(prompt).toContain('3 rows by 3 columns')
  })

  it('renders the grid diagram with derived slot numbers and black cells', () => {
    expect(prompt).toContain('1 2 #')
    expect(prompt).toContain('3 . 4')
    expect(prompt).toContain('# 5 .')
  })

  it('lists every across clue with its length', () => {
    expect(prompt).toContain('1. Feline pet (2)')
    expect(prompt).toContain('3. Opposite of out (3)')
    expect(prompt).toContain('5. Afternoon nap (2)')
  })

  it('lists every down clue with its length', () => {
    expect(prompt).toContain('1. Automobile (2)')
    expect(prompt).toContain('2. Mythical giant (3)')
    expect(prompt).toContain('4. Beverage, briefly (2)')
  })

  it('asks for English answers and says nothing about Hebrew', () => {
    expect(prompt).toContain('in English')
    expect(prompt).toContain('uppercase English letters only')
    expect(prompt).not.toContain('sofit')
  })
})

describe('buildCrosswordPrompt in Hebrew', () => {
  const prompt = buildCrosswordPrompt({ ...request, language: 'he' })

  it('names the language', () => {
    expect(prompt).toContain('in Hebrew')
  })

  it('forbids final forms, and says which standard letter replaces each one', () => {
    // Without this the model ends words with ם, and the crossing answer then needs a
    // different letter in the very same square.
    expect(prompt).toContain('never a final (sofit) form')
    for (const [final, standard] of [
      ['ם', 'מ'],
      ['ן', 'נ'],
      ['ך', 'כ'],
      ['ף', 'פ'],
      ['ץ', 'צ'],
    ]) {
      expect(prompt).toContain(`${standard} and not ${final}`)
    }
  })

  it('does not ask for uppercase, which Hebrew does not have', () => {
    expect(prompt).not.toContain('uppercase')
  })

  it('still carries the grid and the clues', () => {
    expect(prompt).toContain('3 rows by 3 columns')
    expect(prompt).toContain('1 2 #')
    expect(prompt).toContain('1. Feline pet (2)')
  })
})

describe('buildCipherPrompt', () => {
  const cipher: SolveCipherRequest = {
    mode: 'cipher',
    language: 'en',
    rows: 1,
    cols: 2,
    black: [[false, false]],
    numbers: [[3, 7]],
    knownLetters: { 3: 'c' },
  }

  it('runs over 26 letters in English', () => {
    const prompt = buildCipherPrompt(cipher)
    expect(prompt).toContain('a number from 1-26')
    expect(prompt).toContain('26 letters of the English alphabet')
    expect(prompt).toContain('3 = C')
  })

  it('runs over 22 letters in Hebrew, and lists them', () => {
    const prompt = buildCipherPrompt({ ...cipher, language: 'he', knownLetters: { 3: 'ש' } })
    expect(prompt).toContain('a number from 1-22')
    expect(prompt).toContain('22 letters of the Hebrew alphabet')
    expect(prompt).toContain('א ב ג')
    expect(prompt).toContain('valid Hebrew word')
    expect(prompt).toContain('3 = ש')
  })

  it('does not list a final form among the cipher alphabet', () => {
    const prompt = buildCipherPrompt({ ...cipher, language: 'he' })
    const alphabetLine = prompt.split('\n').find((l) => l.includes('letters of the Hebrew alphabet'))!
    for (const final of ['ם', 'ן', 'ך', 'ף', 'ץ']) {
      expect(alphabetLine).not.toContain(final)
    }
  })
})

describe('buildCrosswordPrompt with a Hebrew scan', () => {
  it('says which way the rows run, and marks a clue that could not be read', () => {
    const prompt = buildCrosswordPrompt({ ...request, language: 'he', across: [{ ...request.across[0], clue: '' }, ...request.across.slice(1)] })
    expect(prompt).toContain('rightmost square')
    expect(prompt).toContain('1. [clue not readable] (2)')
    expect(buildCrosswordPrompt(request)).not.toContain('rightmost square')
  })
})
