import { describe, expect, it } from 'vitest'
import { buildChatPrompt, readPastedGrid } from './pastedAnswer'
import type { SolveCluesRequest, SolveHiddenRequest } from './types'

const clues: SolveCluesRequest = {
  mode: 'clues', language: 'he', rows: 2, cols: 3, across: [], down: [],
  black: [[false, false, true], [false, false, false]],
}
const hidden: SolveHiddenRequest = { mode: 'hidden', kind: 'lines', language: 'he', rows: 2, cols: 3, across: [], down: [], given: ['...', '...'] }

describe('readPastedGrid', () => {
  it('takes the last grid in a reply with text around it', () => {
    expect(readPastedGrid('ניסיון:\n```\nאאא\nאאא\n```\nהפתרון:\n```\nשל#\nלבנ\n```\nבהצלחה', clues)).toEqual(['של#', 'לבנ'])
  })
  it('accepts spaces, lists, tables, squares and final letters', () => {
    expect(readPastedGrid('ש ל ⬛\nל ב ן', clues)).toEqual(['של#', 'לבנ'])
    expect(readPastedGrid('["של#",\n"לבנ"]', clues)).toEqual(['של#', 'לבנ'])
    expect(readPastedGrid('| ש | ל | ■ |\n| ל | ב | נ |', clues)).toEqual(['של#', 'לבנ'])
  })
  it('turns an answer written the wrong way round', () => {
    expect(readPastedGrid('#לש\nנבל', clues)).toEqual(['של#', 'לבנ'])
  })
  it('keeps the black squares of a hidden crossword, and unsolved squares open', () => {
    expect(readPastedGrid('ש#ל\n?בנ', hidden)).toEqual(['ש#ל', '?בנ'])
  })
  it('refuses a reply without a whole grid', () => {
    expect(readPastedGrid('של#', clues)).toBeNull()
    expect(readPastedGrid('לא הצלחתי לפתור', clues)).toBeNull()
  })
  it('asks for the size of the grid', () => {
    expect(buildChatPrompt(clues)).toContain('exactly 2 lines of exactly 3 characters')
  })
})
