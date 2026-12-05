/**
 * Indy Pass rules → "can I ski here, and when?"
 *
 * Rules encoded here (from indyskipass.com, 26/27 season):
 *  - Indy+ and Indy Base: 2 days at each partner resort (lift tickets at alpine
 *    resorts, trail passes at cross-country resorts).
 *  - Indy Base is subject to blackout dates; Indy+ is not.
 *    (Add-On passes follow the same rules as the pass they add on to.)
 *  - Allied resorts: 2 tickets at 25% off (not free).
 *  - Cat & heli operators: discounted, not included.
 *  - Indy XC Pass: 2 trail-pass days at cross-country resorts only, no blackouts.
 *
 * If Indy changes the rules, this is the file to edit.
 */
import type { Resort } from '../types'
import type { ISODate } from './dates'

export type PassType = 'plus' | 'base' | 'xc'

export const PASS_TYPES: { id: PassType; label: string; blackouts: boolean }[] = [
  { id: 'plus', label: 'Indy+', blackouts: false },
  { id: 'base', label: 'Indy Base', blackouts: true },
  { id: 'xc', label: 'Indy XC', blackouts: false },
]

export const passInfo = (p: PassType) => PASS_TYPES.find((x) => x.id === p) ?? PASS_TYPES[0]

export const DAYS_PER_RESORT = 2

export type Access =
  | { kind: 'free'; days: number }
  | { kind: 'discount'; reason: string }
  | { kind: 'none'; reason: string }

/** What the pass gets you at a resort (ignoring dates). */
export function accessFor(pass: PassType, r: Resort): Access {
  if (r.blackout?.closed) return { kind: 'none', reason: 'Closed this season' }
  const alpine = r.categories.includes('alpine')
  if (pass === 'xc') {
    return r.hasXC ? { kind: 'free', days: DAYS_PER_RESORT } : { kind: 'none', reason: 'XC Pass covers cross-country only' }
  }
  if (r.isAllied) return { kind: 'discount', reason: '2 tickets at 25% off (Allied resort)' }
  if (!alpine && !r.hasXC) {
    if (r.categories.includes('cat-heli')) return { kind: 'discount', reason: 'Discounted cat/heli skiing' }
    return { kind: 'none', reason: 'Not included with this pass' }
  }
  return { kind: 'free', days: DAYS_PER_RESORT }
}

export type DayStatus = 'ok' | 'blackout' | 'restricted' | 'closed'

/** Can this pass be redeemed here on this date (ignoring days left)? */
export function dayStatus(pass: PassType, r: Resort, date: ISODate): DayStatus {
  if (r.blackout?.closed) return 'closed'
  if (r.restrictedTo && !r.restrictedTo.includes(date)) return 'restricted'
  if (passInfo(pass).blackouts && r.blackout?.dates.includes(date)) return 'blackout'
  return 'ok'
}

export type Availability =
  | 'available' // free days left, and every trip date works
  | 'some-days' // free days left, but some trip dates are blacked out
  | 'blocked' // every trip date is blacked out / not open
  | 'used-up' // no free days left here
  | 'discount' // only discounted tickets
  | 'not-included' // pass doesn't cover this resort

export interface ResortStatus {
  availability: Availability
  /** Free days on the pass here (0 if not free). */
  allowance: number
  daysLeft: number
  dates: { date: ISODate; status: DayStatus }[]
  okDates: number
  reason?: string
}

export function resortStatus(pass: PassType, used: number, r: Resort, tripDates: ISODate[]): ResortStatus {
  const dates = tripDates.map((date) => ({ date, status: dayStatus(pass, r, date) }))
  const okDates = dates.filter((d) => d.status === 'ok').length
  const a = accessFor(pass, r)

  if (a.kind === 'none') return { availability: 'not-included', allowance: 0, daysLeft: 0, dates, okDates, reason: a.reason }
  if (a.kind === 'discount') return { availability: 'discount', allowance: 0, daysLeft: 0, dates, okDates, reason: a.reason }

  const daysLeft = Math.max(0, a.days - used)
  const base = { allowance: a.days, daysLeft, dates, okDates }
  if (daysLeft === 0) return { ...base, availability: 'used-up', reason: 'Both days used' }
  if (tripDates.length && okDates === 0) {
    const restricted = dates.some((d) => d.status === 'restricted')
    return { ...base, availability: 'blocked', reason: restricted ? 'Not open to Indy on these dates' : 'Blacked out on your dates' }
  }
  if (okDates < tripDates.length) {
    return { ...base, availability: 'some-days', reason: `Blacked out ${tripDates.length - okDates} of ${tripDates.length} days` }
  }
  return { ...base, availability: 'available' }
}

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  available: 'Available',
  'some-days': 'Some days blacked out',
  blocked: 'Blacked out',
  'used-up': 'Used up',
  discount: 'Discount only',
  'not-included': 'Not on your pass',
}

/** Worth showing when "hide unavailable" is on. */
export const isUsable = (a: Availability) => a === 'available' || a === 'some-days'
