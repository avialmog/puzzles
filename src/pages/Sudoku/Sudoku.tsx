import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { generatePuzzle } from '../../domain/sudoku/generator'
import { diagonalsOf, findConflicts } from '../../domain/sudoku/rules'
import type { Difficulty, Grid, Puzzle } from '../../domain/sudoku/types'
import { cloneGrid, hashClues } from '../../domain/sudoku/types'
import { getSummary, recordResult } from '../../shared/progress/progressStore'
import BackLink from '../../shared/nav/BackLink'
import styles from './Sudoku.module.css'

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard']
const MAX_REGENERATE_ATTEMPTS = 3

interface LocationState {
  scannedPuzzle?: Puzzle
}

function isComplete(grid: Grid): boolean {
  return grid.every((row) => row.every((v) => v !== 0))
}

function generateUnique(difficulty: Difficulty, diagonal: boolean, lastHash: string | null): Puzzle {
  let puzzle = generatePuzzle(difficulty, Math.random, diagonal)
  let attempts = 1
  while (lastHash && hashClues(puzzle.clues) === lastHash && attempts < MAX_REGENERATE_ATTEMPTS) {
    puzzle = generatePuzzle(difficulty, Math.random, diagonal)
    attempts++
  }
  return puzzle
}

function Sudoku() {
  const { t } = useTranslation()
  const location = useLocation()
  const scannedPuzzle = (location.state as LocationState | undefined)?.scannedPuzzle

  const [difficulty, setDifficulty] = useState<Difficulty | 'scanned'>(scannedPuzzle ? 'scanned' : 'easy')
  const [lastHash, setLastHash] = useState<string | null>(null)
  const [puzzle, setPuzzle] = useState<Puzzle>(() => scannedPuzzle ?? generateUnique('easy', false, null))
  // Taken from the puzzle on screen, so the rule being enforced is always the one shown.
  const diagonal = puzzle.diagonal ?? false
  const [grid, setGrid] = useState<Grid>(() => cloneGrid(puzzle.clues))
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null)
  const [startedAt, setStartedAt] = useState(() => performance.now())
  const [won, setWon] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [summary, setSummary] = useState(() => getSummary('sudoku'))

  const conflicts = useMemo(() => findConflicts(grid, diagonal), [grid, diagonal])
  const locked = won || revealed

  function startNewPuzzle(nextDifficulty: Difficulty, nextDiagonal = diagonal) {
    const next = generateUnique(nextDifficulty, nextDiagonal, lastHash)
    setLastHash(hashClues(next.clues))
    setPuzzle(next)
    setGrid(cloneGrid(next.clues))
    setSelected(null)
    setStartedAt(performance.now())
    setWon(false)
    setRevealed(false)
  }

  function handleDifficultyChange(next: Difficulty) {
    setDifficulty(next)
    startNewPuzzle(next)
  }

  function handleDiagonalToggle() {
    const next = difficulty === 'scanned' ? 'easy' : difficulty
    setDifficulty(next)
    startNewPuzzle(next, !diagonal)
  }

  function handleCellClick(r: number, c: number) {
    if (puzzle.clues[r][c] !== 0 || locked) return
    setSelected({ r, c })
  }

  function placeDigit(d: number) {
    if (!selected || locked) return
    const { r, c } = selected
    if (puzzle.clues[r][c] !== 0) return

    const next = cloneGrid(grid)
    next[r][c] = d
    setGrid(next)

    if (isComplete(next) && findConflicts(next, diagonal).size === 0) {
      const elapsedMs = Math.round(performance.now() - startedAt)
      recordResult('sudoku', { completed: true, elapsedMs, details: difficulty })
      setSummary(getSummary('sudoku'))
      setWon(true)
    }
  }

  function handleSolve() {
    setGrid(cloneGrid(puzzle.solution))
    setSelected(null)
    setRevealed(true)
  }

  return (
    <div className={styles.page}>
      <BackLink to="/" label={t('common.home')} />
      <h1>{t('sudoku.title')}</h1>

      <div className={styles.toolbar}>
        {DIFFICULTIES.map((d) => (
          <button
            key={d}
            type="button"
            className={`${styles.diffButton} ${d === difficulty ? styles.active : ''}`}
            onClick={() => handleDifficultyChange(d)}
          >
            {t(`sudoku.difficulty.${d}`)}
          </button>
        ))}
        <button
          type="button"
          className={`${styles.diffButton} ${diagonal ? styles.active : ''}`}
          aria-pressed={diagonal}
          onClick={handleDiagonalToggle}
        >
          {t('sudoku.diagonal')}
        </button>
      </div>

      {diagonal && <p className={styles.rule}>{t('sudoku.diagonalRule')}</p>}

      <div className={`${styles.status} ${won ? styles.won : ''}`}>
        {won ? t('sudoku.status.solved') : revealed ? t('sudoku.status.revealed') : t('sudoku.status.clues', { count: puzzle.clueCount })}
      </div>

      <div className={styles.grid}>
        {grid.map((row, r) =>
          row.map((value, c) => {
            const isGiven = puzzle.clues[r][c] !== 0
            const isSelected = selected?.r === r && selected?.c === c
            const hasConflict = conflicts.has(`${r}-${c}`)
            const classNames = [
              styles.cell,
              diagonal && diagonalsOf(r, c).length > 0 ? styles.diagonal : '',
              isGiven ? styles.given : '',
              isSelected ? styles.selected : '',
              hasConflict ? styles.conflict : '',
              c % 3 === 2 && c !== 8 ? styles.boxRight : '',
              r % 3 === 2 && r !== 8 ? styles.boxBottom : '',
            ]
              .filter(Boolean)
              .join(' ')

            return (
              <button
                key={`${r}-${c}`}
                type="button"
                className={classNames}
                onClick={() => handleCellClick(r, c)}
              >
                {value !== 0 ? value : ''}
              </button>
            )
          }),
        )}
      </div>

      <div className={styles.numpad}>
        {Array.from({ length: 9 }, (_, i) => i + 1).map((d) => (
          <button key={d} type="button" className={styles.numButton} onClick={() => placeDigit(d)}>
            {d}
          </button>
        ))}
        <button type="button" className={styles.numButton} onClick={() => placeDigit(0)}>
          ⌫
        </button>
      </div>

      <div className={styles.toolbar}>
        <button type="button" className={styles.diffButton} onClick={() => startNewPuzzle(difficulty === 'scanned' ? 'easy' : difficulty)}>
          {t('common.newPuzzle')}
        </button>
        <button type="button" className={styles.diffButton} onClick={handleSolve} disabled={locked}>
          {t('common.solve')}
        </button>
        <Link to="/sudoku/scan" className={`${styles.diffButton} ${styles.plainLabel}`}>
          {t('common.scanAPuzzle')}
        </Link>
      </div>

      <p className={styles.stats}>{t('common.solvedStreak', { solved: summary.completedCount, streak: summary.currentStreak })}</p>
    </div>
  )
}

export default Sudoku
