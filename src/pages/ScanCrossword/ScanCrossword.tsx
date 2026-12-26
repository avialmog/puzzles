import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cellBounds, extractCell, inkRatio, orderCorners, type Point } from '../../shared/imageProcessing/imageProcessing'
import { detectGridSizeFromImage, warpFromImage } from '../../shared/imageProcessing/canvasHelpers'
import { deriveSlots } from '../../domain/crossword/numbering'
import { sliceAnswer } from '../../domain/crossword/answer'
import { parseClueListText } from '../../domain/crossword/clueListParser'
import type { CrosswordSlot, SolveCrosswordRequest } from '../../domain/crossword/types'
import BackLink from '../../shared/nav/BackLink'
import { SavedPhotoList, SavePhotoButton } from '../../shared/scan/SavedPhotoControls'
import { fromFractions, type LoadedPhoto, type SavedPhoto } from '../../shared/scan/savedPhotos'
import { apiUrl, SOLVE_CROSSWORD } from '../../shared/api/api'
import { puzzleLanguageFrom } from '../../shared/i18n/puzzleLanguage'
import { createTextWorker } from '../../shared/scan/ocr'
import scanStyles from '../../shared/scan/ScanUpload.module.css'
import styles from './ScanCrossword.module.css'

const MAX_DISPLAY_WIDTH = 420
const CELL_PX = 30
const MIN_SIZE = 3
const MAX_SIZE = 25
const DEFAULT_SIZE = 15
const BLACK_THRESHOLD = 0.5

type Status = 'upload' | 'corners' | 'review' | 'clues' | 'solving' | 'solved' | 'error'

function cellKey(r: number, c: number): string {
  return `${r}-${c}`
}

function buildClueTemplate(slots: CrosswordSlot[], direction: 'across' | 'down'): string {
  return slots
    .filter((s) => s.direction === direction)
    .map((s) => `${s.number}. (${s.length})`)
    .join('\n')
}

function parseClues(text: string): Map<number, string> {
  const map = new Map<number, string>()
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(\d+)\.\s*(.*)$/)
    if (!match) continue
    const number = Number(match[1])
    const clueText = match[2].replace(/\(\d+\)\s*$/, '').trim()
    if (clueText) map.set(number, clueText)
  }
  return map
}

