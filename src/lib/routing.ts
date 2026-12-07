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
 *      from this home (or a typical ratio if there are too few nearby resorts).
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

  // Correct OSRM's slow estimates (see top of file). Valhalla is optional: if it fails we still scale.
  const exact = await valhallaNearby(home, dests.filter((d) => out[d.id]), signal).catch((e) => {
    if (signal?.aborted) throw e
    return {} as Record<number, number>
  })
  const ratios = Object.entries(exact).map(([id, t]) => t / out[Number(id)].duration).filter((x) => x > 0.3 && x < 1.5)
  const scale = ratios.length >= 3 ? Math.min(1, Math.max(0.55, median(ratios))) : DEFAULT_OSRM_SCALE
  for (const id of Object.keys(out).map(Number)) {
    out[id].duration = exact[id] ?? out[id].duration * scale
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
