import type { Availability } from './passes'

/** Tuned to read on both the dark sidebar and the dark map. */
export const AVAILABILITY_COLOR: Record<Availability, string> = {
  available: '#34d399',
  'some-days': '#fbbf24',
  blocked: '#f87171',
  'used-up': '#52525b',
  discount: '#60a5fa',
  'not-included': '#3f3f46',
}

export const ACCENT = '#ef3b36'