function ScanCrossword() {
  const { t, i18n } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)

  const [gridSize, setGridSize] = useState(DEFAULT_SIZE)
  const [status, setStatus] = useState<Status>('upload')
  const [corners, setCorners] = useState<Point[]>([])
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null)
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number } | null>(null)
  const [black, setBlack] = useState<boolean[][] | null>(null)
  const [acrossText, setAcrossText] = useState('')
  const [downText, setDownText] = useState('')
  const [solvedGrid, setSolvedGrid] = useState<string[] | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [cluesScanning, setCluesScanning] = useState(false)

  const slots = useMemo(() => {
    if (!black) return []
    return deriveSlots({ rows: gridSize, cols: gridSize, black })
  }, [black, gridSize])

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
    if (saved.gridSize) setGridSize(saved.gridSize)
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
    const next = [...corners, { x, y }]
    setCorners(next)

    if (next.length === 4) {
      const detected = detectGridSizeFromImage(
        imageRef.current,
        next as [Point, Point, Point, Point],
        canvas.width,
        MIN_SIZE,
        MAX_SIZE,
      )
      if (detected) setGridSize(detected)
    }
  }

  function handleUndoPoint() {
    setCorners((prev) => prev.slice(0, -1))
  }

  function handleResetAll() {
    setCorners([])
    setStatus(displaySize ? 'corners' : 'upload')
    setErrorMessage(null)
    setBlack(null)
    setSolvedGrid(null)
  }

  function handleScan() {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img || corners.length !== 4) return

    try {
      // Read the original image, not the preview canvas: the preview is capped at
      // MAX_DISPLAY_WIDTH and has the corner markers drawn over it.
      const ordered = orderCorners(corners as [Point, Point, Point, Point])
      const warpSize = gridSize * CELL_PX
      const warped = warpFromImage(img, ordered, canvas.width, warpSize, CELL_PX, true)

      const nextBlack: boolean[][] = []
      for (let r = 0; r < gridSize; r++) {
        const row: boolean[] = []
        for (let c = 0; c < gridSize; c++) {
          const bounds = cellBounds(warpSize, gridSize, r, c)
          const cell = extractCell(warped, bounds)
          row.push(inkRatio(cell, 128, 0.05) > BLACK_THRESHOLD)
        }
        nextBlack.push(row)
      }

      setBlack(nextBlack)
      setStatus('review')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }

  function handleToggleCell(r: number, c: number) {
    if (!black) return
    const next = black.map((row) => [...row])
    next[r][c] = !next[r][c]
    setBlack(next)
  }

  function handleGoToClues() {
    setAcrossText(buildClueTemplate(slots, 'across'))
    setDownText(buildClueTemplate(slots, 'down'))
    setStatus('clues')
  }

  async function handleScanCluePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    setCluesScanning(true)
    try {
      const url = URL.createObjectURL(file)
      const img = new Image()
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('Failed to load image'))
        img.src = url
      })
      URL.revokeObjectURL(url)

      const worker = await createTextWorker(puzzleLanguageFrom(i18n.language))
      const result = await worker.recognize(img)
      await worker.terminate()

      const parsed = parseClueListText(result.data.text)
      setAcrossText(parsed.across)
      setDownText(parsed.down)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setCluesScanning(false)
      e.target.value = ''
    }
  }

  const acrossClues = useMemo(() => parseClues(acrossText), [acrossText])
  const downClues = useMemo(() => parseClues(downText), [downText])
  const missingClues = useMemo(() => {
    const missing: string[] = []
    for (const slot of slots) {
      const map = slot.direction === 'across' ? acrossClues : downClues
      if (!map.has(slot.number)) missing.push(`${slot.number} ${slot.direction}`)
    }
    return missing
  }, [slots, acrossClues, downClues])

  async function handleSolve() {
    if (!black || missingClues.length > 0) return

    setStatus('solving')
    setErrorMessage(null)

    const request: SolveCrosswordRequest = {
      mode: 'clues',
      language: puzzleLanguageFrom(i18n.language),
      rows: gridSize,
      cols: gridSize,
      black,
      across: slots
        .filter((s) => s.direction === 'across')
        .map((s) => ({ number: s.number, length: s.length, clue: acrossClues.get(s.number)!, row: s.row, col: s.col })),
      down: slots
        .filter((s) => s.direction === 'down')
        .map((s) => ({ number: s.number, length: s.length, clue: downClues.get(s.number)!, row: s.row, col: s.col })),
    }

    try {
      const res = await fetch(apiUrl(SOLVE_CROSSWORD), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Request failed with status ${res.status}`)
      setSolvedGrid(data.grid)
      setStatus('solved')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }

  const numberAt = useMemo(() => {
    const map = new Map<string, number>()
    for (const slot of slots) {
      const key = cellKey(slot.row, slot.col)
      if (!map.has(key)) map.set(key, slot.number)
    }
    return map
  }, [slots])

  return (
    <div className={scanStyles.page}>
      <BackLink to="/" label={t('common.home')} />
      <h1>{t('scanCrossword.title')}</h1>

      {status === 'upload' && (
        <>
          <p className={scanStyles.hint}>{t('scanCrossword.uploadHint')}</p>
          <div className={styles.sizeRow}>
            <label htmlFor="cwGridSize">{t('common.gridSize')}</label>
            <input
              id="cwGridSize"
              type="number"
              min={MIN_SIZE}
              max={MAX_SIZE}
              className={styles.sizeInput}
              value={gridSize}
              onChange={(e) => setGridSize(Math.max(MIN_SIZE, Math.min(MAX_SIZE, Number(e.target.value) || DEFAULT_SIZE)))}
            />
            <span>x {gridSize}</span>
          </div>
          <label className={scanStyles.fileLabel}>
            {t('common.choosePhoto')}
            <input type="file" accept="image/*" capture="environment" className={scanStyles.fileInput} onChange={handleFileChange} />
          </label>
        </>
      )}

      {status === 'corners' && (
        <>
          <p className={scanStyles.hint}>{t('common.cornersHint', { count: corners.length })}</p>
          <div className={styles.sizeRow}>
            <label htmlFor="cwGridSizeCorners">{t('common.gridSize')}</label>
            <input
              id="cwGridSizeCorners"
              type="number"
              min={MIN_SIZE}
              max={MAX_SIZE}
              className={styles.sizeInput}
              value={gridSize}
              onChange={(e) => setGridSize(Math.max(MIN_SIZE, Math.min(MAX_SIZE, Number(e.target.value) || DEFAULT_SIZE)))}
            />
            <span>x {gridSize}</span>
          </div>
          <div className={scanStyles.canvasWrap}>
            <canvas ref={canvasRef} className={scanStyles.canvas} onClick={handleCanvasClick} />
          </div>
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={handleUndoPoint} disabled={corners.length === 0}>
              {t('common.undoPoint')}
            </button>
            <label className={scanStyles.button}>
              {t('common.newPhoto')}
              <input type="file" accept="image/*" capture="environment" className={scanStyles.fileInput} onChange={handleFileChange} />
            </label>
            <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={handleScan} disabled={corners.length !== 4}>
              {t('common.scan')}
            </button>
          </div>
        </>
      )}

      {status === 'error' && (
        <>
          <p className={scanStyles.errorBox}>{errorMessage}</p>
          <button type="button" className={scanStyles.button} onClick={handleResetAll}>
            {t('common.tryAgain')}
          </button>
        </>
      )}

      {status === 'review' && black && (
        <>
          <p className={scanStyles.hint}>{t('scanCrossword.reviewHint')}</p>
          <div className={styles.cwGrid} style={{ gridTemplateColumns: `repeat(${gridSize}, 26px)` }}>
            {black.map((row, r) =>
              row.map((isBlack, c) => {
                const number = numberAt.get(cellKey(r, c))
                return (
                  <button
                    key={cellKey(r, c)}
                    type="button"
                    className={`${styles.cwCell} ${isBlack ? styles.black : ''}`}
                    onClick={() => handleToggleCell(r, c)}
                  >
                    {!isBlack && number && <span className={styles.cwNumber}>{number}</span>}
                  </button>
                )
              }),
            )}
          </div>
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={handleResetAll}>
              {t('common.startOver')}
            </button>
            <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={handleGoToClues}>
              {t('common.continueToClues')}
            </button>
          </div>
        </>
      )}

      {status === 'clues' && (
        <>
          <p className={scanStyles.hint}>{t('scanCrossword.cluesHint')}</p>
          <label className={`${scanStyles.button} ${styles.scanCluesButton}`}>
            {cluesScanning ? t('scanCrossword.scanningClues') : t('scanCrossword.scanClueButton')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className={scanStyles.fileInput}
              onChange={handleScanCluePhoto}
              disabled={cluesScanning}
            />
          </label>
          <div className={styles.clueColumns}>
            <div className={styles.clueColumn}>
              <h3>{t('common.across')}</h3>
              <textarea className={styles.cluesTextarea} value={acrossText} onChange={(e) => setAcrossText(e.target.value)} />
            </div>
            <div className={styles.clueColumn}>
              <h3>{t('common.down')}</h3>
              <textarea className={styles.cluesTextarea} value={downText} onChange={(e) => setDownText(e.target.value)} />
            </div>
          </div>
          {missingClues.length > 0 && (
            <p className={styles.missingClues}>{t('scanCrossword.missingClues', { list: missingClues.join(', ') })}</p>
          )}
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={() => setStatus('review')}>
              {t('common.backToGrid')}
            </button>
            <button
              type="button"
              className={`${scanStyles.button} ${scanStyles.primary}`}
              onClick={handleSolve}
              disabled={missingClues.length > 0}
            >
              {t('common.solve')}
            </button>
          </div>
        </>
      )}

      {status === 'solving' && (
        <>
          <p className={scanStyles.hint}>{t('common.solvingWithAi')}</p>
          <div className={styles.spinner} />
        </>
      )}

      {status === 'solved' && solvedGrid && black && (
        <>
          <p className={scanStyles.hint}>{t('common.solved')}</p>
          <div className={styles.cwGrid} style={{ gridTemplateColumns: `repeat(${gridSize}, 26px)` }}>
            {black.map((row, r) =>
              row.map((isBlack, c) => (
                <div key={cellKey(r, c)} className={`${styles.cwCell} ${styles.letter} ${isBlack ? styles.black : ''}`}>
                  {!isBlack ? solvedGrid[r]?.[c] : ''}
                </div>
              )),
            )}
          </div>
          <div className={styles.answerList}>
            <div>
              <h3>{t('common.across')}</h3>
              <ul>
                {slots
                  .filter((s) => s.direction === 'across')
                  .map((s) => (
                    <li key={`a${s.number}`}>
                      {s.number}. {sliceAnswer(solvedGrid, s)}
                    </li>
                  ))}
              </ul>
            </div>
            <div>
              <h3>{t('common.down')}</h3>
              <ul>
                {slots
                  .filter((s) => s.direction === 'down')
                  .map((s) => (
                    <li key={`d${s.number}`}>
                      {s.number}. {sliceAnswer(solvedGrid, s)}
                    </li>
                  ))}
              </ul>
            </div>
          </div>
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={handleResetAll}>
              {t('common.scanAnother')}
            </button>
          </div>
        </>
      )}

      {photo && status !== 'upload' && (
        <SavePhotoButton
          mode="crossword"
          photo={photo}
          corners={corners}
          displaySize={displaySize}
          gridSize={gridSize}
          onSaved={(id) => setPhoto({ ...photo, id })}
        />
      )}
      {(status === 'upload' || status === 'corners' || status === 'error') && (
        <SavedPhotoList mode="crossword" current={photo} onOpen={handleOpenSaved} />
      )}
    </div>
  )
}

export default ScanCrossword
