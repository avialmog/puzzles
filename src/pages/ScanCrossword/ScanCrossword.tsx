import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { extractCell, inkRatio, orderCorners, type Point } from '../../shared/imageProcessing/imageProcessing'
import { detectGridDimsFromImage, warpGridFromImage } from '../../shared/imageProcessing/canvasHelpers'
import { deriveSlots } from '../../domain/crossword/numbering'
import { sliceAnswer } from '../../domain/crossword/answer'
import { matchClues } from '../../domain/crossword/clueMatcher'
import type { CrosswordSlot, SolveCrosswordRequest } from '../../domain/crossword/types'
import BackLink from '../../shared/nav/BackLink'
import { SavedPhotoList, SavePhotoButton } from '../../shared/scan/SavedPhotoControls'
import { fromFractions, type LoadedPhoto, type SavedPhoto } from '../../shared/scan/savedPhotos'
import { solveCrossword } from '../../shared/api/api'
import { puzzleLanguageFrom } from '../../shared/i18n/puzzleLanguage'
import { readClueLines, type GridOnPhoto } from '../../shared/scan/readClues'
import scanStyles from '../../shared/scan/ScanUpload.module.css'
import styles from './ScanCrossword.module.css'

const MAX_DISPLAY_WIDTH = 420
const CELL_PX = 30
const MIN_SIZE = 3
/** Detection starts higher: a real crossword is never this small, and tiny grids fit anything. */
const MIN_DETECTED_SIZE = 5
const MAX_SIZE = 25
const DEFAULT_SIZE = 15
const BLACK_THRESHOLD = 0.5

type Status = 'upload' | 'corners' | 'review' | 'clues' | 'solving' | 'solved' | 'error'

function cellKey(r: number, c: number): string {
  return `${r}-${c}`
}

function buildClueTemplate(slots: CrosswordSlot[], direction: 'across' | 'down', clues = new Map<number, string>()): string {
  return slots
    .filter((s) => s.direction === direction)
    .map((s) => `${s.number}. ${clues.has(s.number) ? `${clues.get(s.number)} ` : ''}(${s.length})`)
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

function SizeInput({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (value: number) => void }) {
  const clamp = (n: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, n))
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        key={value}
        id={id}
        type="number"
        min={MIN_SIZE}
        max={MAX_SIZE}
        className={styles.sizeInput}
        defaultValue={value}
        // On leaving the box, not on every key: typing "14" would pass through 1, which is too small.
        onBlur={(e) => onChange(clamp(Math.round(Number(e.target.value)) || value))}
      />
    </>
  )
}

