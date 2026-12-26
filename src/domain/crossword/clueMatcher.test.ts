import { describe, expect, it } from 'vitest'
import { matchClues, type ReadLine } from './clueMatcher'

const page = (...texts: string[]): ReadLine[] => texts.map((text, i) => ({ text, top: i * 50, bottom: i * 50 + 20 }))

describe('matchClues', () => {
  it('reads a clean English list', () => {
    const clues = matchClues(page('ACROSS', '1. Feline pet', '3) Capital of France', 'DOWN', '1. Automobile', '2: Mythical giant'), { across: [1, 3], down: [1, 2] }, 'en')
    expect([...clues.across]).toEqual([[1, 'Feline pet'], [3, 'Capital of France']])
    expect([...clues.down]).toEqual([[1, 'Automobile'], [2, 'Mythical giant']])
  })

  it('works out misread Hebrew numbers from their order', () => {
    const clues = matchClues(
      page('תשבץ', 'מאוזן', '. מחה כנגד.', '3 כתובת בראש פרק.', '0. אות הניצחון.', 'וו. תש.', 'ל. נותן בירושה.', '| "1 ש', 'מאונך', 'דועך לאט.', '3. רזה.'),
      { across: [1, 3, 10, 11, 19], down: [1, 2, 3] },
      'he',
    )
    expect([...clues.across]).toEqual([[1, 'מחה כנגד.'], [3, 'כתובת בראש פרק.'], [10, 'אות הניצחון.'], [11, 'תש.'], [19, 'נותן בירושה.']])
    expect([...clues.down]).toEqual([[1, 'דועך לאט.'], [3, 'רזה.']])
  })

  it('joins a clue that runs on to a second line', () => {
    const lines: ReadLine[] = [
      { text: '1. A long clue that wrapped', top: 0, bottom: 20 },
      { text: 'onto a second line', top: 28, bottom: 48 },
      { text: '3. Short clue', top: 60, bottom: 80 },
    ]
    expect([...matchClues(lines, { across: [1, 3], down: [] }, 'en').across]).toEqual([[1, 'A long clue that wrapped onto a second line'], [3, 'Short clue']])
  })

  it('takes a second photo that holds only the end of the list', () => {
    const clues = matchClues(page('36. מדבר.', '7. ידיד, רע.', '40 אלפית המטר.'), { across: [1, 3, 7, 10], down: [1, 2, 34, 36, 37, 40] }, 'he')
    expect(clues.across.size).toBe(0)
    expect([...clues.down]).toEqual([[36, 'מדבר.'], [37, 'ידיד, רע.'], [40, 'אלפית המטר.']])
  })

  it('keeps later clues in place when one line is unclear', () => {
    const lines = page('. מרד', 'ו. רמה (בספרות).', '. אספקת הון.', 'פרח בר.')
    lines[0].doubtful = true
    expect([...matchClues(lines, { across: [20, 21, 22, 25], down: [] }, 'he').across.keys()]).toEqual([20, 21, 22, 25])
    expect(matchClues(lines, { across: [20, 21, 22, 25], down: [] }, 'he').across.get(25)).toBe('פרח בר.')
  })

  it('does not give the number of the next clue to the rest of a long one', () => {
    const lines = page('35. בגלל האויב המחזאי האירי אוהב את הבשר', 'לא מבושל.', 'לעולם זה לא מספיק.', 'שחקן בעבר.', "תחילת הפתרונות בעמ' 89")
    lines.forEach((line, i) => Object.assign(line, { top: i * 28, bottom: i * 28 + 20, full: i === 0, numbered: i !== 1 }))
    expect([...matchClues(lines, { across: [35, 36, 37], down: [] }, 'he').across]).toEqual([
      [35, 'בגלל האויב המחזאי האירי אוהב את הבשר לא מבושל.'],
      [36, 'לעולם זה לא מספיק.'],
      [37, 'שחקן בעבר.'],
    ])
  })
})
