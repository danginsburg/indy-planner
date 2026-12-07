import type { Row } from '../App'
import { AVAILABILITY_COLOR } from '../lib/colors'
import { fmtDate, fmtDateRanges, weekdayShort } from '../lib/dates'
import { fmtDuration, fmtMiles, fmtNumber } from '../lib/format'
import { AVAILABILITY_LABEL, passInfo, type PassType } from '../lib/passes'
import { googleMapsDirections } from '../lib/routing'
import type { Home } from '../lib/store'
import { DaysUsed } from './DaysUsed'

interface Props {
  row: Row
  home: Home | null
  pass: PassType
  used: number
  onBack: () => void
  onUsedChange: (used: number) => void
}

export function ResortDetail({ row, home, pass, used, onBack, onUsedChange }: Props) {
  const { resort: r, drive, status } = row
  const s = r.stats
  const bo = r.blackout
  const showBlackouts = passInfo(pass).blackouts
  const kind = r.isXCOnly ? 'Cross country' : r.hasXC ? 'Alpine + cross country' : r.categories.includes('alpine') ? 'Alpine' : r.typeLabel

  const stats: [string, string][] = []
  if (s.vertical != null) stats.push(['Vertical', `${fmtNumber(s.vertical)} ft`])
  if (s.acres != null) stats.push(['Acres', fmtNumber(s.acres)])
  if (s.trails != null) stats.push(['Trails', String(s.trails)])
  if (s.lifts != null) stats.push(['Lifts', String(s.lifts)])
  if (s.snowfallAvg != null) stats.push(['Snowfall', `${s.snowfallAvg}″`])
  if (s.xcKm != null) stats.push(['XC trails', `${s.xcKm} km`])
  if (s.night) stats.push(['Night', 'Yes'])

  return (
    <div className="scroll detail">
      <button className="back" onClick={onBack}>← Back</button>

      <h2>{r.name}</h2>
      <p className="sub">{r.location}{kind ? ` · ${kind}` : ''}</p>

      <div className="status" style={{ '--c': AVAILABILITY_COLOR[status.availability] } as React.CSSProperties}>
        <span className="dot" />
        <strong>{AVAILABILITY_LABEL[status.availability]}</strong>
        {status.reason && status.availability !== 'used-up' && <span className="muted"> · {status.reason}</span>}
      </div>

      {status.allowance > 0 && (
        <div className="card">
          <div className="eyebrow">Your days here</div>
          <DaysUsed used={used} allowance={status.allowance} onChange={onUsedChange} size="lg" />
        </div>
      )}

      {status.dates.length > 0 && (
        <div className="day-strip" aria-label="Your trip days">
          {status.dates.map((d) => (
            <div key={d.date} className={`day ${d.status}`} title={fmtDate(d.date)}>
              <span>{weekdayShort(d.date)}</span>
              <strong>{Number(d.date.slice(8))}</strong>
            </div>
          ))}
        </div>
      )}

      {drive && (
        <p className="drive">
          <strong>{drive.exact ? '' : '≈'}{fmtDuration(drive.duration)}</strong> <span className="muted">· {fmtMiles(drive.distance)}</span>
        </p>
      )}

      <div className="actions">
        <a className="btn primary" href={googleMapsDirections(home, r)} target="_blank" rel="noreferrer">Directions</a>
        {r.website && <a className="btn" href={r.website} target="_blank" rel="noreferrer">Website</a>}
        <a className="btn" href={r.url} target="_blank" rel="noreferrer">Indy page</a>
      </div>

      {r.reservation && (
        <div className="card warn">
          <div className="eyebrow">{r.reservation.kind === 'required' ? 'Reservation required' : 'Reservations recommended'}</div>
          <p>Book ahead. No-shows still use up a day.{' '}
            {r.reservation.url && <a href={r.reservation.url} target="_blank" rel="noreferrer">Reserve →</a>}
          </p>
        </div>
      )}

      {r.restrictedTo && (
        <div className="card warn">
          <div className="eyebrow">Limited Indy days</div>
          <p>Indy passes only accepted {r.restrictedTo.map((d) => fmtDate(d)).join(' and ')}.</p>
        </div>
      )}

      {showBlackouts && bo && (bo.dates.length > 0 || bo.note) && (
        <div className="card">
          <div className="eyebrow">Base pass blackouts</div>
          {bo.dates.length > 0 && <p>{fmtDateRanges(bo.dates)}</p>}
          {bo.note && <p className="muted small">“{bo.note}”</p>}
        </div>
      )}

      {stats.length > 0 && (
        <dl className="stats">
          {stats.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      )}
    </div>
  )
}