function ScanCrossword() {
  const { t, i18n } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  /** Where the scanned grid was found, for reading the clues printed below it. */
  const gridOnPhotoRef = useRef<GridOnPhoto | null>(null)

  const [cols, setCols] = useState(DEFAULT_SIZE)
  const [rows, setRows] = useState(DEFAULT_SIZE)
  const [status, setStatus] = useState<Status>('upload')
  const [corners, setCorners] = useState<Point[]>([])
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null)
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number } | null>(null)
  /** As photographed, so column 0 is on the left in every language. */
  const [black, setBlack] = useState<boolean[][] | null>(null)
  const [acrossText, setAcrossText] = useState('')
  const [downText, setDownText] = useState('')
  const [solvedGrid, setSolvedGrid] = useState<string[] | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [cluesScanning, setCluesScanning] = useState(false)

  const language = puzzleLanguageFrom(i18n.language)
  const rightToLeft = language === 'he'
  /**
   * The grid in reading order: column 0 is where a word starts, so on the right in Hebrew.
   * Numbering, solving and answers all use this, and only drawing it has to know the side.
   */
  const reading = useMemo(() => (black && rightToLeft ? black.map((row) => [...row].reverse()) : black), [black, rightToLeft])

  const slots = useMemo(() => {
    if (!reading) return []
    return deriveSlots({ rows: reading.length, cols: reading[0].length, black: reading })
  }, [reading])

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
    if (saved.gridSize) {
      setCols(saved.gridSize)
      setRows(saved.gridRows ?? saved.gridSize)
    }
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
      const detected = detectGridDimsFromImage(
        imageRef.current,
        orderCorners(next as [Point, Point, Point, Point]),
        canvas.width,
        MIN_DETECTED_SIZE,
        MAX_SIZE,
      )
      if (detected) {
        setCols(detected.cols)
        setRows(detected.rows)
      }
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
      const { grid: warped, corners: found } = warpGridFromImage(img, ordered, canvas.width, { cols, rows }, CELL_PX, true)
      gridOnPhotoRef.current = { corners: found, displayWidth: canvas.width, dims: { cols, rows } }

      const nextBlack: boolean[][] = []
      for (let r = 0; r < rows; r++) {
        const row: boolean[] = []
        for (let c = 0; c < cols; c++) {
          const cell = extractCell(warped, { x: c * CELL_PX, y: r * CELL_PX, size: CELL_PX })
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
    const col = rightToLeft ? next[r].length - 1 - c : c
    next[r][col] = !next[r][col]
    setBlack(next)
  }

  function handleGoToClues() {
    setAcrossText(buildClueTemplate(slots, 'across'))
    setDownText(buildClueTemplate(slots, 'down'))
    setErrorMessage(null)
    setStatus('clues')
    // The clues are usually on the same page as the grid, so there is nothing more to ask for.
    const img = imageRef.current
    const grid = gridOnPhotoRef.current
    if (img && grid) void readCluesFrom(img, new Map(), new Map(), grid)
  }

  /** Adds the clues found in a photo to the ones already there. */
  async function readCluesFrom(img: HTMLImageElement, across: Map<number, string>, down: Map<number, string>, grid?: GridOnPhoto) {
    setCluesScanning(true)
    try {
      const numbersOf = (direction: 'across' | 'down') => slots.filter((s) => s.direction === direction).map((s) => s.number)
      const lines = await readClueLines(img, language, grid)
      const found = matchClues(lines, { across: numbersOf('across'), down: numbersOf('down') }, language)
      setAcrossText(buildClueTemplate(slots, 'across', new Map([...across, ...found.across])))
      setDownText(buildClueTemplate(slots, 'down', new Map([...down, ...found.down])))
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setCluesScanning(false)
    }
  }

  async function handleScanCluePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setErrorMessage(null)
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      await readCluesFrom(img, acrossClues, downClues)
    } catch {
      setErrorMessage(t('common.photoUnreadable'))
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const acrossClues = useMemo(() => parseClues(acrossText), [acrossText])
  const downClues = useMemo(() => parseClues(downText), [downText])
  const missingClues = useMemo(() => {
    const missing: string[] = []
    for (const slot of slots) {
      const map = slot.direction === 'across' ? acrossClues : downClues
      if (!map.has(slot.number)) missing.push(`${slot.number} ${t(`common.${slot.direction}`)}`)
    }
    return missing
  }, [slots, acrossClues, downClues, t])

  // A few unread clues are no obstacle: the crossing answers usually settle them.
  const canSolve = !cluesScanning && slots.length > 0 && missingClues.length <= slots.length / 2

  async function handleSolve() {
    if (!reading || !canSolve) return

    setStatus('solving')
    setErrorMessage(null)

    const request: SolveCrosswordRequest = {
      mode: 'clues',
      language,
      rows: reading.length,
      cols: reading[0].length,
      black: reading,
      across: slots
        .filter((s) => s.direction === 'across')
        .map((s) => ({ number: s.number, length: s.length, clue: acrossClues.get(s.number) ?? '', row: s.row, col: s.col })),
      down: slots
        .filter((s) => s.direction === 'down')
        .map((s) => ({ number: s.number, length: s.length, clue: downClues.get(s.number) ?? '', row: s.row, col: s.col })),
    }

    try {
      setSolvedGrid(await solveCrossword(request))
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
          <label className={scanStyles.fileLabel}>
            {t('common.choosePhoto')}
            <input type="file" accept="image/*" capture="environment" className={scanStyles.fileInput} onChange={handleFileChange} />
          </label>
        </>
      )}

      {status === 'corners' && (
        <>
          <p className={scanStyles.hint}>{t('common.cornersHint', { count: corners.length })}</p>
          {corners.length === 4 && (
            <div className={styles.sizeRow}>
              <SizeInput id="cwCols" label={t('scanCrossword.columns')} value={cols} onChange={setCols} />
              <SizeInput id="cwRows" label={t('scanCrossword.rows')} value={rows} onChange={setRows} />
            </div>
          )}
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

      {status === 'review' && reading && (
        <>
          <p className={scanStyles.hint}>{t('scanCrossword.reviewHint')}</p>
          <div className={styles.cwGrid} style={{ gridTemplateColumns: `repeat(${cols}, 26px)`, direction: rightToLeft ? 'rtl' : 'ltr' }}>
            {reading.map((row, r) =>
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
              className={scanStyles.fileInput}
              onChange={handleScanCluePhoto}
              disabled={cluesScanning}
            />
          </label>
          <div className={styles.clueColumns}>
            <div className={styles.clueColumn}>
              <h3>{t('common.across')}</h3>
              <textarea className={styles.cluesTextarea} value={acrossText} disabled={cluesScanning} onChange={(e) => setAcrossText(e.target.value)} />
            </div>
            <div className={styles.clueColumn}>
              <h3>{t('common.down')}</h3>
              <textarea className={styles.cluesTextarea} value={downText} disabled={cluesScanning} onChange={(e) => setDownText(e.target.value)} />
            </div>
          </div>
          {errorMessage && <p className={scanStyles.errorBox}>{errorMessage}</p>}
          {!cluesScanning && missingClues.length > 0 && (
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
              disabled={!canSolve}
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

      {status === 'solved' && solvedGrid && reading && (
        <>
          <p className={scanStyles.hint}>{t('common.solved')}</p>
          <div className={styles.cwGrid} style={{ gridTemplateColumns: `repeat(${cols}, 26px)`, direction: rightToLeft ? 'rtl' : 'ltr' }}>
            {reading.map((row, r) =>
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
          gridSize={cols}
          gridRows={rows}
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
