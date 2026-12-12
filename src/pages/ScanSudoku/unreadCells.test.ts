import { describe, expect, it } from 'vitest'
import { cellKey, nextUnread } from './unreadCells'

const SIZE = 9
const set = (...cells: [number, number][]) => new Set(cells.map(([r, c]) => cellKey(r, c)))

describe('nextUnread', () => {
  it('returns null when nothing is unresolved', () => {
    expect(nextUnread(new Set(), null, SIZE)).toBeNull()
    expect(nextUnread(new Set(), { r: 4, c: 4 }, SIZE)).toBeNull()
  })

  it('starts at the first unresolved cell in reading order', () => {
    expect(nextUnread(set([5, 2], [0, 8], [3, 0]), null, SIZE)).toEqual({ r: 0, c: 8 })
  })

  it('moves to the next cell after the current one', () => {
    expect(nextUnread(set([1, 1], [1, 5], [7, 0]), { r: 1, c: 1 }, SIZE)).toEqual({ r: 1, c: 5 })
  })

  it('crosses into the next row', () => {
    expect(nextUnread(set([2, 0]), { r: 1, c: 8 }, SIZE)).toEqual({ r: 2, c: 0 })
  })

  it('wraps from the last cell back to the first unresolved one', () => {
    expect(nextUnread(set([0, 3]), { r: 8, c: 8 }, SIZE)).toEqual({ r: 0, c: 3 })
  })

  it('wraps to an earlier cell when the current one is the last unresolved in order', () => {
    expect(nextUnread(set([1, 0], [6, 4]), { r: 6, c: 4 }, SIZE)).toEqual({ r: 1, c: 0 })
  })

  it('returns the given cell when it is the only one left, since it still needs an answer', () => {
    expect(nextUnread(set([4, 4]), { r: 4, c: 4 }, SIZE)).toEqual({ r: 4, c: 4 })
  })

  it('returns the only other unresolved cell rather than the current one', () => {
    expect(nextUnread(set([4, 4], [8, 1]), { r: 4, c: 4 }, SIZE)).toEqual({ r: 8, c: 1 })
  })

  it('walks every unresolved cell exactly once when each is resolved in turn', () => {
    const remaining = set([0, 0], [3, 7], [4, 1], [8, 8])
    const visited: string[] = []
    let at = nextUnread(remaining, null, SIZE)

    while (at) {
      const key = cellKey(at.r, at.c)
      expect(visited).not.toContain(key)
      visited.push(key)
      remaining.delete(key)
      at = nextUnread(remaining, at, SIZE)
    }

    expect(visited).toEqual(['0-0', '3-7', '4-1', '8-8'])
  })

  it('works on a grid of another size', () => {
    expect(nextUnread(set([0, 0]), { r: 3, c: 3 }, 4)).toEqual({ r: 0, c: 0 })
  })
})
