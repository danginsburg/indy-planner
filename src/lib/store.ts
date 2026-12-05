/**
 * App state saved in the browser (localStorage). Nothing is sent to a server.
 * Bump STORAGE_KEY's version and add a migration if the shape changes.
 */
import { useEffect, useState } from 'react'
import type { ISODate } from './dates'
import type { PassType } from './passes'

export interface Home { label: string; lat: number; lon: number }

export type TypeFilter = 'all' | 'alpine' | 'xc'

export interface SavedState {
  version: 2
  home: Home | null
  pass: PassType
  /** Days redeemed this season, by resort id. */
  used: Record<number, number>
  /** Only used for passes with blackouts. */
  trip: { start: ISODate | null; end: ISODate | null }
  filters: { maxDriveHours: number | null; type: TypeFilter; hideUnavailable: boolean }
}

const STORAGE_KEY = 'indy-planner:state:v2'
const OLD_KEY = 'indy-planner:state:v1'

export const DEFAULT_MAX_DRIVE = 2.5

export function defaultState(): SavedState {
  return {
    version: 2,
    home: null,
    pass: 'plus',
    used: {},
    trip: { start: null, end: null },
    filters: { maxDriveHours: DEFAULT_MAX_DRIVE, type: 'all', hideUnavailable: false },
  }
}

const PASSES: PassType[] = ['plus', 'base', 'xc']

/** Accepts saved/imported JSON (v2, or the old multi-person v1) and fills in anything missing. */
export function validateState(x: unknown): SavedState {
  const d = defaultState()
  if (!x || typeof x !== 'object') return d
  const s = x as Record<string, unknown> & Partial<SavedState>

  // v1 had a list of travelers; keep the first person's pass and days.
  if (Array.isArray(s.travelers) && s.travelers.length) {
    const t = s.travelers[0] as { pass?: string; used?: Record<number, number> }
    const pass = (t.pass ?? 'plus').replace('-addon', '') as PassType
    return validateState({ ...s, travelers: undefined, pass, used: t.used ?? {}, filters: undefined })
  }

  const used: Record<number, number> = {}
  for (const [k, v] of Object.entries(s.used ?? {})) if (typeof v === 'number' && v > 0) used[Number(k)] = v

  return {
    version: 2,
    home: s.home && typeof s.home.lat === 'number' ? s.home : null,
    pass: PASSES.includes(s.pass as PassType) ? (s.pass as PassType) : d.pass,
    used,
    trip: { start: s.trip?.start ?? null, end: s.trip?.end ?? null },
    filters: { ...d.filters, ...(s.filters ?? {}) },
  }
}

export function loadState(): SavedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_KEY)
    return raw ? validateState(JSON.parse(raw)) : defaultState()
  } catch {
    return defaultState()
  }
}

export function usePersistentState(): [SavedState, React.Dispatch<React.SetStateAction<SavedState>>] {
  const [state, setState] = useState<SavedState>(loadState)
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch { /* ignore */ }
  }, [state])
  return [state, setState]
}

export function exportState(state: SavedState) {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `indy-planner-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}
