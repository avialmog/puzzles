import { countSolutions, logicOnlySolve, solveOne } from './solver'
import type { Difficulty, Grid, Puzzle } from './types'
import { cloneGrid, emptyGrid } from './types'

const DIG_TIME_BUDGET_MS = 200

const TARGET_CLUES: Record<Difficulty, number> = {
  easy: 38,
  medium: 32,
  hard: 26,
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

export function generateFullGrid(rng: () => number = Math.random, diagonal = false): Grid {
  const solved = solveOne(emptyGrid(), rng, diagonal)
  if (!solved) throw new Error('Failed to generate a full Sudoku grid')
  return solved
}

function digHoles(fullGrid: Grid, targetClues: number, rng: () => number, diagonal: boolean): Grid {
  const grid = cloneGrid(fullGrid)
  const positions = shuffle(
    Array.from({ length: 81 }, (_, i) => [Math.floor(i / 9), i % 9] as const),
    rng,
  )

  let clueCount = 81
  const start = performance.now()

  for (const [r, c] of positions) {
    if (clueCount <= targetClues) break
    if (performance.now() - start > DIG_TIME_BUDGET_MS) break

    const removed = grid[r][c]
    grid[r][c] = 0
    if (countSolutions(grid, 2, diagonal) === 1) {
      clueCount--
    } else {
      grid[r][c] = removed
    }
  }

  return grid
}

function countClues(grid: Grid): number {
  return grid.reduce((sum, row) => sum + row.filter((v) => v !== 0).length, 0)
}

export function gradeDifficulty(clues: Grid, diagonal = false): Difficulty {
  const { solved } = logicOnlySolve(clues, diagonal)
  if (!solved) return 'hard'
  const clueCount = countClues(clues)
  if (clueCount >= 34) return 'easy'
  return 'medium'
}

export function generatePuzzle(difficulty: Difficulty, rng: () => number = Math.random, diagonal = false): Puzzle {
  const solution = generateFullGrid(rng, diagonal)
  const clues = digHoles(solution, TARGET_CLUES[difficulty], rng, diagonal)
  return {
    clues,
    solution,
    difficulty: gradeDifficulty(clues, diagonal),
    clueCount: countClues(clues),
    diagonal,
  }
}
