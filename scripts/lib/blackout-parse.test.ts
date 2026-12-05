import { describe, expect, it } from 'vitest'
import { eachDay, parseColumnHeader, parseCSV, parseFreeText, parseRow } from './blackout-parse'

const S = 2026 // 26/27 season

describe('parseColumnHeader', () => {
  it('parses a holiday range crossing the new year', () => {
    expect(parseColumnHeader('Christmas/New Years\n Dec 19 - Jan 3', S)).toEqual({
      label: 'Christmas/New Years', start: '2026-12-19', end: '2027-01-03', weekdays: undefined,
    })
  })
  it('parses a same-month range', () => {
    expect(parseColumnHeader('MLK Weekend\n Jan 16 - 18', S)).toMatchObject({ start: '2027-01-16', end: '2027-01-18' })
  })
  it('restricts peak Saturdays/Sundays to that weekday', () => {
    expect(parseColumnHeader('Peak Saturdays\n Jan 9 - Mar 6', S)?.weekdays).toEqual([6])
    expect(parseColumnHeader('Peak Sundays\n Jan 10 - Mar 7', S)?.weekdays).toEqual([0])
  })
  it('returns null for headers without dates', () => {
    expect(parseColumnHeader('Additional Blackout Dates', S)).toBeNull()
  })
})

describe('parseFreeText (real sheet entries)', () => {
  const p = (t: string) => parseFreeText(t, S)

  it('single dates joined by "and"', () => {
    expect(p('1/16/27 and 2/13/27')).toEqual({ dates: ['2027-01-16', '2027-02-13'], needsReview: false, cutoff: undefined })
  })
  it('ranges with typo "02-21,2027"', () => {
    const r = p('12/25/26-01/01/2027; 02/13/27-02-21,2027')
    expect(r.needsReview).toBe(false)
    expect(r.dates).toContain('2026-12-25')
    expect(r.dates).toContain('2027-01-01')
    expect(r.dates).toContain('2027-02-21')
    expect(r.dates).toHaveLength(8 + 9)
  })
  it('start without year borrows end year', () => {
    const r = p('12/27-12/28/2026; 2/6-2/7/2027')
    expect(r.dates).toEqual(['2026-12-27', '2026-12-28', '2027-02-06', '2027-02-07'])
    expect(r.needsReview).toBe(false)
  })
  it('typo "12-27/2026"', () => {
    expect(p('12/26/26 - 12-27/2026').dates).toEqual(['2026-12-26', '2026-12-27'])
  })
  it('weekends only between dates', () => {
    const r = p('All weekends are blacked out between 01/16/27 - 3/7/2027')
    expect(r.needsReview).toBe(false)
    expect(r.dates[0]).toBe('2027-01-16') // Saturday
    expect(r.dates.every((d) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()))).toBe(true)
  })
  it('"end after" becomes a cutoff', () => {
    expect(p('All blackouts end after 3/1/2027').cutoff).toBe('2027-03-01')
  })
  it('flags things it cannot express', () => {
    expect(p('Stoke Mountain is closed Thanksgiving Day and Christmas Day.').needsReview).toBe(true)
    expect(p('Winter4Kids is only open to Indy Passholders for two days this season: 12/20/2026 & 3/7/2027').needsReview).toBe(true)
  })
})

describe('parseRow', () => {
  const headers = ['Resort', 'Christmas/New Years\n Dec 19 - Jan 3', 'Peak Saturdays\n Jan 9 - Mar 6', 'Additional Blackout Dates']
  const columns = headers.slice(1, 3).map((h) => ({ header: h, col: parseColumnHeader(h, S)! }))
  it('combines X columns and notes', () => {
    const r = parseRow({ Resort: 'A', [headers[1]]: 'X', [headers[2]]: 'Partial (See Additional)', [headers[3]]: '01/09/2027-01/10/2027' }, columns, headers[3], S)
    expect(r.periods).toEqual(['Christmas/New Years'])
    expect(r.partialPeriods).toEqual(['Peak Saturdays'])
    expect(r.dates).toContain('2026-12-19')
    expect(r.dates).toContain('2027-01-10')
    expect(r.needsReview).toBe(false)
  })
  it('detects closures', () => {
    const r = parseRow({ Resort: 'B', [headers[1]]: 'CLOSED FOR 26/27 DUE TO WILDFIRE' }, columns, headers[3], S)
    expect(r.closed).toBe(true)
  })
})

describe('helpers', () => {
  it('eachDay is inclusive', () => {
    expect(eachDay('2027-01-30', '2027-02-02')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02'])
  })
  it('parseCSV handles quoted newlines', () => {
    expect(parseCSV('a,"b\nc",d\n1,2,3\n')).toEqual([['a', 'b\nc', 'd'], ['1', '2', '3']])
  })
})
