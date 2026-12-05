/**
 * Drive times via free public OSRM servers (OpenStreetMap data, no API key).
 * One "table" request returns drive times from home to every resort at once.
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
}

export interface LatLon { lat: number; lon: number }

const SERVERS = [
  'https://routing.openstreetmap.de/routed-car',
  'https://router.project-osrm.org',
]

const CACHE_PREFIX = 'indy-planner:drive:v1:'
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

/**
 * Drive times from `home` to each destination. Returns a map keyed by
 * destination id; destinations with no road route are omitted.
 */
export async function driveTimes(
  home: LatLon,
  dests: { id: number; lat: number; lon: number }[],
  signal?: AbortSignal,
): Promise<Record<number, Drive>> {
  const key = cacheKey(home)
  try {
    const cached = JSON.parse(localStorage.getItem(key) ?? 'null') as { at: number; ids: number[]; data: Record<number, Drive> } | null
    const wanted = dests.map((d) => d.id).sort((a, b) => a - b).join(',')
    if (cached && Date.now() - cached.at < CACHE_DAYS * 864e5 && cached.ids.join(',') === wanted) return cached.data
  } catch { /* ignore bad cache */ }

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

  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), ids: dests.map((d) => d.id).sort((a, b) => a - b), data: out }))
  } catch { /* storage full; fine */ }
  return out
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
