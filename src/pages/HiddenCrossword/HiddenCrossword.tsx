import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  blackCount,
  boardSlots,
  countBlack,
  emptyBoard,
  hiddenClues,
  lineLabel,
  matchLineClues,
  numberClues,
  numberingFits,
  parseClueList,
  type Board,
} from '../../domain/crossword/hiddenBlack'
import type { Direction, HiddenKind, PuzzleLanguage } from '../../domain/crossword/types'
import { hasSolver, solveCrossword } from '../../shared/api/api'
import { puzzleLanguageFrom } from '../../shared/i18n/puzzleLanguage'
import { detectGridDimsFromImage, warpGridFromImage } from '../../shared/imageProcessing/canvasHelpers'
import { orderCorners, type Point } from '../../shared/imageProcessing/imageProcessing'
import BackLink from '../../shared/nav/BackLink'
import CornerPicker from '../../shared/scan/CornerPicker'
import { readClueLines, type GridOnPhoto } from '../../shared/scan/readClues'
import { GIVEN_CELL_PX, readGivenSquares } from '../../shared/scan/readGiven'
import { rotatePhoto } from '../../shared/scan/rotatePhoto'
import { SavedPhotoList, SavePhotoButton } from '../../shared/scan/SavedPhotoControls'
import { fromFractions, type LoadedPhoto, type SavedPhoto } from '../../shared/scan/savedPhotos'
import scanStyles from '../../shared/scan/ScanUpload.module.css'
import { MAX_GRID, SizeInput } from '../../shared/scan/SizeInput'
import HiddenBoard from './HiddenBoard'
import styles from './HiddenCrossword.module.css'
import { loadPuzzle, storePuzzle } from './storage'

const MAX_DISPLAY_WIDTH = 420
const MIN_DETECTED_SIZE = 5
const DEFAULT_SIZE = 10

type Status = 'upload' | 'corners' | 'reading' | 'clues' | 'board' | 'solving'

interface Shown {
  image: HTMLImageElement
  size: { width: number; height: number }
}

