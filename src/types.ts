/** Shape of public/data/resorts.json, produced by scripts/update-data.ts. */

export type Category = 'alpine' | 'xc' | 'cat-heli' | 'destination' | 'learn-to-turn'

export interface ResortStats {
  vertical?: number // ft
  summit?: number // ft
  base?: number // ft
  trails?: number
  lifts?: number
  acres?: number
  snowfallAvg?: number // inches
  night?: boolean
  terrainParks?: boolean
  beginnerPct?: number
  intermediatePct?: number
  advancedPct?: number
  xcTrails?: number
  xcKm?: number
  dogFriendly?: boolean
  snowshoeing?: boolean
}

export interface Blackout {
  /** ISO dates (YYYY-MM-DD) blacked out for Base / Base Add-On passes. */
  dates: string[]
  periods: string[]
  partialPeriods: string[]
  note?: string
  needsReview: boolean
  closed: boolean
}

export interface Resort {
  id: number
  slug: string
  name: string
  /** Indy Pass resort page. */
  url: string
  website?: string
  /** "Chewelah, WA, USA" */
  location: string
  city?: string
  state?: string
  country?: string
  /** Indy's region label, e.g. "West", "Northeast", "Japan". */
  area?: string
  lat: number
  lon: number
  categories: Category[]
  /** Card tag, e.g. "Alpine + Cross Country". */
  typeLabel: string
  isAllied: boolean
  isXCOnly: boolean
  hasXC: boolean
  stats: ResortStats
  blackout?: Blackout
  /** If set, Indy redemptions (any pass type) are only accepted on these ISO dates. */
  restrictedTo?: string[]
  reservation?: { kind: 'required' | 'voluntary'; note?: string; url?: string }
}

export interface DataFile {
  generatedAt: string
  /** e.g. "26/27" */
  season: string
  seasonStartYear: number
  sources: { resorts: string; blackouts: string }
  /** Standard blackout periods (for the legend). */
  blackoutPeriods: { label: string; start: string; end: string; weekdays?: number[] }[]
  resorts: Resort[]
}
