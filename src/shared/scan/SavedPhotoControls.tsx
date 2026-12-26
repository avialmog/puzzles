import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Point } from '../imageProcessing/imageProcessing'
import { deletePhoto, listPhotos, photoFileName, savePhoto, toFractions } from './savedPhotos'
import type { LoadedPhoto, SavedPhoto, ScanMode } from './savedPhotos'
import scanStyles from './ScanUpload.module.css'
import styles from './SavedPhotoControls.module.css'

const THUMBNAIL_PX = 120

async function makeThumbnail(blob: Blob): Promise<string> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = THUMBNAIL_PX / Math.max(img.naturalWidth, img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.7)
  } catch {
    // A photo the browser cannot open is still worth keeping: it is a failing test case.
    return ''
  } finally {
    URL.revokeObjectURL(url)
  }
}

interface SaveButtonProps {
  mode: ScanMode
  photo: LoadedPhoto
  corners: Point[]
  displaySize: { width: number; height: number } | null
  gridSize?: number
  gridRows?: number
  onSaved: (id: number) => void
}

/** Keeps the current photo, with its corners and grid size, on this device. */
export function SavePhotoButton({ mode, photo, corners, displaySize, gridSize, gridRows, onSaved }: SaveButtonProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What was last saved, so moving a corner offers to save again. */
  const [saved, setSaved] = useState<{ blob: Blob; details: string } | null>(null)

  const fractions = displaySize ? toFractions(corners, displaySize) : []
  const details = JSON.stringify([fractions, gridSize, gridRows])
  const isSaved = saved !== null && saved.blob === photo.blob && saved.details === details

  async function handleSave() {
    setBusy(true)
    setError(null)
    try {
      const thumbnail = await makeThumbnail(photo.blob)
      const id = await savePhoto({ id: photo.id, mode, savedAt: Date.now(), blob: photo.blob, corners: fractions, gridSize, gridRows, thumbnail })
      // Asks the browser not to clear the photos when space runs low. It may decline.
      void navigator.storage?.persist?.().catch(() => {})
      setSaved({ blob: photo.blob, details })
      onSaved(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.save}>
      <button type="button" className={scanStyles.button} onClick={handleSave} disabled={busy || isSaved}>
        {isSaved ? t('savedPhotos.saved') : t('savedPhotos.save')}
      </button>
      {error && <p className={scanStyles.errorBox}>{t('savedPhotos.saveFailed', { message: error })}</p>}
    </div>
  )
}

interface ListProps {
  mode: ScanMode
  /** The photo being worked on; the list is read again when it is saved. */
  current: LoadedPhoto | null
  onOpen: (photo: SavedPhoto) => void
}

export function SavedPhotoList({ mode, current, onOpen }: ListProps) {
  const { t, i18n } = useTranslation()
  const [photos, setPhotos] = useState<SavedPhoto[]>([])

  useEffect(() => {
    let stale = false
    listPhotos(mode)
      .then((found) => {
        if (!stale) setPhotos(found)
      })
      // No storage, as in some private windows: scanning works, there is just no list.
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [mode, current])

  function handleDownload(photo: SavedPhoto) {
    const url = URL.createObjectURL(photo.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = photoFileName(photo)
    link.click()
    // Safari reads the file after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  async function handleDelete(photo: SavedPhoto) {
    if (!window.confirm(t('savedPhotos.confirmDelete'))) return
    await deletePhoto(photo.id)
    setPhotos((prev) => prev.filter((p) => p.id !== photo.id))
  }

  if (photos.length === 0) return null

  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{t('savedPhotos.title')}</h2>
      <ul className={styles.list}>
        {photos.map((photo) => (
          <li key={photo.id} className={styles.item}>
            {photo.thumbnail ? <img className={styles.thumbnail} src={photo.thumbnail} alt="" /> : <div className={styles.thumbnail} />}
            <div className={styles.info}>
              <span>{new Date(photo.savedAt).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' })}</span>
              <div className={styles.actions}>
                <button type="button" onClick={() => onOpen(photo)}>
                  {t('savedPhotos.open')}
                </button>
                <button type="button" onClick={() => handleDownload(photo)}>
                  {t('savedPhotos.download')}
                </button>
                <button type="button" onClick={() => handleDelete(photo)}>
                  {t('savedPhotos.delete')}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
