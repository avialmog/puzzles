import styles from './SizeInput.module.css'

export const MIN_GRID = 3
export const MAX_GRID = 25

interface Props {
  id: string
  label: string
  value: number
  onChange: (value: number) => void
}

/** A box for the number of rows or columns of a grid. */
export function SizeInput({ id, label, value, onChange }: Props) {
  const clamp = (n: number) => Math.max(MIN_GRID, Math.min(MAX_GRID, n))
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        key={value}
        id={id}
        type="number"
        min={MIN_GRID}
        max={MAX_GRID}
        className={styles.input}
        defaultValue={value}
        // On leaving the box, not on every key: typing "14" would pass through 1, which is too small.
        onBlur={(e) => onChange(clamp(Math.round(Number(e.target.value)) || value))}
      />
    </>
  )
}
