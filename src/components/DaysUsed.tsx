interface Props {
  used: number
  allowance: number
  onChange: (used: number) => void
  size?: 'sm' | 'lg'
}

/**
 * One dot per free day. Click an empty dot to mark days used up to it;
 * click a filled dot to clear it (and any after it). Always reversible.
 */
export function DaysUsed({ used, allowance, onChange, size = 'sm' }: Props) {
  return (
    <span className={`days-used ${size}`} role="group" aria-label={`Days used: ${used} of ${allowance}`}>
      {Array.from({ length: allowance }, (_, i) => {
        const filled = i < used
        return (
          <button
            key={i}
            className={`day-dot ${filled ? 'filled' : ''}`}
            aria-pressed={filled}
            aria-label={filled ? `Unmark day ${i + 1}` : `Mark day ${i + 1} used`}
            title={filled ? `Day ${i + 1} used. Click to undo.` : `Mark day ${i + 1} as used`}
            onClick={(e) => {
              e.stopPropagation()
              onChange(filled ? i : i + 1)
            }}
          />
        )
      })}
      {size === 'lg' && <span className="days-used-label">{used} of {allowance} used</span>}
    </span>
  )
}
