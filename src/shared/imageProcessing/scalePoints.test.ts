import { describe, expect, it } from 'vitest'
import { scalePoints, warpToSquare, type PixelBuffer, type Point } from './imageProcessing'

type Quad = [Point, Point, Point, Point]

describe('scalePoints', () => {
  it('maps preview coordinates into the full-size image', () => {
    const tapped: Quad = [
      { x: 0, y: 0 },
      { x: 420, y: 0 },
      { x: 420, y: 560 },
      { x: 0, y: 560 },
    ]
    // A 3000px-wide photo shown in a 420px preview.
    const scaled = scalePoints(tapped, 3000 / 420)

    expect(scaled[1].x).toBeCloseTo(3000)
    expect(scaled[2].y).toBeCloseTo(4000)
    expect(scaled[0]).toEqual({ x: 0, y: 0 })
  })

  it('is the identity at factor 1', () => {
    const points: Quad = [
      { x: 3, y: 7 },
      { x: 11, y: 13 },
      { x: 17, y: 19 },
      { x: 23, y: 29 },
    ]
    expect(scalePoints(points, 1)).toEqual(points)
  })

  it('does not mutate its input', () => {
    const points: Quad = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ]
    scalePoints(points, 10)
    expect(points[0]).toEqual({ x: 1, y: 2 })
  })

  it('keeps the same four corners, so a warp of the big image matches a warp of the small one', () => {
    // Two buffers of the same scene: one 8px wide, one 32px. Each has a single bright
    // quadrant, so a warp of the whole frame must land that quadrant in the same place
    // regardless of which resolution it was read from.
    const make = (size: number): PixelBuffer => {
      const data = new Uint8ClampedArray(size * size * 4)
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const bright = x >= size / 2 && y < size / 2
          const i = (y * size + x) * 4
          data[i] = data[i + 1] = data[i + 2] = bright ? 255 : 0
          data[i + 3] = 255
        }
      }
      return { width: size, height: size, data }
    }

    const frame = (size: number): Quad => [
      { x: 0, y: 0 },
      { x: size - 1, y: 0 },
      { x: size - 1, y: size - 1 },
      { x: 0, y: size - 1 },
    ]

    const small = warpToSquare(make(8), frame(8), 16)
    const big = warpToSquare(make(32), scalePoints(frame(8), 32 / 8), 16)

    const topRight = (b: PixelBuffer) => b.data[(2 * b.width + 13) * 4]
    const topLeft = (b: PixelBuffer) => b.data[(2 * b.width + 2) * 4]

    expect(topRight(small)).toBeGreaterThan(200)
    expect(topRight(big)).toBeGreaterThan(200)
    expect(topLeft(small)).toBeLessThan(55)
    expect(topLeft(big)).toBeLessThan(55)
  })
})
