/**
 * Parses the Indy Pass blackout-dates Google Sheet into concrete ISO dates.
 *
 * The sheet has a "Resort" column, several standard columns whose header
 * carries a date range (e.g. "MLK Weekend\n Jan 16 - 18", "Peak Saturdays\n
 * Jan 9 - Mar 6"), and a free-text "Additional Blackout Dates" column typed by
 * humans. Cells in standard columns are "X" (whole period blacked out),
 * "Partial (See Additional)" (see the free text), or empty.
 *
 * The free text is parsed best-effort. Anything we cannot fully understand is
 * flagged `needsReview` so the UI can show the original note and say so.
 */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

export interface BlackoutColumn {
  /** Header label without the date part, e.g. "MLK Weekend". */
  label: string
  /** Inclusive ISO start/end. */
  start: string
  end: string
  /** Restrict to these weekdays (0=Sun..6=Sat); undefined = every day. */
  weekdays?: number[]
}

export interface ParsedBlackout {
  /** Sorted, de-duplicated ISO dates (YYYY-MM-DD) blacked out for Base passes. */
  dates: string[]
  /** Standard periods that are fully blacked out (labels). */
  periods: string[]
  /** Standard periods that are partially blacked out. */
  partialPeriods: string[]
  /** Original free-text note, if any. */
  note?: string
  /** True when the note contained something we could not turn into dates. */
  needsReview: boolean
  /** Resort is closed for the season, per the sheet. */
  closed: boolean
}

// ---------- date helpers (UTC-only, no time zones involved) ----------

