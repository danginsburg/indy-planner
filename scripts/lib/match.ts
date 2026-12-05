/**
 * Matches free-typed resort names (blackout sheet, reservation list) to resorts
 * from the Indy listing. Names differ a lot ("49° North Mountain Resort, WA" vs
 * "49 Degrees North"), so we normalize, compare tokens, and use the state as a
 * tie-breaker. data/overrides.json can pin matches that the heuristic misses.
 */

const STOP = new Set([
  'ski', 'area', 'resort', 'resorts', 'mountain', 'mountains', 'mt', 'mount', 'the', 'and', 'of',
  'recreation', 'park', 'center', 'centre', 'hill', 'hills', 'allied', 'partner', 'parter', 'resort',
  'trails', 'nordic', 'club', 'bergbahnen', 'ag', 'station', 'de', 'la', 'le', 'basin', 'valley', 'peak',
])

const US_CA = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY',
  'AB','BC','MB','NB','NL','NS','ON','PE','QC','SK','YT','NT','NU',
])

export interface Candidate { id: number; name: string; state?: string }

export function splitNameState(raw: string): { name: string; state?: string } {
  let s = raw.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/,\s*$/, '')
  const m = s.match(/^(.*),\s*([A-Za-z]{2})\s*$/)
  if (m && US_CA.has(m[2].toUpperCase())) return { name: m[1].trim(), state: m[2].toUpperCase() }
  s = s.replace(/,.*$/, '')
  return { name: s }
}

export function tokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/°/g, ' degrees ')
    .replace(/\bst\.?\b/g, 'saint')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t && !STOP.has(t))
}

/** Scores how well `a` matches `b` (0..1): token overlap with a little fuzz for typos/plurals. */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const eq = (x: string, y: string) => x === y || (x.length > 3 && y.length > 3 && (x.startsWith(y) || y.startsWith(x)))
  let hits = 0
  for (const t of a) if (b.some((u) => eq(t, u))) hits++
  return hits / Math.max(a.length, b.length)
}

export function bestMatch(raw: string, candidates: Candidate[]): { id: number; score: number } | null {
  const { name, state } = splitNameState(raw)
  const ta = tokens(name)
  let best: { id: number; score: number } | null = null
  for (const c of candidates) {
    let score = similarity(ta, tokens(c.name))
    if (score === 0) continue
    if (state && c.state) score += state === c.state ? 0.25 : -0.5
    if (!best || score > best.score) best = { id: c.id, score }
  }
  return best && best.score >= 0.5 ? best : null
}
