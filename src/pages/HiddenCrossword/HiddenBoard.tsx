import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { blackCount, boardSlots, countBlack, isBlack, lineLabel, type Board } from '../../domain/crossword/hiddenBlack'
import { normalizeLetter } from '../../domain/crossword/letters'
import type { Direction, HiddenKind, PuzzleLanguage } from '../../domain/crossword/types'
import scanStyles from '../../shared/scan/ScanUpload.module.css'
import styles from './HiddenCrossword.module.css'

interface Props {
  board: Board
  kind: HiddenKind
  language: PuzzleLanguage
  across: Map<string, string>
  down: Map<string, string>
  onChange: (board: Board) => void
}

/** Typed in place of a letter, these make a square black. */
const BLACK_KEYS = new Set(['#', '.', ' ', '*'])

export default function HiddenBoard({ board, kind, language, across, down, onChange }: Props) {
  const { t } = useTranslation()
  const [tool, setTool] = useState<'letters' | 'black'>('letters')
  const [direction, setDirection] = useState<Direction>('across')
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null)
  const inputs = useRef(new Map<string, HTMLInputElement>())

  const rows = board.length
  const cols = board[0].length
  const rightToLeft = language === 'he'
  const slots = useMemo(() => boardSlots(board), [board])
  const numbers = useMemo(() => new Map(slots.map((s) => [`${s.row}-${s.col}`, s.number])), [slots])

  function focus(r: number, c: number) {
    if (r < 0 || c < 0 || r >= rows || c >= cols) return
    inputs.current.get(`${r}-${c}`)?.focus()
  }

  function write(r: number, c: number, value: string) {
    onChange(board.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? value : cell)) : row)))
  }

  const step = (r: number, c: number, by: 1 | -1) => (direction === 'across' ? focus(r, c + by) : focus(r + by, c))

  function handleTyped(r: number, c: number, text: string) {
    // The box may still hold the old letter beside the new one, on either side of it.
    const typed = [...text].find((ch) => ch !== board[r][c]) ?? text[0]
    if (!typed) return write(r, c, '')
    const value = BLACK_KEYS.has(typed) ? '#' : normalizeLetter(typed, language)
    if (value === null) return
    write(r, c, value)
    step(r, c, 1)
  }

  function handleKey(e: React.KeyboardEvent, r: number, c: number) {
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, rightToLeft ? 1 : -1],
      ArrowRight: [0, rightToLeft ? -1 : 1],
    }
    if (moves[e.key]) {
      e.preventDefault()
      setDirection(moves[e.key][0] === 0 ? 'across' : 'down')
      focus(r + moves[e.key][0], c + moves[e.key][1])
    } else if (e.key === 'Backspace') {
      e.preventDefault()
      if (board[r][c]) write(r, c, '')
      else step(r, c, -1)
    }
  }

  function handleTap(r: number, c: number) {
    if (tool === 'black') write(r, c, isBlack(board[r][c]) ? '' : '#')
    // A second tap on the same square turns the way it is filled in.
    else if (selected?.r === r && selected.c === c) setDirection((d) => (d === 'across' ? 'down' : 'across'))
    setSelected({ r, c })
  }

  /** The clues that bear on the selected square. */
  const clues = (['across', 'down'] as const).map((dir) => {
    if (!selected) return null
    const list = dir === 'across' ? across : down
    if (kind === 'lines') {
      const label = lineLabel(dir, dir === 'across' ? selected.r : selected.c, language)
      return { dir, label, text: list.get(label) }
    }
    const slot = slots.find(
      (s) =>
        s.direction === dir &&
        (dir === 'across'
          ? s.row === selected.r && selected.c >= s.col && selected.c < s.col + s.length
          : s.col === selected.c && selected.r >= s.row && selected.r < s.row + s.length),
    )
    return slot ? { dir, label: String(slot.number), text: list.get(String(slot.number)) } : null
  })

  function tally(dir: Direction, index: number) {
    const wanted = blackCount((dir === 'across' ? across : down).get(lineLabel(dir, index, language)) ?? '')
    if (wanted === null) return null
    const have = countBlack(dir === 'across' ? board[index] : board.map((row) => row[index]))
    const state = have === wanted ? styles.ok : have > wanted ? styles.over : ''
    return <span className={`${styles.tally} ${state}`}>{`${have}/${wanted}`}</span>
  }

  const lines = kind === 'lines'
  const columns = lines ? `22px repeat(${cols}, minmax(24px, 34px)) 28px` : `repeat(${cols}, minmax(24px, 34px))`

  return (
    <>
      <div className={scanStyles.toolbar} role="group">
        {(['letters', 'black'] as const).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tool === name}
            className={`${scanStyles.button} ${tool === name ? scanStyles.primary : ''}`}
            onClick={() => setTool(name)}
          >
            {t(`hiddenCrossword.${name}`)}
          </button>
        ))}
      </div>

      <div className={styles.clueBox} dir={rightToLeft ? 'rtl' : 'ltr'} aria-live="polite">
        {selected ? (
          clues.map(
            (clue) =>
              clue && (
                <p key={clue.dir} className={direction === clue.dir ? styles.current : ''}>
                  <b>{`${t(`common.${clue.dir}`)} ${clue.label}: `}</b>
                  {clue.text ?? '—'}
                </p>
              ),
          )
        ) : (
          <p>{t('hiddenCrossword.pick')}</p>
        )}
      </div>

      <div className={styles.scroll}>
        <div className={styles.board} style={{ gridTemplateColumns: columns, direction: rightToLeft ? 'rtl' : 'ltr' }}>
          {lines && <span />}
          {lines && board[0].map((_, c) => <span key={c} className={styles.label}>{lineLabel('down', c, language)}</span>)}
          {lines && <span />}
          {board.map((row, r) => [
            lines && <span key={`l${r}`} className={styles.label}>{lineLabel('across', r, language)}</span>,
            ...row.map((cell, c) => {
              const number = numbers.get(`${r}-${c}`)
              const active = selected !== null && (direction === 'across' ? selected.r === r : selected.c === c)
              return (
                <div key={`${r}-${c}`} className={`${styles.cell} ${isBlack(cell) ? styles.black : ''} ${active ? styles.active : ''}`}>
                  {!lines && !isBlack(cell) && number && <span className={styles.number}>{number}</span>}
                  <input
                    ref={(el) => {
                      if (el) inputs.current.set(`${r}-${c}`, el)
                      else inputs.current.delete(`${r}-${c}`)
                    }}
                    value={isBlack(cell) ? '' : cell}
                    // Read-only keeps the phone's keyboard down while marking black squares.
                    readOnly={tool === 'black'}
                    autoComplete="off"
                    autoCapitalize="characters"
                    aria-label={`${lineLabel('across', r, language)} ${c + 1}`}
                    onChange={(e) => handleTyped(r, c, e.target.value)}
                    onKeyDown={(e) => handleKey(e, r, c)}
                    onFocus={() => tool === 'letters' && setSelected((now) => (now?.r === r && now.c === c ? now : { r, c }))}
                    onPointerDown={() => handleTap(r, c)}
                  />
                </div>
              )
            }),
            lines && <span key={`t${r}`}>{tally('across', r)}</span>,
          ])}
          {lines && <span />}
          {lines && board[0].map((_, c) => <span key={c}>{tally('down', c)}</span>)}
        </div>
      </div>
    </>
  )
}
