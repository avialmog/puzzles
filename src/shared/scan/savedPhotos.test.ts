import { describe, expect, it } from 'vitest'
import { fromFractions, photoFileName, toFractions } from './savedPhotos'

describe('corner fractions', () => {
  it('land on the same spot when the preview is a different size', () => {
    const saved = toFractions([{ x: 42, y: 56 }], { width: 420, height: 560 })
    const [p] = fromFractions(saved, { width: 210, height: 280 })
    expect(p.x).toBeCloseTo(21)
    expect(p.y).toBeCloseTo(28)
  })
})

describe('photoFileName', () => {
  const savedAt = new Date(2026, 11, 6, 8, 5, 3).getTime()

  it('names the puzzle and the local time', () => {
    expect(photoFileName({ mode: 'sudoku', savedAt, blob: new Blob([], { type: 'image/jpeg' }) })).toBe(
      'sudoku-2026-12-06-080503.jpg',
    )
  })

  it('still names a photo of an unknown type', () => {
    expect(photoFileName({ mode: 'codeword', savedAt, blob: new Blob([]) })).toBe('codeword-2026-12-06-080503.img')
  })
})
