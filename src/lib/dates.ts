/** Date helpers that work on plain ISO dates (YYYY-MM-DD) with no time-zone surprises. */

export type ISODate = string

export function toUTC(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day))
}

export function fromUTC(d: Date): ISODate {
  return d.toISOString().slice(0, 10)
}

export function todayISO(now = new Date()): ISODate {
  // Local calendar date, not UTC.
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = toUTC(d)
  x.setUTCDate(x.getUTCDate() + n)
  return fromUTC(x)
}

/** Inclusive list of dates from start to end. Capped to avoid runaway loops on bad input. */
export function dateRange(start: ISODate, end: ISODate, max = 120): ISODate[] {
  const out: ISODate[] = []
  for (let d = start; d <= end && out.length < max; d = addDays(d, 1)) out.push(d)
  return out
}

export function weekday(d: ISODate): number {
  return toUTC(d).getUTCDay()
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Sat, Jan 16" */
export function fmtDate(d: ISODate, withWeekday = true): string {
  const x = toUTC(d)
  const s = `${MO[x.getUTCMonth()]} ${x.getUTCDate()}`
  return withWeekday ? `${WD[x.getUTCDay()]}, ${s}` : s
}

export function weekdayShort(d: ISODate): string {
  return WD[weekday(d)]
}

/** Collapses sorted dates into ranges: "Dec 19 – Jan 3, Jan 16 – 18, Feb 13". */
export function fmtDateRanges(dates: ISODate[]): string {
  if (!dates.length) return ''
  const ranges: [ISODate, ISODate][] = []
  for (const d of dates) {
    const last = ranges[ranges.length - 1]
    if (last && addDays(last[1], 1) === d) last[1] = d
    else ranges.push([d, d])
  }
  return ranges
    .map(([a, b]) => {
      if (a === b) return fmtDate(a, false)
      const sameMonth = a.slice(0, 7) === b.slice(0, 7)
      return `${fmtDate(a, false)} – ${sameMonth ? toUTC(b).getUTCDate() : fmtDate(b, false)}`
    })
    .join(', ')
}

/** Next Saturday–Sunday (this weekend if today is Sat/Sun). */
export function upcomingWeekend(from: ISODate, weeksAhead = 0): [ISODate, ISODate] {
  const wd = weekday(from)
  const toSat = wd === 0 ? -1 : 6 - wd
  const sat = addDays(from, toSat + 7 * weeksAhead)
  return [sat, addDays(sat, 1)]
}
