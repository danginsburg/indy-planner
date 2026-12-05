/**
 * Address search via Photon (komoot), a free OpenStreetMap geocoder that
 * allows search-as-you-type. Falls back to Nominatim if Photon is down.
 */

export interface Place { label: string; detail?: string; lat: number; lon: number }

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: Record<string, string | undefined>
}

function photonLabel(p: PhotonFeature['properties']): { label: string; detail?: string } {
  const street = [p.housenumber, p.street].filter(Boolean).join(' ')
  const label = p.name && p.name !== p.city ? p.name : street || p.city || p.county || p.state || 'Unnamed place'
  const detail = [label === street ? undefined : street, p.city !== label ? p.city : undefined, p.state, p.country === 'United States' ? undefined : p.country]
    .filter(Boolean)
    .join(', ')
  return { label, detail: detail || undefined }
}

export async function searchPlaces(q: string, signal?: AbortSignal, near?: { lat: number; lon: number }): Promise<Place[]> {
  const params = new URLSearchParams({ q, limit: '6', lang: 'en' })
  if (near) { params.set('lat', String(near.lat)); params.set('lon', String(near.lon)) }
  try {
    const res = await fetch(`https://photon.komoot.io/api/?${params}`, { signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { features: PhotonFeature[] }
    return json.features.map((f) => ({
      ...photonLabel(f.properties),
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
    }))
  } catch (e) {
    if (signal?.aborted) throw e
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: 'json', limit: '5' })}`, { signal })
    const json = (await res.json()) as { display_name: string; lat: string; lon: string }[]
    return json.map((r) => {
      const [label, ...rest] = r.display_name.split(', ')
      return { label, detail: rest.slice(0, 3).join(', '), lat: Number(r.lat), lon: Number(r.lon) }
    })
  }
}

/** Turns coordinates (e.g. from "use my location") into a short label. */
export async function reverseGeocode(lat: number, lon: number): Promise<string> {
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&lang=en`)
    const json = (await res.json()) as { features: PhotonFeature[] }
    const p = json.features[0]?.properties
    if (p) return [p.city || p.name, p.state].filter(Boolean).join(', ')
  } catch { /* fall through */ }
  return `${lat.toFixed(3)}, ${lon.toFixed(3)}`
}