function HiddenCrossword() {
  const { t, i18n } = useTranslation()
  const [kind, setKind] = useState<HiddenKind>('lines')
  const [language, setLanguage] = useState<PuzzleLanguage>(puzzleLanguageFrom(i18n.language))
  const [status, setStatus] = useState<Status>('upload')
  const [cols, setCols] = useState(DEFAULT_SIZE)
  const [rows, setRows] = useState(DEFAULT_SIZE)
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const [corners, setCorners] = useState<Point[]>([])
  const [acrossText, setAcrossText] = useState('')
  const [downText, setDownText] = useState('')
  const [given, setGiven] = useState<Board>(() => emptyBoard(DEFAULT_SIZE, DEFAULT_SIZE))
  const [board, setBoard] = useState<Board>(given)
  const [error, setError] = useState<string | null>(null)

  const across = useMemo(() => parseClueList(acrossText), [acrossText])
  const down = useMemo(() => parseClueList(downText), [downText])
  const earlier = useMemo(() => (status === 'upload' ? loadPuzzle() : null), [status])

  useEffect(() => {
    if (status === 'board') storePuzzle({ kind, language, acrossText, downText, board, given })
  }, [status, kind, language, acrossText, downText, board, given])

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err))

  function loadPhoto(next: LoadedPhoto, savedCorners: Point[] = []) {
    const url = URL.createObjectURL(next.blob)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, MAX_DISPLAY_WIDTH / image.naturalWidth)
      const size = { width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) }
      setPhoto(next)
      setShown({ image, size })
      setCorners(fromFractions(savedCorners, size))
      setLanguage(puzzleLanguageFrom(i18n.language))
      setError(null)
      setStatus('corners')
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      setError(t('common.photoUnreadable'))
    }
    image.src = url
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // Lets the same file be chosen again; otherwise the browser reports no change.
    e.target.value = ''
    if (file) loadPhoto({ blob: file })
  }

  function handleOpenSaved(saved: SavedPhoto) {
    if (saved.gridSize) {
      setCols(saved.gridSize)
      setRows(saved.gridRows ?? saved.gridSize)
    }
    loadPhoto({ blob: saved.blob, id: saved.id }, saved.corners)
  }

  function handleTap(point: Point) {
    if (!shown || corners.length >= 4) return
    const next = [...corners, point]
    setCorners(next)
    if (next.length < 4) return
    const quad = orderCorners(next as [Point, Point, Point, Point])
    const found = detectGridDimsFromImage(shown.image, quad, shown.size.width, MIN_DETECTED_SIZE, MAX_GRID)
    if (found) {
      setCols(found.cols)
      setRows(found.rows)
    }
  }

  /** The clue list as text to edit, with an empty line for every clue that was not read. */
  function listOf(direction: Direction, clues: Map<number, string>): string {
    if (kind === 'numbers') return [...clues].map(([number, clue]) => `${number}. ${clue}`).join('\n')
    const count = direction === 'across' ? rows : cols
    return Array.from({ length: count }, (_, i) => `${lineLabel(direction, i, language)}. ${clues.get(i + 1) ?? ''}`).join('\n')
  }

  function begin(squares: Board, acrossClues = new Map<number, string>(), downClues = new Map<number, string>()) {
    setGiven(squares)
    setBoard(squares)
    setAcrossText(listOf('across', acrossClues))
    setDownText(listOf('down', downClues))
    setStatus('clues')
  }

  async function handleRead(gridInPhoto: boolean) {
    if (!shown) return
    setStatus('reading')
    setError(null)
    // Lets the spinner appear: straightening the grid keeps the page busy for a second.
    await new Promise((resolve) => setTimeout(resolve, 50))
    try {
      const dims = { cols, rows }
      let squares = emptyBoard(rows, cols)
      let onPhoto: GridOnPhoto | undefined
      if (gridInPhoto) {
        const quad = orderCorners(corners as [Point, Point, Point, Point])
        const found = warpGridFromImage(shown.image, quad, shown.size.width, dims, GIVEN_CELL_PX, false, true)
        onPhoto = { corners: found.corners, displayWidth: shown.size.width, dims }
        // An Italian grid is printed empty, so any mark in it is a stain or shows through.
        if (kind === 'numbers') squares = await readGivenSquares(found.grid, dims, language)
      }
      const lines = await readClueLines(shown.image, language, onPhoto, kind === 'lines')
      const clues = kind === 'lines' ? matchLineClues(lines, rows, cols, language) : numberClues(lines, language)
      begin(squares, clues.across, clues.down)
    } catch (err) {
      fail(err)
      setStatus('corners')
    }
  }

  function handleResume() {
    if (!earlier) return
    setKind(earlier.kind)
    setLanguage(earlier.language)
    setAcrossText(earlier.acrossText)
    setDownText(earlier.downText)
    setGiven(earlier.given)
    setBoard(earlier.board)
    setRows(earlier.board.length)
    setCols(earlier.board[0].length)
    setStatus('board')
  }

  async function handleSolve() {
    setStatus('solving')
    setError(null)
    try {
      const grid = await solveCrossword({
        mode: 'hidden',
        kind,
        language,
        rows,
        cols,
        across: hiddenClues(across, kind),
        down: hiddenClues(down, kind),
        given: given.map((row) => row.map((cell) => cell || '.').join('')),
      })
      setBoard(grid.map((row) => [...row].map((cell) => (cell === '?' ? '' : cell))))
    } catch (err) {
      fail(err)
    }
    setStatus('board')
  }

  /** What is still missing or cannot be right in the clue lists. */
  const doubts = useMemo(() => {
    if (kind !== 'lines') return []
    const all = (['across', 'down'] as const).flatMap((direction) => {
      const clues = direction === 'across' ? across : down
      return Array.from({ length: direction === 'across' ? rows : cols }, (_, i) => {
        const label = lineLabel(direction, i, language)
        const clue = clues.get(label)
        return { direction, name: `${label} ${t(`common.${direction}`)}`, clue, count: clue ? blackCount(clue) : null }
      })
    })
    const found: string[] = []
    const missing = all.filter((line) => !line.clue)
    const noCount = all.filter((line) => line.clue && line.count === null)
    if (missing.length) found.push(t('hiddenCrossword.missing', { list: missing.map((l) => l.name).join(', ') }))
    if (noCount.length) found.push(t('hiddenCrossword.noCount', { list: noCount.map((l) => l.name).join(', ') }))
    if (!missing.length && !noCount.length) {
      const total = (direction: Direction) => all.filter((l) => l.direction === direction).reduce((sum, l) => sum + (l.count ?? 0), 0)
      const [byRow, byCol] = [total('across'), total('down')]
      if (byRow !== byCol) found.push(t('hiddenCrossword.totals', { across: byRow, down: byCol }))
    }
    return found
  }, [kind, across, down, rows, cols, language, t])

  const progress = useMemo(() => {
    if (kind === 'numbers') {
      if (numberingFits(board, across.keys(), down.keys())) return { done: true, text: t('hiddenCrossword.numbersDone') }
      const have = new Set(boardSlots(board).map((s) => s.number)).size
      const want = new Set([...across.keys(), ...down.keys()]).size
      return { done: false, text: t('hiddenCrossword.numbersLeft', { have, want }) }
    }
    const fits = (cells: string[], clue: string | undefined) => blackCount(clue ?? '') === countBlack(cells)
    const done =
      board.every((row, r) => fits(row, across.get(lineLabel('across', r, language)))) &&
      board[0].every((_, c) => fits(board.map((row) => row[c]), down.get(lineLabel('down', c, language))))
    return { done, text: t(done ? 'hiddenCrossword.countsDone' : 'hiddenCrossword.countsLeft') }
  }, [kind, board, across, down, language, t])

  const sizes = (
    <div className={styles.sizeRow}>
      <SizeInput id="hcCols" label={t('scanCrossword.columns')} value={cols} onChange={setCols} />
      <SizeInput id="hcRows" label={t('scanCrossword.rows')} value={rows} onChange={setRows} />
    </div>
  )
  const canSolve = hasSolver && across.size > 0 && down.size > 0

  return (
    <div className={scanStyles.page}>
      <BackLink to="/" label={t('common.home')} />
      <h1>{t('hiddenCrossword.title')}</h1>

      {(status === 'upload' || status === 'corners') && (
        <fieldset className={styles.kinds}>
          <legend>{t('hiddenCrossword.kindHint')}</legend>
          {(['lines', 'numbers'] as const).map((value) => (
            <label key={value} className={styles.kind}>
              <input type="radio" name="kind" checked={kind === value} onChange={() => setKind(value)} />
              <span>{t(value === 'lines' ? 'hiddenCrossword.kindLines' : 'hiddenCrossword.kindNumbers')}</span>
              <small>{t(value === 'lines' ? 'hiddenCrossword.kindLinesDesc' : 'hiddenCrossword.kindNumbersDesc')}</small>
            </label>
          ))}
        </fieldset>
      )}

      {error && <p className={scanStyles.errorBox}>{error}</p>}

      {status === 'upload' && (
        <>
          <p className={scanStyles.hint}>{t('hiddenCrossword.uploadHint')}</p>
          <label className={scanStyles.fileLabel}>
            {t('common.choosePhoto')}
            <input type="file" accept="image/*" className={scanStyles.fileInput} onChange={handleFile} />
          </label>
          {sizes}
          <div className={scanStyles.toolbar}>
            <button
              type="button"
              className={scanStyles.button}
              onClick={() => {
                setLanguage(puzzleLanguageFrom(i18n.language))
                begin(emptyBoard(rows, cols))
              }}
            >
              {t('hiddenCrossword.noPhoto')}
            </button>
            {earlier && (
              <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={handleResume}>
                {t('hiddenCrossword.resume')}
              </button>
            )}
          </div>
        </>
      )}

      {status === 'corners' && shown && (
        <>
          <p className={scanStyles.hint}>{t('common.cornersHint', { count: corners.length })}</p>
          <CornerPicker image={shown.image} size={shown.size} corners={corners} onTap={handleTap} />
          {sizes}
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={() => setCorners(corners.slice(0, -1))} disabled={corners.length === 0}>
              {t('common.undoPoint')}
            </button>
            <button type="button" className={scanStyles.button} onClick={() => rotatePhoto(shown.image).then((blob) => loadPhoto({ blob }), fail)}>
              {t('common.rotatePhoto')}
            </button>
            <label className={scanStyles.button}>
              {t('common.newPhoto')}
              <input type="file" accept="image/*" className={scanStyles.fileInput} onChange={handleFile} />
            </label>
            <button type="button" className={scanStyles.button} onClick={() => void handleRead(false)}>
              {t('hiddenCrossword.gridMissing')}
            </button>
            <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={() => void handleRead(true)} disabled={corners.length !== 4}>
              {t('common.scan')}
            </button>
          </div>
        </>
      )}

      {(status === 'reading' || status === 'solving') && (
        <>
          <p className={scanStyles.hint}>{t(status === 'reading' ? 'hiddenCrossword.reading' : 'common.solvingWithAi')}</p>
          <div className={styles.spinner} />
        </>
      )}

      {status === 'clues' && (
        <>
          <p className={scanStyles.hint}>
            {t('hiddenCrossword.cluesHint')} {kind === 'lines' && t('hiddenCrossword.cluesLinesHint')}
          </p>
          <div className={styles.clues}>
            <label>
              <h3>{t('common.across')}</h3>
              <textarea dir={language === 'he' ? 'rtl' : 'ltr'} value={acrossText} onChange={(e) => setAcrossText(e.target.value)} />
            </label>
            <label>
              <h3>{t('common.down')}</h3>
              <textarea dir={language === 'he' ? 'rtl' : 'ltr'} value={downText} onChange={(e) => setDownText(e.target.value)} />
            </label>
          </div>
          {doubts.map((doubt) => (
            <p key={doubt} className={styles.warning}>{doubt}</p>
          ))}
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={() => setStatus('upload')}>
              {t('common.startOver')}
            </button>
            <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={() => setStatus('board')}>
              {t('hiddenCrossword.toBoard')}
            </button>
          </div>
        </>
      )}

      {status === 'board' && (
        <>
          <HiddenBoard board={board} kind={kind} language={language} across={across} down={down} onChange={setBoard} />
          <p className={progress.done ? styles.good : scanStyles.hint}>{progress.text}</p>
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={() => setStatus('clues')}>
              {t('hiddenCrossword.editClues')}
            </button>
            <button type="button" className={scanStyles.button} onClick={() => window.confirm(t('hiddenCrossword.confirmClear')) && setBoard(given)}>
              {t('hiddenCrossword.clearLetters')}
            </button>
            <button type="button" className={scanStyles.button} onClick={() => setStatus('upload')}>
              {t('common.scanAnother')}
            </button>
            <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={() => void handleSolve()} disabled={!canSolve}>
              {t('common.solve')}
            </button>
          </div>
          {!hasSolver && <p className={scanStyles.hint}>{t('hiddenCrossword.noSolver')}</p>}
          <div className={styles.clueList} dir={language === 'he' ? 'rtl' : 'ltr'}>
            <h3>{t('common.across')}</h3>
            <p>{acrossText}</p>
            <h3>{t('common.down')}</h3>
            <p>{downText}</p>
          </div>
        </>
      )}

      {photo && status === 'corners' && (
        <SavePhotoButton
          mode="hiddenCrossword"
          photo={photo}
          corners={corners}
          displaySize={shown?.size ?? null}
          gridSize={cols}
          gridRows={rows}
          onSaved={(id) => setPhoto({ ...photo, id })}
        />
      )}
      {(status === 'upload' || status === 'corners') && <SavedPhotoList mode="hiddenCrossword" current={photo} onOpen={handleOpenSaved} />}
    </div>
  )
}

export default HiddenCrossword
