import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { binarize, cellBounds, cropMargin, extractCell, isolateInk, orderCorners, type Point } from '../../shared/imageProcessing/imageProcessing'
import {
  detectGridSizeFromImage,
  warpFromImage,
  pixelBufferToCanvas,
  upscaleCanvas,
} from '../../shared/imageProcessing/canvasHelpers'
import { solveWordSearch, type SolveResult } from '../../domain/wordSearch/solve'
import { wordCells } from '../../domain/wordSearch/types'
import { firstLetterOf } from '../../domain/crossword/letters'
import { createLetterWorker } from '../../shared/scan/ocr'
import { puzzleLanguageFrom } from '../../shared/i18n/puzzleLanguage'
import BackLink from '../../shared/nav/BackLink'
import { SavedPhotoList, SavePhotoButton } from '../../shared/scan/SavedPhotoControls'
import { fromFractions, type LoadedPhoto, type SavedPhoto } from '../../shared/scan/savedPhotos'
import scanStyles from '../../shared/scan/ScanUpload.module.css'
import styles from './ScanWordSearch.module.css'

const MAX_DISPLAY_WIDTH = 420
const CELL_PX = 100
// Found by trying sizes on a printed Hebrew grid; Tesseract reads small print best.
const LETTER_PAD = 10
const LETTER_SCALE = 0.5
const MIN_SIZE = 5
const MAX_SIZE = 20
const DEFAULT_SIZE = 12

type Status = 'upload' | 'corners' | 'scanning' | 'review' | 'solved' | 'error'



function parseWords(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((w) => w.trim().toUpperCase())
    .filter((w) => w.length > 0)
}

function cellKey(r: number, c: number): string {
  return `${r}-${c}`
}

