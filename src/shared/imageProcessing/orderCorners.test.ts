import { describe, expect, it } from 'vitest'
import { orderCorners, type Point } from './imageProcessing'

const TL = { x: 10, y: 20 }
const TR = { x: 110, y: 18 }
const BR = { x: 115, y: 130 }
const BL = { x: 8, y: 125 }

const EXPECTED = [TL, TR, BR, BL]

/** Every rotation of a cycle, in both winding directions: the 8 ways to tap one quad. */
function allTapOrders(cycle: Point[]): Point[][] {
  const orders: Point[][] = []
  for (const ring of [cycle, [...cycle].reverse()]) {
    for (let start = 0; start < 4; start++) {
      orders.push([0, 1, 2, 3].map((i) => ring[(start + i) % 4]))
    }
  }
  return orders
}

describe('orderCorners', () => {
  it('leaves an already-ordered quad alone', () => {
    expect(orderCorners([TL, TR, BR, BL])).toEqual(EXPECTED)
  })

  it('un-mirrors a quad tapped from the top right, as a right-to-left reader would', () => {
    expect(orderCorners([TR, TL, BL, BR])).toEqual(EXPECTED)
  })

  it('recovers the same order from all 8 ways of tapping the quad', () => {
    for (const order of allTapOrders(EXPECTED)) {
      expect(orderCorners(order as [Point, Point, Point, Point])).toEqual(EXPECTED)
    }
  })

  it('handles a perspective-skewed quad, where the far edge is shorter', () => {
    const skewed: [Point, Point, Point, Point] = [
      { x: 40, y: 10 },
      { x: 90, y: 12 },
      { x: 130, y: 100 },
      { x: 5, y: 98 },
    ]
    for (const order of allTapOrders(skewed)) {
      expect(orderCorners(order as [Point, Point, Point, Point])).toEqual(skewed)
    }
  })

  it('does not mutate the array it is given', () => {
    const input: [Point, Point, Point, Point] = [TR, BR, BL, TL]
    const copy = [...input]
    orderCorners(input)
    expect(input).toEqual(copy)
  })
})