export function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function toUTC(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function eachDay(start: string, end: string, weekdays?: number[]): string[] {
  const out: string[] = []
  const e = toUTC(end)
  for (let d = toUTC(start); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!weekdays || weekdays.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** Season "26/27" starts in 2026: months Jun-Dec belong to the start year, Jan-May to the next. */
export function yearFor(month: number, seasonStartYear: number): number {
  return month >= 6 ? seasonStartYear : seasonStartYear + 1
}

function normalizeYear(y: number | undefined, month: number, seasonStartYear: number): number {
  if (y === undefined || Number.isNaN(y)) return yearFor(month, seasonStartYear)
  return y < 100 ? 2000 + y : y
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCMonth() === m - 1
}

// ---------- header parsing ----------

/** Parses a header like "Peak Saturdays\n Jan 9 - Mar 6" into a column definition. */
export function parseColumnHeader(header: string, seasonStartYear: number): BlackoutColumn | null {
  const clean = header.replace(/\s+/g, ' ').trim()
  const m = clean.match(/^(.*?)\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})\s*[-–]\s*(?:([A-Za-z]{3})[a-z]*\.?\s+)?(\d{1,2})\s*$/)
  if (!m) return null
  const [, label, mon1, d1, mon2, d2] = m
  const m1 = MONTHS[mon1.toLowerCase()]
  const m2 = mon2 ? MONTHS[mon2.toLowerCase()] : m1
  if (!m1 || !m2) return null
  const start = iso(yearFor(m1, seasonStartYear), m1, Number(d1))
  const end = iso(yearFor(m2, seasonStartYear), m2, Number(d2))
  const lower = label.toLowerCase()
  let weekdays: number[] | undefined
  if (/saturday/.test(lower)) weekdays = [6]
  else if (/sunday/.test(lower)) weekdays = [0]
  else if (/weekend/.test(lower) && /peak/.test(lower)) weekdays = [0, 6]
  return { label: label.trim(), start, end, weekdays }
}

// ---------- free-text parsing ----------

interface DateTok { m: number; d: number; y?: number; index: number; length: number }

/**
 * Finds numeric dates such as 1/16/27, 01/16/2027, 12/27, and the typo forms
 * seen in the sheet: "02-21,2027", "12-27/2026".
 */
function findDates(text: string): DateTok[] {
  const re = /(?<![\d/])(\d{1,2})[/-](\d{1,2})(?:[/,-](\d{4}|\d{2})(?!\d))?(?![\d/])/g
  const out: DateTok[] = []
  for (const mm of text.matchAll(re)) {
    out.push({
      m: Number(mm[1]),
      d: Number(mm[2]),
      y: mm[3] ? Number(mm[3]) : undefined,
      index: mm.index!,
      length: mm[0].length,
    })
  }
  return out
}

interface FreeTextResult { dates: string[]; needsReview: boolean; cutoff?: string }

export function parseFreeText(raw: string, seasonStartYear: number): FreeTextResult {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return { dates: [], needsReview: false }

  const lower = text.toLowerCase()
  const toks = findDates(text)
  const dates = new Set<string>()
  let needsReview = false
  let cutoff: string | undefined

  // Phrases that change meaning in ways a date list can't express.
  if (/only open|closed|except|not valid|holiday/.test(lower)) needsReview = true

  const weekendsOnly = /weekend/.test(lower)
  const endsAfter = /end(s)? after/.test(lower)

  const resolve = (t: DateTok, fallbackYear?: number): string | null => {
    const y = t.y !== undefined ? normalizeYear(t.y, t.m, seasonStartYear) : fallbackYear ?? yearFor(t.m, seasonStartYear)
    return validDate(y, t.m, t.d) ? iso(y, t.m, t.d) : null
  }

  let i = 0
  while (i < toks.length) {
    const a = toks[i]
    const b = toks[i + 1]
    const between = b ? text.slice(a.index + a.length, b.index) : ''
    if (b && /^\s*(-|–|to|through|thru)\s*$/i.test(between)) {
      // Range. If the start has no year, borrow the end's year (adjusting for Dec->Jan wrap).
      let endIso = resolve(b)
      let startIso: string | null
      if (a.y === undefined && b.y !== undefined && endIso) {
        const endYear = Number(endIso.slice(0, 4))
        startIso = resolve(a, a.m > b.m ? endYear - 1 : endYear)
      } else {
        startIso = resolve(a)
      }
      if (startIso && endIso && startIso > endIso) {
        // Probably a missing/odd year; retry end with the start's year.
        endIso = resolve(b, Number(startIso.slice(0, 4)))
      }
      if (startIso && endIso && startIso <= endIso) {
        eachDay(startIso, endIso, weekendsOnly ? [0, 6] : undefined).forEach((d) => dates.add(d))
      } else {
        needsReview = true
      }
      i += 2
    } else {
      const single = resolve(a)
      if (!single) needsReview = true
      else if (endsAfter) cutoff = single
      else dates.add(single)
      i += 1
    }
  }

  // Leftover words we don't understand -> needs review.
  const stripped = toks
    .reduceRight((s, t) => s.slice(0, t.index) + ' ' + s.slice(t.index + t.length), text)
    .toLowerCase()
    .replace(/\b(and|&|to|through|thru|all|weekends?|are|blacked|out|between|blackouts?|end|ends|after)\b/g, ' ')
    .replace(/[;,.\-–()]/g, ' ')
    .trim()
  if (stripped.length > 0) needsReview = true
  if (toks.length === 0) needsReview = true

  return { dates: [...dates].sort(), needsReview, cutoff }
}

// ---------- row parsing ----------

export function parseRow(
  cells: Record<string, string>,
  columns: { header: string; col: BlackoutColumn }[],
  noteHeader: string | undefined,
  seasonStartYear: number,
): ParsedBlackout {
  const dates = new Set<string>()
  const periods: string[] = []
  const partialPeriods: string[] = []
  let closed = false
  let needsReview = false

  for (const { header, col } of columns) {
    const v = (cells[header] ?? '').trim()
    if (!v) continue
    if (/^x$/i.test(v)) {
      periods.push(col.label)
      eachDay(col.start, col.end, col.weekdays).forEach((d) => dates.add(d))
    } else if (/partial/i.test(v)) {
      partialPeriods.push(col.label)
    } else if (/closed/i.test(v)) {
      closed = true
    } else {
      needsReview = true
    }
  }

  const note = noteHeader ? (cells[noteHeader] ?? '').trim() : ''
  let result = [...dates]
  if (note) {
    const ft = parseFreeText(note, seasonStartYear)
    ft.dates.forEach((d) => dates.add(d))
    result = [...dates]
    if (ft.cutoff) result = result.filter((d) => d <= ft.cutoff!)
    if (ft.needsReview) needsReview = true
  }
  // A partial period with no dates from the note means we don't actually know.
  if (partialPeriods.length && !note) needsReview = true

  // Closure note can also live in the first data column (e.g. "CLOSED FOR 26/27 ...").
  const allText = Object.values(cells).join(' ')
  if (/closed for/i.test(allText)) closed = true

  return {
    dates: result.sort(),
    periods,
    partialPeriods,
    note: note || (closed ? allText.replace(/\s+/g, ' ').trim() : undefined),
    needsReview,
    closed,
  }
}

// ---------- CSV ----------

/** Minimal RFC 4180 CSV parser (quoted fields, embedded newlines, doubled quotes). */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else q = false
      } else field += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}