function ScanWordSearch() {
  const { t, i18n } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)

  const [gridSize, setGridSize] = useState(DEFAULT_SIZE)
  const [status, setStatus] = useState<Status>('upload')
  const [corners, setCorners] = useState<Point[]>([])
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null)
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number } | null>(null)
  const [progress, setProgress] = useState(0)
  const [letters, setLetters] = useState<string[][] | null>(null)
  const [wordsText, setWordsText] = useState('')
  const [solveResult, setSolveResult] = useState<SolveResult | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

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
    setLetters(null)
    setSolveResult(null)
  }

  async function handleScan() {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img || corners.length !== 4) return

    // Which alphabet the printed grid is in, taken from the interface language.
    const language = puzzleLanguageFrom(i18n.language)

    setStatus('scanning')
    setProgress(0)
    setErrorMessage(null)

    try {
      // Finding the grid keeps the browser busy, so let it draw the progress bar first.
      await new Promise((resolve) => setTimeout(resolve, 50))

      // Read the original image, not the preview canvas: the preview is capped at
      // MAX_DISPLAY_WIDTH and has the corner markers drawn over it.
      const ordered = orderCorners(corners as [Point, Point, Point, Point])
      const warpSize = gridSize * CELL_PX
      const warped = warpFromImage(img, ordered, canvas.width, warpSize, CELL_PX)

      const worker = await createLetterWorker(language)

      const grid: string[][] = Array.from({ length: gridSize }, () => Array(gridSize).fill(''))
      let done = 0

      for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
          const bounds = cellBounds(warpSize, gridSize, r, c)
          const cell = extractCell(warped, bounds)
          const letter = isolateInk(binarize(cropMargin(cell, 0.07)), LETTER_PAD)
          const text = letter
            ? (await worker.recognize(upscaleCanvas(pixelBufferToCanvas(letter), LETTER_SCALE))).data.text
            : ''
          grid[r][c] = firstLetterOf(text, language) || '?'
          done++
          setProgress(done)
        }
      }

      await worker.terminate()
      setLetters(grid)
      setSolveResult(null)
      setStatus('review')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }

  function handleLetterChange(r: number, c: number, value: string) {
    if (!letters) return
    const next = letters.map((row) => [...row])
    next[r][c] = value.slice(-1).toUpperCase()
    setLetters(next)
  }

  function handleSolve() {
    if (!letters) return
    const words = parseWords(wordsText)
    const result = solveWordSearch(letters, words)
    setSolveResult(result)
    setStatus('solved')
  }

  const foundCellKeys = new Set<string>()
  if (solveResult) {
    for (const placement of solveResult.found) {
      for (const [r, c] of wordCells(placement)) foundCellKeys.add(cellKey(r, c))
    }
  }

  return (
    <div className={scanStyles.page}>
      <BackLink to="/word-search" label={t('wordSearch.title')} />
      <h1>{t('scanWordSearch.title')}</h1>

      {status === 'upload' && (
        <>
          <p className={scanStyles.hint}>{t('scanWordSearch.uploadHint')}</p>
          <div className={styles.sizeRow}>
            <label htmlFor="gridSize">{t('common.gridSize')}</label>
            <input
              id="gridSize"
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
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className={scanStyles.fileInput}
              onChange={handleFileChange}
            />
          </label>
        </>
      )}

      {(status === 'corners' || status === 'scanning') && (
        <>
          <p className={scanStyles.hint}>{t('common.cornersHint', { count: corners.length })}</p>
          {status === 'corners' && (
            <div className={styles.sizeRow}>
              <label htmlFor="gridSizeCorners">{t('common.gridSize')}</label>
              <input
                id="gridSizeCorners"
                type="number"
                min={MIN_SIZE}
                max={MAX_SIZE}
                className={styles.sizeInput}
                value={gridSize}
                onChange={(e) => setGridSize(Math.max(MIN_SIZE, Math.min(MAX_SIZE, Number(e.target.value) || DEFAULT_SIZE)))}
              />
              <span>x {gridSize}</span>
            </div>
          )}
          <div className={scanStyles.canvasWrap}>
            <canvas ref={canvasRef} className={scanStyles.canvas} onClick={handleCanvasClick} />
          </div>
          <div className={scanStyles.toolbar}>
            <button type="button" className={scanStyles.button} onClick={handleUndoPoint} disabled={corners.length === 0 || status === 'scanning'}>
              {t('common.undoPoint')}
            </button>
            <label className={scanStyles.button}>
              {t('common.newPhoto')}
              <input type="file" accept="image/*" capture="environment" className={scanStyles.fileInput} onChange={handleFileChange} />
            </label>
            <button
              type="button"
              className={`${scanStyles.button} ${scanStyles.primary}`}
              onClick={handleScan}
              disabled={corners.length !== 4 || status === 'scanning'}
            >
              {t('common.scan')}
            </button>
          </div>

          {status === 'scanning' && (
            <>
              <p className={scanStyles.progressLabel}>
                {t('common.scanningProgress', { current: progress, total: gridSize * gridSize })}
              </p>
              <div className={scanStyles.progressBarTrack}>
                <div className={scanStyles.progressBarFill} style={{ width: `${(progress / (gridSize * gridSize)) * 100}%` }} />
              </div>
            </>
          )}
        </>
      )}

      {status === 'error' && (
        <>
          <p className={scanStyles.errorBox}>{t('common.scanFailed', { message: errorMessage })}</p>
          <button type="button" className={scanStyles.button} onClick={handleResetAll}>
            {t('common.tryAgain')}
          </button>
        </>
      )}

      {(status === 'review' || status === 'solved') && letters && (
        <>
          <p className={scanStyles.hint}>
            {status === 'review' ? t('scanWordSearch.reviewHint') : t('scanWordSearch.solvedHint')}
          </p>

          <div className={styles.letterGrid} style={{ gridTemplateColumns: `repeat(${gridSize}, 28px)` }}>
            {letters.map((row, r) =>
              row.map((letter, c) => {
                const key = cellKey(r, c)
                const isFound = foundCellKeys.has(key)
                if (status === 'solved') {
                  return (
                    <div key={key} className={`${styles.letterCell} ${isFound ? styles.found : ''}`}>
                      {letter}
                    </div>
                  )
                }
                return (
                  <input
                    key={key}
                    className={styles.letterCell}
                    value={letter}
                    maxLength={1}
                    onChange={(e) => handleLetterChange(r, c, e.target.value)}
                  />
                )
              }),
            )}
          </div>

          {status === 'review' && (
            <>
              <textarea
                className={styles.wordsTextarea}
                placeholder={t('scanWordSearch.wordsPlaceholder')}
                value={wordsText}
                onChange={(e) => setWordsText(e.target.value)}
              />
              <div className={scanStyles.toolbar}>
                <button type="button" className={scanStyles.button} onClick={handleResetAll}>
                  {t('common.startOver')}
                </button>
                <button
                  type="button"
                  className={`${scanStyles.button} ${scanStyles.primary}`}
                  onClick={handleSolve}
                  disabled={parseWords(wordsText).length === 0}
                >
                  {t('common.solve')}
                </button>
              </div>
            </>
          )}

          {status === 'solved' && solveResult && (
            <>
              <div className={styles.resultsLayout}>
                <div className={styles.wordList}>
                  <h3>{t('scanWordSearch.foundHeading', { count: solveResult.found.length })}</h3>
                  <ul>
                    {solveResult.found.map((p) => (
                      <li key={p.word} className={styles.found}>
                        {p.word}
                      </li>
                    ))}
                  </ul>
                  {solveResult.notFound.length > 0 && (
                    <>
                      <h3>{t('scanWordSearch.notFoundHeading', { count: solveResult.notFound.length })}</h3>
                      <ul>
                        {solveResult.notFound.map((w) => (
                          <li key={w} className={styles.notFound}>
                            {w}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </div>
              {solveResult.notFound.length > 0 && <p className={scanStyles.hint}>{t('scanWordSearch.notFoundHint')}</p>}
              <div className={scanStyles.toolbar}>
                <button type="button" className={scanStyles.button} onClick={() => setStatus('review')}>
                  {t('scanWordSearch.editLetters')}
                </button>
                <button type="button" className={scanStyles.button} onClick={handleResetAll}>
                  {t('common.startOver')}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {photo && status !== 'upload' && status !== 'scanning' && (
        <SavePhotoButton
          mode="wordSearch"
          photo={photo}
          corners={corners}
          displaySize={displaySize}
          gridSize={gridSize}
          onSaved={(id) => setPhoto({ ...photo, id })}
        />
      )}
      {(status === 'upload' || status === 'corners' || status === 'error') && (
        <SavedPhotoList mode="wordSearch" current={photo} onOpen={handleOpenSaved} />
      )}
    </div>
  )
}

export default ScanWordSearch
