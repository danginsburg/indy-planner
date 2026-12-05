import { describe, expect, it } from 'vitest'
import type { Resort } from '../types'
import { accessFor, dayStatus, resortStatus } from './passes'

const resort = (p: Partial<Resort>): Resort => ({
  id: 1, slug: 'x', name: 'X', url: '', location: '', lat: 0, lon: 0,
  categories: ['alpine'], typeLabel: '', isAllied: false, isXCOnly: false, hasXC: false, stats: {},
  ...p,
})

const blackoutResort = resort({
  blackout: { dates: ['2027-01-16', '2027-01-17'], periods: ['MLK'], partialPeriods: [], needsReview: false, closed: false },
})

describe('accessFor', () => {
  it('gives 2 free days at an alpine resort', () => {
    expect(accessFor('plus', resort({}))).toEqual({ kind: 'free', days: 2 })
  })
  it('allied resorts are discount only', () => {
    expect(accessFor('plus', resort({ isAllied: true })).kind).toBe('discount')
  })
  it('XC pass only works at XC resorts', () => {
    expect(accessFor('xc', resort({})).kind).toBe('none')
    expect(accessFor('xc', resort({ categories: ['xc'], hasXC: true })).kind).toBe('free')
  })
  it('closed resorts are not included', () => {
    expect(accessFor('plus', resort({ blackout: { dates: [], periods: [], partialPeriods: [], needsReview: false, closed: true } })).kind).toBe('none')
  })
})

describe('dayStatus', () => {
  it('Indy+ ignores blackouts, Base does not', () => {
    expect(dayStatus('plus', blackoutResort, '2027-01-16')).toBe('ok')
    expect(dayStatus('base', blackoutResort, '2027-01-16')).toBe('blackout')
    expect(dayStatus('base', blackoutResort, '2027-01-18')).toBe('ok')
  })
  it('restricted resorts only accept listed dates, for every pass', () => {
    const r = resort({ restrictedTo: ['2026-12-20'] })
    expect(dayStatus('plus', r, '2026-12-20')).toBe('ok')
    expect(dayStatus('plus', r, '2026-12-21')).toBe('restricted')
  })
})

describe('resortStatus', () => {
  const trip = ['2027-01-16', '2027-01-17', '2027-01-18']
  it('counts days left', () => {
    expect(resortStatus('plus', 1, resort({}), [])).toMatchObject({ availability: 'available', daysLeft: 1, allowance: 2 })
  })
  it('used up after 2 days', () => {
    expect(resortStatus('plus', 2, resort({}), []).availability).toBe('used-up')
  })
  it('Base pass: partial and full blackouts', () => {
    expect(resortStatus('base', 0, blackoutResort, trip)).toMatchObject({ availability: 'some-days', okDates: 1 })
    expect(resortStatus('base', 0, blackoutResort, trip.slice(0, 2)).availability).toBe('blocked')
  })
  it('Indy+ is never blacked out', () => {
    expect(resortStatus('plus', 0, blackoutResort, trip).availability).toBe('available')
  })
})
