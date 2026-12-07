import type { Row } from '../App'
import { AVAILABILITY_COLOR } from '../lib/colors'
import { fmtDuration } from '../lib/format'
import { AVAILABILITY_LABEL } from '../lib/passes'
import { DaysUsed } from './DaysUsed'

interface Props {
  rows: Row[]
  hasHome: boolean
  hoveredId: number | null
  used: Record<number, number>
  onHover: (id: number | null) => void
  onSelect: (id: number) => void
  onUsedChange: (id: number, used: number) => void
}

export function ResortList({ rows, hasHome, hoveredId, used, onHover, onSelect, onUsedChange }: Props) {
  if (rows.length === 0) return <p className="empty">No resorts match. Try a longer drive.</p>
  return (
    <ul className="list">
      {rows.map(({ resort: r, drive, status }) => {
        // Only mention status when it isn't the normal "available" case.
        const note = status.availability !== 'available' ? AVAILABILITY_LABEL[status.availability] : r.reservation?.kind === 'required' ? 'Reservation required' : null
        return (
          <li
            key={r.id}
            className={`row ${hoveredId === r.id ? 'hover' : ''} ${status.availability}`}
            onMouseEnter={() => onHover(r.id)}
            onMouseLeave={() => onHover(null)}
          >
            <button className="row-main" onClick={() => onSelect(r.id)} onFocus={() => onHover(r.id)} onBlur={() => onHover(null)}>
              <span className="dot" style={{ background: AVAILABILITY_COLOR[status.availability] }} aria-hidden />
              <span className="row-text">
                <span className="row-name">{r.name}</span>
                <span className="row-sub">
                  {r.state ?? r.country ?? r.area}
                  {note && <span className="row-note"> · {note}</span>}
                </span>
              </span>
              {hasHome && <span className="row-drive">{drive ? (drive.exact ? '' : '≈') + fmtDuration(drive.duration) : '—'}</span>}
            </button>
            {status.allowance > 0 && (
              <DaysUsed used={used[r.id] ?? 0} allowance={status.allowance} onChange={(n) => onUsedChange(r.id, n)} />
            )}
          </li>
        )
      })}
    </ul>
  )
}
