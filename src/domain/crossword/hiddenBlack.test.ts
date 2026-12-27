import { describe, expect, it } from 'vitest'
import type { ReadLine } from './clueMatcher'
import { blackCount, boardSlots, cleanHiddenGrid, countBlack, hiddenClues, lineLabel, matchLineClues, numberClues, numberingFits, parseClueList } from './hiddenBlack'
import { hebrewNumeral, hebrewNumeralValue } from './letters'
import { buildHiddenPrompt } from './promptBuilder'

const page = (...texts: string[]): ReadLine[] => texts.map((text, i) => ({ text, top: i * 50, bottom: i * 50 + 20 }))
const board = (...rows: string[]) => rows.map((row) => [...row].map((c) => (c === '.' ? '' : c)))

describe('labels', () => {
  it('numbers Hebrew rows with letters and columns with digits', () => {
    expect([0, 9, 10, 14, 15].map((i) => lineLabel('across', i, 'he'))).toEqual(['א', 'י', 'יא', 'טו', 'טז'])
    expect(lineLabel('down', 10, 'he')).toBe('11')
    expect(lineLabel('across', 2, 'en')).toBe('3')
  })
  it('reads a label back', () => {
    for (let n = 1; n <= 30; n++) expect(hebrewNumeralValue(hebrewNumeral(n))).toBe(n)
    expect(hebrewNumeralValue('שק')).toBe(0)
  })
})

describe('blackCount', () => {
  it.each([['מספיק * מדינה (4)', 4], ['מגופה * חוברת [2].', 2], ['מנגן על פסנתר [ו).', 1], ['מגופה (!).', 1], ['דרגה (ר"ת)', null], ['טקסט', null]])('%s', (clue, count) => {
    expect(blackCount(clue)).toBe(count)
  })
})

describe('matchLineClues', () => {
  it('attaches rows by letter and columns by number, and tidies the lines', () => {
    const clues = matchLineClues(
      page('מאוזן', 'א. פחות " כלי קשת [2).', 'ב. אות באנגלית * דלפון, אביון (3).', 'מאונך', '1. מגופה * חוברת קטנה (ו).', '2. יצור זעיר * מפזז (1).'),
      2, 2, 'he',
    )
    expect([...clues.across]).toEqual([[1, 'פחות * כלי קשת (2)'], [2, 'אות באנגלית * דלפון, אביון (3)']])
    expect([...clues.down]).toEqual([[1, 'מגופה * חוברת קטנה (1)'], [2, 'יצור זעיר * מפזז (1)']])
  })
  it('takes the second reading of a count over the first', () => {
    const lines = page('מאוזן', 'א. מספיק * מדינה (8).', 'מאונך', '1. מגופה (1).')
    lines[1].count = 4
    expect(matchLineClues(lines, 1, 1, 'he').across.get(1)).toBe('מספיק * מדינה (4)')
  })
})

describe('text that is not a clue', () => {
  it('skips the rules printed above an Italian crossword', () => {
    const lines = page('בתשבץ זה אין מספרים', 'הסימן * מציין התחלת הגדרה', 'מאוזן', 'כלי * צבע (2)', 'עיר * נהר (1)', 'שמח * עצוב 3).', 'מאונך', 'גר * שר (2)', 'חם * קר (2)', 'לח * יבש (1)')
    const { across, down } = matchLineClues(lines, 3, 3, 'he')
    expect([...across.values()]).toEqual(['כלי * צבע (2)', 'עיר * נהר (1)', 'שמח * עצוב (3)'])
    expect(down.size).toBe(3)
  })

  it('leaves out drawings and the foot of the page in a white crossword', () => {
    const clues = ['1. שלום רב.', '2. בוקר טוב.', '3. ערב טוב.', '4. לילה טוב.', '5. להתראות.', '6. תודה רבה.', '7. בבקשה.']
    const lines = [...page('מאוזן', ...clues), { text: '22 בסוף החוברת', top: 600, bottom: 620 }]
    const drawing = [{ text: '2 7', top: 10, bottom: 30, doubtful: true }, { text: 'ל א', top: 60, bottom: 80, doubtful: true }]
    const { across } = numberClues([...lines, ...drawing], 'he')
    expect([...across.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7])
  })
})

describe('numberClues', () => {
  it('works out the numbers when some were misread', () => {
    // True numbers: across 1 4 9 10, down 1 2 3 4 5 6 7 8 10.
    const clues = numberClues(
      page('מאוזן', '. בא לאחר', '4. קיבוץ', '9. ללא נעלים', '0. ספנות', 'מאונך', '1. זמרת', '2. כר מרעה', 'שן המפתח', '4. מפקד', '5. גוף', '6. כלי', '1. אמונה', '8. תהליך', '10. יושב ראש'),
      'he',
    )
    expect([...clues.across.keys()]).toEqual([1, 4, 9, 10])
    expect([...clues.down.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10])
  })
})

describe('boards', () => {
  const solved = board('CAT', 'A#O', 'BEE')
  it('numbers itself from its black squares', () => {
    expect(boardSlots(solved).map((s) => `${s.number}${s.direction[0]}`)).toEqual(['1a', '1d', '2d', '3a'])
    expect(numberingFits(solved, ['1', '3'], ['1', '2'])).toBe(true)
    expect(numberingFits(board('...', '...', '...'), ['1', '3'], ['1', '2'])).toBe(false)
    expect(countBlack(solved[1])).toBe(1)
  })
  it('keeps printed squares over what the solver says', () => {
    expect(cleanHiddenGrid(2, 3, ['םא#', 'x'], ['..ב', '#..'], 'he')).toEqual(['מאב', '#??'])
  })
  it('reads an edited list back', () => {
    expect([...parseClueList('א. פחות * כלי (2)\n\nיא. עוד\n12) x')]).toEqual([['א', 'פחות * כלי (2)'], ['יא', 'עוד'], ['12', 'x']])
  })
})

describe('buildHiddenPrompt', () => {
  const base = { mode: 'hidden' as const, language: 'he' as const, rows: 2, cols: 2 }
  it('gives an Italian crossword its counts', () => {
    const across = hiddenClues(new Map([['א', 'פחות * כלי קשת (2)'], ['ב', 'משהו']]), 'lines')
    const prompt = buildHiddenPrompt({ ...base, kind: 'lines', across, down: [], given: ['..', '..'] })
    expect(prompt).toContain('א. פחות * כלי קשת [black squares: 2]')
    expect(prompt).toContain('ב. משהו [black squares: not readable]')
    expect(prompt).not.toContain('These are certain')
    expect(prompt).toContain('rightmost square')
  })
  it('gives a white crossword its printed squares', () => {
    const prompt = buildHiddenPrompt({ ...base, kind: 'numbers', across: [{ label: '1', clue: 'a' }], down: [], given: ['.#', 'ה.'] })
    expect(prompt).toContain('.#\nה.')
    expect(prompt).toContain('1. a\n')
  })
})
