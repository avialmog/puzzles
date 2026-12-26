import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  binarize,
  cellBounds,
  countHoles,
  cropMargin,
  extractCell,
  inkRatio,
  isolateGlyph,
  orderCorners,
  type Point,
} from '../../shared/imageProcessing/imageProcessing'
import { pixelBufferToCanvas, upscaleCanvas, warpFromImage } from '../../shared/imageProcessing/canvasHelpers'
import { diagonalsOf } from '../../domain/sudoku/rules'
import { countSolutions, solveOne } from '../../domain/sudoku/solver'
import type { Grid, Puzzle } from '../../domain/sudoku/types'
import { emptyGrid } from '../../domain/sudoku/types'
import { createDigitWorker, PSM } from '../../shared/scan/ocr'
import { cellKey, nextUnread } from './unreadCells'
import BackLink from '../../shared/nav/BackLink'
import { SavedPhotoList, SavePhotoButton } from '../../shared/scan/SavedPhotoControls'
import { fromFractions, type LoadedPhoto, type SavedPhoto } from '../../shared/scan/savedPhotos'
import sudokuStyles from '../Sudoku/Sudoku.module.css'
import styles from '../../shared/scan/ScanUpload.module.css'

const MAX_DISPLAY_WIDTH = 420
const GRID_SIZE = 9
// The warp reads from the original photo, so cells can be large enough for Tesseract to
// work with real detail instead of an upscaled 46px preview cell.
const CELL_PX = 100
const WARP_SIZE = GRID_SIZE * CELL_PX
// Tesseract reads best at about the size of ordinary scanned text. Bigger is worse, not
// better: at 180px it returned nothing for every bold 8 in a photo that it reads at 45px.
const GLYPH_PX = 45
const INK_THRESHOLD = 0.025
/** Leaves the middle 44% of a cell. */
const CENTRE_MARGIN = 0.28

type Status = 'upload' | 'corners' | 'scanning' | 'review' | 'error'
type Validation = { kind: 'none' } | { kind: 'unresolved' } | { kind: 'unsolvable' } | { kind: 'multiple'; puzzle: Puzzle } | { kind: 'unique'; puzzle: Puzzle; foundDiagonal?: boolean }

function parseDigit(text: string): number {
  const match = text.match(/[1-9]/)
  return match ? Number(match[0]) : 0
}

function countClues(grid: Grid): number {
  return grid.reduce((sum, row) => sum + row.filter((v) => v !== 0).length, 0)
}

