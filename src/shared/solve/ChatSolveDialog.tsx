import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buildChatPrompt, readPastedGrid } from '../../domain/crossword/pastedAnswer'
import scanStyles from '../scan/ScanUpload.module.css'
import styles from './ChatSolveDialog.module.css'
import { onChatSolve, SolveCancelled, type PendingSolve } from './chatSolver'

const CHAT_URL = 'https://claude.ai/new'

export default function ChatSolveDialog() {
  const { t } = useTranslation()
  const [pending, setPending] = useState<PendingSolve | null>(null)
  const [answer, setAnswer] = useState('')
  const [copy, setCopy] = useState<'none' | 'done' | 'failed'>('none')
  const [unreadable, setUnreadable] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    onChatSolve((next) => {
      setAnswer('')
      setCopy('none')
      setUnreadable(false)
      setPending(next)
    })
    return () => onChatSolve(null)
  }, [])

  useEffect(() => {
    if (pending) dialog.current?.showModal()
  }, [pending])

  if (!pending) return null
  const { request, resolve, reject } = pending
  const prompt = buildChatPrompt(request)

  function handleUse() {
    const grid = readPastedGrid(answer, request)
    if (!grid) return setUnreadable(true)
    setPending(null)
    resolve(grid)
  }

  function handleCancel() {
    setPending(null)
    reject(new SolveCancelled())
  }

  return (
    <dialog ref={dialog} className={styles.dialog} onCancel={handleCancel} aria-labelledby="chatSolveTitle">
      <h2 id="chatSolveTitle">{t('chatSolve.title')}</h2>
      <p className={scanStyles.hint}>{t('chatSolve.intro')}</p>
      <ol className={styles.steps}>
        <li>
          <button
            type="button"
            className={`${scanStyles.button} ${scanStyles.primary}`}
            onClick={() => navigator.clipboard.writeText(prompt).then(() => setCopy('done'), () => setCopy('failed'))}
          >
            {t(copy === 'done' ? 'chatSolve.copied' : 'chatSolve.copy')}
          </button>
          {copy === 'failed' && (
            <>
              <p>{t('chatSolve.copyFailed')}</p>
              <textarea readOnly dir="ltr" value={prompt} onFocus={(e) => e.target.select()} />
            </>
          )}
        </li>
        <li>
          <a className={`${scanStyles.button} ${styles.link}`} href={CHAT_URL} target="_blank" rel="noreferrer">
            {t('chatSolve.open')}
          </a>
          <p>{t('chatSolve.openHint')}</p>
        </li>
        <li>
          <label htmlFor="chatAnswer">{t('chatSolve.paste')}</label>
          <textarea
            id="chatAnswer"
            dir="auto"
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value)
              setUnreadable(false)
            }}
          />
        </li>
      </ol>
      {unreadable && (
        <p className={scanStyles.errorBox} role="alert">
          {t('chatSolve.unreadable', { rows: request.rows, cols: request.cols })}
        </p>
      )}
      <div className={scanStyles.toolbar}>
        <button type="button" className={scanStyles.button} onClick={handleCancel}>
          {t('chatSolve.cancel')}
        </button>
        <button type="button" className={`${scanStyles.button} ${scanStyles.primary}`} onClick={handleUse} disabled={!answer.trim()}>
          {t('chatSolve.use')}
        </button>
      </div>
    </dialog>
  )
}
