/**
 * Drive times via free public routing servers (OpenStreetMap data, no API key).
 *
 * OSRM returns times to every resort in one "table" request, but its public car
 * profile is slow: typically 20-40% longer than Google Maps, worst on rural roads.
 * Valhalla is much closer to real-world times, but its free matrix only accepts
 * trips under 150 km. So we:
 *   1. get OSRM times to every resort,
 *   2. get Valhalla times to the nearby resorts and use those as-is,
 *   3. scale the remaining OSRM times by the median Valhalla/OSRM ratio seen
 *      from this home (or a typical ratio if there are too few nearby resorts),
 *   4. then, in the background, replace estimates for resorts the user can
 *      actually see with real Valhalla routes, one at a time (`refineDrives`).
 *
 * Results are cached in localStorage per home location, so each visitor makes
 * ~1 request per address. Please keep it that way: these servers are run by
 * volunteers (FOSSGIS / Project OSRM) and have fair-use policies.
 */

export interface Drive {
  /** seconds */
  duration: number
  /** meters */
  distance: number
  /** true when the time is a real route time, false when it's a scaled OSRM estimate */
  exact?: boolean
}

export interface LatLon { lat: number; lon: number }

const SERVERS = [
  'https://routing.openstreetmap.de/routed-car',
  'https://router.project-osrm.org',
]

const CACHE_PREFIX = 'indy-planner:drive:v2:'
const CACHE_DAYS = 30

const cacheKey = (home: LatLon) => `${CACHE_PREFIX}${home.lat.toFixed(4)},${home.lon.toFixed(4)}`

