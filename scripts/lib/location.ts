/**
 * Indy's location strings are hand-typed and inconsistent ("Chewelah, WA, USA",
 * "Kimberly, Idaho", "Hancock, ME 04442", "Neihart MT", "Mansonville, QC").
 * This turns them into a US/Canadian state/province code + country where possible.
 */

const US: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI',
  minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
  'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
  virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
}
const CA: Record<string, string> = {
  alberta: 'AB', 'british columbia': 'BC', manitoba: 'MB', 'new brunswick': 'NB', newfoundland: 'NL',
  'nova scotia': 'NS', ontario: 'ON', 'prince edward island': 'PE', quebec: 'QC', québec: 'QC',
  saskatchewan: 'SK', yukon: 'YT',
}
const US_CODES = new Set(Object.values(US))
const CA_CODES = new Set(Object.values(CA))

export interface NormalizedLocation { state?: string; country?: string }

export function normalizeLocation(location: string, area?: string): NormalizedLocation {
  const parts = location.split(',').map((s) => s.trim()).filter(Boolean)
  // A trailing "CA" or "Canada" is the country (Canada), not California.
  const canadaHint = area === 'Canada' || (parts.length >= 2 && /^(ca|canada)$/i.test(parts[parts.length - 1]))
  if (canadaHint && /^(ca|canada)$/i.test(parts[parts.length - 1] ?? '')) parts.pop()
  // Look from the end for something that identifies a state/province.
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].replace(/\b\d{5}(-\d{4})?\b/, '').trim() // US zip
    const words = p.split(/\s+/)
    const candidates = [p, words[words.length - 1], words[0]]
    for (const c of candidates) {
      if (!c) continue
      const up = c.toUpperCase()
      const low = c.toLowerCase()
      if (canadaHint) {
        if (CA_CODES.has(up) && c.length === 2) return { state: up, country: 'Canada' }
        if (CA[low]) return { state: CA[low], country: 'Canada' }
        continue
      }
      if (US_CODES.has(up) && c.length === 2) return { state: up, country: 'USA' }
      if (CA_CODES.has(up) && c.length === 2) return { state: up, country: 'Canada' }
      if (US[low]) return { state: US[low], country: 'USA' }
      if (CA[low]) return { state: CA[low], country: 'Canada' }
    }
  }
  const last = parts[parts.length - 1]
  if (canadaHint) return { country: 'Canada' }
  if (area === 'Japan') return { country: 'Japan' }
  if (last && /^[A-Za-z][A-Za-z .-]+$/.test(last) && !/border/i.test(last)) {
    const map: Record<string, string> = { usa: 'USA', ca: 'Canada', canada: 'Canada', czechia: 'Czechia', scotland: 'United Kingdom' }
    return { country: map[last.toLowerCase()] ?? last }
  }
  return {}
}