function ScanSudoku() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)

  const [status, setStatus] = useState<Status>('upload')
  const [corners, setCorners] = useState<Point[]>([])
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null)
  const [progress, setProgress] = useState(0)
  const [resultGrid, setResultGrid] = useState<Grid | null>(null)
  /** Cells that held ink OCR could not read — marked so they are not mistaken for empty. */
  const [unread, setUnread] = useState<Set<string>>(new Set())
  /**
   * The photo of each cell that had ink in it, keyed by cell.
   *
   * The answer to an unread cell is sitting in the picture the user already took. Showing
   * it beside the keypad turns "go find which square the app meant" into reading a digit.
   */
  const [cellImages, setCellImages] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [diagonal, setDiagonal] = useState(false)
  const [validation, setValidation] = useState<Validation>({ kind: 'none' })
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    if (!displaySize) return
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = displaySize.width
    canvas.height = displaySize.height
    drawCanvas()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displaySize, corners])

  function drawCanvas() {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    ctx.strokeStyle = '#6a3bff'
    ctx.fillStyle = '#6a3bff'
    ctx.lineWidth = 2

    corners.forEach((p, i) => {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillText(String(i + 1), p.x + 8, p.y - 8)
    })

    if (corners.length > 1) {
      ctx.beginPath()
      ctx.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i].x, corners[i].y)
      if (corners.length === 4) ctx.closePath()
      ctx.stroke()
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    loadPhoto({ blob: file })
    // Lets the same file be chosen again; otherwise the browser reports no change.
    e.target.value = ''
  }

  function handleOpenSaved(saved: SavedPhoto) {
    loadPhoto({ blob: saved.blob, id: saved.id }, saved.corners)
  }

  /** `savedCorners` are fractions of the image, as stored with a saved photo. */
  function loadPhoto(next: LoadedPhoto, savedCorners: Point[] = []) {
    const url = URL.createObjectURL(next.blob)
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, MAX_DISPLAY_WIDTH / img.naturalWidth)
      const displayWidth = Math.round(img.naturalWidth * scale)
      const displayHeight = Math.round(img.naturalHeight * scale)

      imageRef.current = img
      const size = { width: displayWidth, height: displayHeight }
      setPhoto(next)
      setDisplaySize(size)
      setCorners(fromFractions(savedCorners, size))
      setErrorMessage(null)
      setStatus('corners')
      URL.revokeObjectURL(url)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      // Kept as the current photo so that it can be saved, but there is nothing to show.
      imageRef.current = null
      setPhoto(next)
      setDisplaySize(null)
      setCorners([])
      setErrorMessage(t('common.photoUnreadable'))
      setStatus('error')
    }
    img.src = url
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (corners.length >= 4) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height
    setCorners((prev) => [...prev, { x, y }])
  }

  function handleUndoPoint() {
    setCorners((prev) => prev.slice(0, -1))
  }

  function handleResetAll() {
    setCorners([])
    setStatus(displaySize ? 'corners' : 'upload')
    setErrorMessage(null)
    setUnread(new Set())
    setCellImages({})
    setSelected(null)
  }

  async function handleScan() {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img || corners.length !== 4) return

    setStatus('scanning')
    setProgress(0)
    setErrorMessage(null)

    try {
      // Finding the grid keeps the browser busy, so let it draw the progress bar first.
      await new Promise((resolve) => setTimeout(resolve, 50))

      // Read the original image, not the preview canvas: the preview is capped at
      // MAX_DISPLAY_WIDTH and has the corner markers drawn over it.
      const ordered = orderCorners(corners as [Point, Point, Point, Point])
      const warped = warpFromImage(img, ordered, canvas.width, WARP_SIZE, CELL_PX)

      // Two readers over the same glyph. SINGLE_CHAR is the honest description of a Sudoku
      // cell and wins most of the time, but it is also the strictest: it commits to one
      // character and returns nothing rather than a guess. SINGLE_WORD picks up digits
      // the strict pass drops.
      const [strict, loose] = await Promise.all([
        createDigitWorker('123456789', PSM.SINGLE_CHAR),
        createDigitWorker('123456789', PSM.SINGLE_WORD),
      ])

      const grid = emptyGrid()
      const missed = new Set<string>()
      const images: Record<string, string> = {}
      let done = 0

      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const bounds = cellBounds(WARP_SIZE, GRID_SIZE, r, c)
          const cell = extractCell(warped, bounds)
          const ratio = inkRatio(cell)

          // A digit always crosses the middle of its cell. Ink that does not is a stretch of
          // grid line, which would otherwise be read as a 7 or a 1.
          if (ratio < INK_THRESHOLD || inkRatio(cell, undefined, CENTRE_MARGIN) < INK_THRESHOLD) {
            grid[r][c] = 0
          } else {
            // Kept for every cell we attempt, not just the ones that fail: a wrong digit
            // needs checking against the photo just as much as a missing one does.
            images[cellKey(r, c)] = pixelBufferToCanvas(cell).toDataURL('image/png')

            const glyph = isolateGlyph(binarize(cropMargin(cell)))

            if (!glyph) {
              // Ink by the cell's own measure, but nothing left once grid-line residue is
              // discarded. Not a digit, and not confidently empty either.
              missed.add(cellKey(r, c))
            } else {
              const picture = pixelBufferToCanvas(glyph)
              const small = upscaleCanvas(picture, GLYPH_PX / glyph.width)
              // Only an 8 has two holes, and a bold one is what Tesseract most often misreads.
              let digit = countHoles(glyph) === 2 ? 8 : 0
              if (digit === 0) digit = parseDigit((await strict.recognize(small)).data.text)
              if (digit === 0) digit = parseDigit((await loose.recognize(small)).data.text)
              if (digit === 0) digit = parseDigit((await loose.recognize(picture)).data.text)
              if (digit === 0) digit = parseDigit((await strict.recognize(picture)).data.text)
              grid[r][c] = digit

              // There was ink here and neither pass made anything of it. Storing 0 is
              // right — we do not know the digit — but 0 also means "empty", so without
              // marking the cell a missed digit is invisible and the player plays a
              // different puzzle.
              if (digit === 0) missed.add(cellKey(r, c))
            }
          }

          done++
          setProgress(done)
        }
      }

      await Promise.all([strict.terminate(), loose.terminate()])
      setResultGrid(grid)
      setUnread(missed)
      setCellImages(images)
      setDiagonal(false)
      setValidation({ kind: 'none' })
      // Open on the first cell needing attention, so the work starts already pointed at it.
      setSelected(nextUnread(missed, null, GRID_SIZE))
      setStatus('review')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }

  function handleReviewCellClick(r: number, c: number) {
    setSelected({ r, c })
  }

  function handleReviewDigit(d: number) {
    if (!selected || !resultGrid) return
    const next = resultGrid.map((row) => [...row])
    next[selected.r][selected.c] = d
    setResultGrid(next)
    setValidation({ kind: 'none' })

    // The player has now looked at this cell and said what is in it, including when they
    // say it is empty, so the warning has done its job.
    const key = cellKey(selected.r, selected.c)
    if (!unread.has(key)) return

    const remaining = new Set(unread)
    remaining.delete(key)
    setUnread(remaining)
    // Step to the next cell that still needs an answer, so a run of them is one tap each.
    const following = nextUnread(remaining, selected, GRID_SIZE)
    if (following) setSelected(following)
  }

  function handleGoToUnread() {
    setSelected(nextUnread(unread, selected, GRID_SIZE))
  }

  function handleValidate() {
    if (!resultGrid) return
    // Checking now would describe a puzzle that is missing clues. "One solution" about the
    // wrong grid is worse than no answer, because it reads as confirmation.
    if (unread.size > 0) {
      setValidation({ kind: 'unresolved' })
      setSelected(nextUnread(unread, null, GRID_SIZE))
      return
    }
    let useDiagonal = diagonal
    let count = countSolutions(resultGrid, 2, useDiagonal)
    // Several solutions usually mean a rule is missing rather than a digit. If the diagonals
    // settle it, that is the puzzle: a printed Sudoku always has exactly one solution.
    const foundDiagonal = !useDiagonal && count > 1 && countSolutions(resultGrid, 2, true) === 1
    if (foundDiagonal) {
      useDiagonal = true
      count = 1
      setDiagonal(true)
    }
    if (count === 0) {
      setValidation({ kind: 'unsolvable' })
      return
    }
    const solution = solveOne(resultGrid, undefined, useDiagonal)!
    const puzzle: Puzzle = {
      clues: resultGrid.map((row) => [...row]),
      solution,
      difficulty: 'hard',
      clueCount: countClues(resultGrid),
      diagonal: useDiagonal,
    }
    setValidation(count === 1 ? { kind: 'unique', puzzle, foundDiagonal } : { kind: 'multiple', puzzle })
  }

  // No Sudoku with fewer than 17 digits has a single solution (12 with the diagonal rule),
  // so the photo was misread.
  const clueTotal = resultGrid ? countClues(resultGrid) : 0
  const tooFew = clueTotal + unread.size < (diagonal ? 12 : 17)

  function handlePlay() {
    if (validation.kind !== 'unique' && validation.kind !== 'multiple') return
    navigate('/sudoku', { state: { scannedPuzzle: validation.puzzle } })
  }

  return (
    <div className={styles.page}>
      <BackLink to="/sudoku" label={t('sudoku.title')} />
      <h1>{t('scanSudoku.title')}</h1>

      {status === 'upload' && (
        <>
          <p className={styles.hint}>{t('scanSudoku.uploadHint')}</p>
          <label className={styles.fileLabel}>
            {t('common.choosePhoto')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className={styles.fileInput}
              onChange={handleFileChange}
            />
          </label>
        </>
      )}

      {(status === 'corners' || status === 'scanning') && (
        <>
          <p className={styles.hint}>{t('common.cornersHint', { count: corners.length })}</p>
          <div className={styles.canvasWrap}>
            <canvas ref={canvasRef} className={styles.canvas} onClick={handleCanvasClick} />
          </div>
          <div className={styles.toolbar}>
            <button type="button" className={styles.button} onClick={handleUndoPoint} disabled={corners.length === 0 || status === 'scanning'}>
              {t('common.undoPoint')}
            </button>
            <label className={styles.button}>
              {t('common.newPhoto')}
              <input type="file" accept="image/*" capture="environment" className={styles.fileInput} onChange={handleFileChange} />
            </label>
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              onClick={handleScan}
              disabled={corners.length !== 4 || status === 'scanning'}
            >
              {t('common.scan')}
            </button>
          </div>

          {status === 'scanning' && (
            <>
              <p className={styles.progressLabel}>{t('common.scanningProgress', { current: progress, total: 81 })}</p>
              <div className={styles.progressBarTrack}>
                <div className={styles.progressBarFill} style={{ width: `${(progress / 81) * 100}%` }} />
              </div>
            </>
          )}
        </>
      )}

      {status === 'error' && (
        <>
          <p className={styles.errorBox}>{t('common.scanFailed', { message: errorMessage })}</p>
          <button type="button" className={styles.button} onClick={handleResetAll}>
            {t('common.tryAgain')}
          </button>
        </>
      )}

      {status === 'review' && resultGrid && (
        <>
          <p className={styles.hint}>{t('scanSudoku.reviewHint')}</p>
          {tooFew && <p className={`${styles.validationBox} ${styles.fail}`}>{t('scanSudoku.tooFewDigits', { count: clueTotal })}</p>}
          {unread.size > 0 && (
            <div className={`${styles.validationBox} ${styles.warn}`}>
              <p>{t('scanSudoku.unreadHint', { count: unread.size })}</p>
              <button type="button" className={styles.button} onClick={handleGoToUnread}>
                {t('scanSudoku.goToUnread')}
              </button>
            </div>
          )}

          <label className={styles.option}>
            <input
              type="checkbox"
              checked={diagonal}
              onChange={(e) => {
                setDiagonal(e.target.checked)
                setValidation({ kind: 'none' })
              }}
            />
            {t('scanSudoku.diagonalOption')}
          </label>

          <div className={sudokuStyles.grid}>
            {resultGrid.map((row, r) =>
              row.map((value, c) => {
                const isSelected = selected?.r === r && selected?.c === c
                const classNames = [
                  sudokuStyles.cell,
                  diagonal && diagonalsOf(r, c).length > 0 ? sudokuStyles.diagonal : '',
                  unread.has(cellKey(r, c)) ? styles.unreadCell : '',
                  isSelected ? sudokuStyles.selected : '',
                  c % 3 === 2 && c !== 8 ? sudokuStyles.boxRight : '',
                  r % 3 === 2 && r !== 8 ? sudokuStyles.boxBottom : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    className={classNames}
                    onClick={() => handleReviewCellClick(r, c)}
                  >
                    {value !== 0 ? value : ''}
                  </button>
                )
              }),
            )}
          </div>

          {selected && (
            <div className={styles.cellInspector}>
              {cellImages[cellKey(selected.r, selected.c)] ? (
                <>
                  <img
                    className={styles.cellZoom}
                    src={cellImages[cellKey(selected.r, selected.c)]}
                    alt={t('scanSudoku.cellPhotoAlt', { row: selected.r + 1, col: selected.c + 1 })}
                  />
                  <p className={styles.cellZoomLabel}>
                    {unread.has(cellKey(selected.r, selected.c))
                      ? t('scanSudoku.cellPhotoUnread')
                      : t('scanSudoku.cellPhotoCheck')}
                  </p>
                </>
              ) : (
                <p className={styles.cellZoomLabel}>{t('scanSudoku.cellPhotoBlank')}</p>
              )}
            </div>
          )}

          <div className={sudokuStyles.numpad}>
            {Array.from({ length: 9 }, (_, i) => i + 1).map((d) => (
              <button key={d} type="button" className={sudokuStyles.numButton} onClick={() => handleReviewDigit(d)}>
                {d}
              </button>
            ))}
            <button type="button" className={sudokuStyles.numButton} onClick={() => handleReviewDigit(0)}>
              ⌫
            </button>
          </div>

          {validation.kind === 'unresolved' && (
            <p className={`${styles.validationBox} ${styles.warn}`}>{t('scanSudoku.validation.unresolved')}</p>
          )}
          {validation.kind === 'unsolvable' && (
            <p className={`${styles.validationBox} ${styles.fail}`}>{t('scanSudoku.validation.unsolvable')}</p>
          )}
          {validation.kind === 'multiple' && (
            <p className={`${styles.validationBox} ${styles.warn}`}>{t('scanSudoku.validation.multiple')}</p>
          )}
          {validation.kind === 'unique' && <p className={styles.validationBox}>{t(validation.foundDiagonal ? 'scanSudoku.validation.foundDiagonal' : 'scanSudoku.validation.unique')}</p>}

          <div className={styles.toolbar}>
            <button type="button" className={styles.button} onClick={handleResetAll}>
              {t('common.startOver')}
            </button>
            <button type="button" className={styles.button} onClick={handleValidate}>
              {t('common.check')}
            </button>
            {(validation.kind === 'unique' || validation.kind === 'multiple') && (
              <button type="button" className={`${styles.button} ${styles.primary}`} onClick={handlePlay}>
                {t('common.playThisPuzzle')}
              </button>
            )}
          </div>
        </>
      )}

      {photo && status !== 'upload' && status !== 'scanning' && (
        <SavePhotoButton
          mode="sudoku"
          photo={photo}
          corners={corners}
          displaySize={displaySize}
          onSaved={(id) => setPhoto({ ...photo, id })}
        />
      )}
      {(status === 'upload' || status === 'corners' || status === 'error') && (
        <SavedPhotoList mode="sudoku" current={photo} onOpen={handleOpenSaved} />
      )}
    </div>
  )
}

export default ScanSudoku