const coord = (p: LatLon) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`

async function fetchJSON<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json() as Promise<T>
}

async function tryServers<T>(path: (base: string) => string, signal?: AbortSignal): Promise<T> {
  let lastErr: unknown
  for (const base of SERVERS) {
    try {
      return await fetchJSON<T>(path(base), signal)
    } catch (e) {
      if (signal?.aborted) throw e
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Routing failed')
}

const VALHALLA = 'https://valhalla1.openstreetmap.de'
/** Valhalla's matrix rejects any path over 150 km, so only ask for resorts this close (straight line). */
const VALHALLA_RADII_KM = [95, 80, 65]
/** Median Valhalla/OSRM ratio across sample trips in six regions; used when we can't measure it locally. */
const DEFAULT_OSRM_SCALE = 0.82

function straightKm(a: LatLon, b: LatLon): number {
  const k = Math.PI / 180
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k)
  const y = (b.lat - a.lat) * k
  return 6371 * Math.hypot(x, y)
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Valhalla drive times (seconds) to nearby destinations; empty if the server can't help. */
async function valhallaNearby(
  home: LatLon,
  dests: { id: number; lat: number; lon: number }[],
  signal?: AbortSignal,
): Promise<Record<number, number>> {
  for (const radius of VALHALLA_RADII_KM) {
    const near = dests.filter((d) => straightKm(home, d) <= radius)
    if (near.length === 0) return {}
    const q = {
      sources: [{ lat: home.lat, lon: home.lon }],
      targets: near.map((d) => ({ lat: d.lat, lon: d.lon })),
      costing: 'auto',
    }
    try {
      // GET with ?json= avoids a CORS preflight.
      const r = await fetchJSON<{ sources_to_targets: { time: number | null }[][] }>(
        `${VALHALLA}/sources_to_targets?json=${encodeURIComponent(JSON.stringify(q))}`,
        signal,
      )
      const out: Record<number, number> = {}
      near.forEach((d, j) => {
        const t = r.sources_to_targets[0][j]?.time
        if (t != null) out[d.id] = t
      })
      return out
    } catch (e) {
      if (signal?.aborted) throw e
      // Most likely a winding road pushed a path past 150 km: retry with a smaller radius.
    }
  }
  return {}
}

/**
 * Drive times from `home` to each destination. Returns a map keyed by
 * destination id; destinations with no road route are omitted.
 */
export async function driveTimes(
  home: LatLon,
  dests: { id: number; lat: number; lon: number }[],
  signal?: AbortSignal,
): Promise<Record<number, Drive>> {
  const cached = readCache(home)
  const wanted = dests.map((d) => d.id).sort((a, b) => a - b).join(',')
  if (cached && cached.ids.join(',') === wanted) return cached.data

  const out: Record<number, Drive> = {}
  // OSRM servers accept long URLs, but keep batches modest to be polite and safe.
  const BATCH = 200
  for (let i = 0; i < dests.length; i += BATCH) {
    const batch = dests.slice(i, i + BATCH)
    const coords = [home, ...batch].map(coord).join(';')
    const r = await tryServers<{ code: string; durations: (number | null)[][]; distances: (number | null)[][] }>(
      (base) => `${base}/table/v1/driving/${coords}?sources=0&annotations=duration,distance`,
      signal,
    )
    if (r.code !== 'Ok') throw new Error(`Routing error: ${r.code}`)
    batch.forEach((d, j) => {
      const duration = r.durations[0][j + 1]
      const distance = r.distances[0][j + 1]
      // OSRM snaps to the nearest road; a huge distance for a short trip means "no real route".
      if (duration != null && distance != null) out[d.id] = { duration, distance }
    })
  }

  // Correct OSRM's slow estimates (see top of file). Valhalla is optional: if it fails we still scale.
  const exact = await valhallaNearby(home, dests.filter((d) => out[d.id]), signal).catch((e) => {
    if (signal?.aborted) throw e
    return {} as Record<number, number>
  })
  const ratios = Object.entries(exact).map(([id, t]) => t / out[Number(id)].duration).filter((x) => x > 0.3 && x < 1.5)
  const scale = ratios.length >= 3 ? Math.min(1, Math.max(0.55, median(ratios))) : DEFAULT_OSRM_SCALE
  for (const id of Object.keys(out).map(Number)) {
    if (exact[id] != null) out[id] = { ...out[id], duration: exact[id], exact: true }
    else out[id].duration *= scale
  }

  writeCache(home, { at: Date.now(), ids: dests.map((d) => d.id).sort((a, b) => a - b), data: out })
  return out
}

interface CacheEntry { at: number; ids: number[]; data: Record<number, Drive> }

function readCache(home: LatLon): CacheEntry | null {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(home)) ?? 'null') as CacheEntry | null
    return c && Date.now() - c.at < CACHE_DAYS * 864e5 ? c : null
  } catch { return null }
}

function writeCache(home: LatLon, entry: CacheEntry) {
  try { localStorage.setItem(cacheKey(home), JSON.stringify(entry)) } catch { /* storage full; fine */ }
}

/** Spacing between background route requests, to stay well inside the free server's fair-use limits. */
const REFINE_GAP_MS = 1100
/** Estimates can be off by ~25% either way, so also refine resorts estimated a bit beyond the limit. */
const REFINE_MARGIN = 1.3
const REFINE_MAX = 60

/**
 * Replace scaled estimates with real Valhalla route times for resorts within
 * `maxSec` (null = the nearest REFINE_MAX), nearest first. Calls `onUpdate` as
 * each one arrives and saves it to the cache. Stops quietly on errors or abort.
 */
export async function refineDrives(
  home: LatLon,
  dests: { id: number; lat: number; lon: number }[],
  drives: Record<number, Drive>,
  maxSec: number | null,
  onUpdate: (id: number, drive: Drive) => void,
  signal: AbortSignal,
): Promise<void> {
  const todo = dests
    .filter((d) => drives[d.id] && !drives[d.id].exact && (maxSec == null || drives[d.id].duration <= maxSec * REFINE_MARGIN))
    .sort((a, b) => drives[a.id].duration - drives[b.id].duration)
    .slice(0, REFINE_MAX)
  for (const d of todo) {
    if (signal.aborted) return
    const q = { locations: [{ lat: home.lat, lon: home.lon }, { lat: d.lat, lon: d.lon }], costing: 'auto', directions_type: 'none' }
    try {
      const r = await fetchJSON<{ trip?: { summary: { time: number; length: number } } }>(
        `${VALHALLA}/route?json=${encodeURIComponent(JSON.stringify(q))}`,
        signal,
      )
      if (r.trip) {
        const drive: Drive = { duration: r.trip.summary.time, distance: r.trip.summary.length * 1000, exact: true }
        onUpdate(d.id, drive)
        const c = readCache(home)
        if (c) { c.data[d.id] = drive; writeCache(home, c) }
      }
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof Error && /HTTP (429|5\d\d)/.test(e.message)) return // server busy: keep the estimates
    }
    await new Promise((res) => setTimeout(res, REFINE_GAP_MS))
  }
}

/** Full route geometry for drawing one selected drive on the map. */
export async function route(from: LatLon, to: LatLon, signal?: AbortSignal): Promise<GeoJSON.LineString | null> {
  const r = await tryServers<{ code: string; routes: { geometry: GeoJSON.LineString }[] }>(
    (base) => `${base}/route/v1/driving/${coord(from)};${coord(to)}?overview=simplified&geometries=geojson`,
    signal,
  )
  return r.code === 'Ok' && r.routes[0] ? r.routes[0].geometry : null
}

export function googleMapsDirections(from: LatLon | null, to: LatLon): string {
  const p = new URLSearchParams({ api: '1', destination: `${to.lat},${to.lon}`, travelmode: 'driving' })
  if (from) p.set('origin', `${from.lat},${from.lon}`)
  return `https://www.google.com/maps/dir/?${p}`
}
