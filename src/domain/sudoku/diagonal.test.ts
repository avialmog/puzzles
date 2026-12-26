import { describe, expect, it } from 'vitest'
import { generatePuzzle } from './generator'
import { findConflicts } from './rules'
import { countSolutions, solveOne } from './solver'
import { emptyGrid } from './types'

/** A diagonal Sudoku from a printed puzzle book. */
const PRINTED = [
  '108006004',
  '000005000',
  '206709001',
  '900050068',
  '007030400',
  '510070009',
  '800207903',
  '000800000',
  '700500602',
].map((row) => [...row].map(Number))

const digits = (cells: number[]) => [...cells].sort().join('')

describe('diagonal Sudoku', () => {
  it('has one solution with the diagonal rule and several without', () => {
    expect(countSolutions(PRINTED, 10)).toBe(4)
    expect(countSolutions(PRINTED, 10, true)).toBe(1)
  })

  it('is solved with 1-9 on both diagonals', () => {
    const solved = solveOne(PRINTED, undefined, true)!
    expect(digits(solved.map((row, i) => row[i]))).toBe('123456789')
    expect(digits(solved.map((row, i) => row[8 - i]))).toBe('123456789')
    expect(findConflicts(solved, true).size).toBe(0)
  })

  it('generates puzzles with one solution', () => {
    const puzzle = generatePuzzle('medium', Math.random, true)
    expect(puzzle.diagonal).toBe(true)
    expect(findConflicts(puzzle.solution, true).size).toBe(0)
    expect(countSolutions(puzzle.clues, 2, true)).toBe(1)
  })

  it('reports a repeated digit on a diagonal only when the rule applies', () => {
    const grid = emptyGrid()
    grid[0][0] = grid[8][8] = 5
    expect(findConflicts(grid).size).toBe(0)
    expect(findConflicts(grid, true)).toEqual(new Set(['0-0', '8-8']))
  })
})

describe('clashing clues', () => {
  it('have no solution, rather than being ignored', () => {
    const grid = emptyGrid()
    grid[0][0] = grid[0][8] = 5
    expect(countSolutions(grid, 2)).toBe(0)
    expect(solveOne(grid)).toBeNull()
  })
})
