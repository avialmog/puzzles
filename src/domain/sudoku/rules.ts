import type { Grid } from './types'

export function boxIndex(r: number, c: number): number {
  return Math.floor(r / 3) * 3 + Math.floor(c / 3)
}

/** Which of the two long diagonals a cell lies on. The centre cell is on both. */
export function diagonalsOf(r: number, c: number): number[] {
  const on: number[] = []
  if (r === c) on.push(0)
  if (r + c === 8) on.push(1)
  return on
}

/**
 * Cells, as `row-col`, that repeat a digit within a row, column or box — or, in a diagonal
 * Sudoku, along either long diagonal.
 */
export function findConflicts(grid: Grid, diagonal = false): Set<string> {
  const groups = new Map<string, string[]>()
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = grid[r][c]
      if (v === 0) continue
      const units = [`r${r}`, `c${c}`, `b${boxIndex(r, c)}`]
      if (diagonal) units.push(...diagonalsOf(r, c).map((d) => `d${d}`))
      for (const unit of units) {
        const key = `${unit}-${v}`
        const cells = groups.get(key)
        if (cells) cells.push(`${r}-${c}`)
        else groups.set(key, [`${r}-${c}`])
      }
    }
  }

  const conflicts = new Set<string>()
  for (const cells of groups.values()) {
    if (cells.length > 1) cells.forEach((cell) => conflicts.add(cell))
  }
  return conflicts
}
