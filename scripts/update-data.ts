/**
 * Builds public/data/resorts.json from Indy Pass's public website.
 *
 *   npm run data            # uses a 6-day page cache in .cache/
 *   npm run data -- --fresh # ignore the cache
 *
 * Sources (all public, no login):
 *   - https://www.indyskipass.com/our-resorts          resort list + coordinates + type tags
 *   - https://www.indyskipass.com/our-resorts/<slug>   region, website, mountain stats
 *   - https://www.indyskipass.com/blackout-dates-reservations
 *       -> published Google Sheet (CSV) of blackout dates, plus reservation lists
 *
 * Manual fixes live in data/overrides.json (see README).
 */
import * as cheerio from 'cheerio'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Blackout, Category, DataFile, Resort, ResortStats } from '../src/types'
import { parseColumnHeader, parseCSV, parseRow, type BlackoutColumn } from './lib/blackout-parse'
import { normalizeLocation } from './lib/location'
import { bestMatch, splitNameState, type Candidate } from './lib/match'

const BASE = 'https://www.indyskipass.com'
const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE = path.join(ROOT, '.cache')
const OUT = path.join(ROOT, 'public/data/resorts.json')
const OVERRIDES = path.join(ROOT, 'data/overrides.json')
const UA = 'indy-planner data updater (open-source trip planner; weekly refresh)'
const FRESH = process.argv.includes('--fresh')
const CACHE_MS = 6 * 24 * 3600 * 1000

interface Overrides {
  /** Sheet/reservation name -> resort id, for names the matcher gets wrong. */
  nameMatches?: Record<string, number | null>
  /** Resort id -> blackout replacement (merged over parsed result). */
  blackouts?: Record<string, Partial<Blackout>>
  /** Resort id -> field overrides on the resort itself. */
  resorts?: Record<string, Partial<Resort>>
}

// ---------------- fetching ----------------

async function get(url: string, cacheName?: string): Promise<string> {
  const file = cacheName ? path.join(CACHE, cacheName) : undefined
  if (file && !FRESH) {
    try {
      const st = await stat(file)
      if (Date.now() - st.mtimeMs < CACHE_MS) return await readFile(file, 'utf8')
    } catch { /* not cached */ }
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      if (file) {
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, text)
      }
      return text
    } catch (e) {
      if (attempt >= 3) throw new Error(`GET ${url} failed: ${(e as Error).message}`)
      await sleep(1500 * attempt)
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}

// ---------------- parsing helpers ----------------

const num = (s?: string) => {
  if (!s) return undefined
  const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : undefined
}
const yesNo = (s?: string) => {
  const t = s?.trim().toLowerCase()
  return t === 'yes' ? true : t === 'no' ? false : undefined
}
const clean = (s?: string) => s?.replace(/\s+/g, ' ').trim() || undefined

const CATEGORY_BY_LABEL: [RegExp, Category][] = [
  [/^alpine$/i, 'alpine'],
  [/cross country/i, 'xc'],
  [/cat|heli/i, 'cat-heli'],
  [/destination/i, 'destination'],
  [/learn to turn/i, 'learn-to-turn'],
]

function parseListing(html: string) {
  const $ = cheerio.load(html)
  const termToCat = new Map<string, Category>()
  $('select#category option').each((_, o) => {
    const v = $(o).attr('value') ?? ''
    const label = $(o).text().trim()
    const cat = CATEGORY_BY_LABEL.find(([re]) => re.test(label))?.[1]
    if (v.startsWith('.term-') && cat) termToCat.set(v.slice(1), cat)
    else if (v.startsWith('.term-')) console.warn(`  ! unknown category "${label}" (${v}) — add it to CATEGORY_BY_LABEL`)
  })

  const resorts: Resort[] = []
  $('a.node--type-resort[data-location]').each((_, el) => {
    const a = $(el)
    const loc = a.attr('data-location')!.match(/POINT \(([-\d.]+) ([-\d.]+)\)/)
    if (!loc) return
    const href = a.attr('href') ?? ''
    const classes = (a.attr('class') ?? '').split(/\s+/)
    const categories = [...new Set(classes.map((c) => termToCat.get(c)).filter(Boolean) as Category[])]
    const location = clean(a.find('.location').first().text()) ?? ''
    const parts = location.split(',').map((s) => s.trim())
    const stat = (label: string) => {
      let v: string | undefined
      a.find('.cardList li').each((_, li) => {
        if ($(li).find('.label').text().trim().toLowerCase() === label) v = $(li).find('.value').text().trim()
      })
      return v
    }
    const stats: ResortStats = {
      vertical: num(stat('vertical')),
      trails: num(stat('trails')),
      lifts: num(stat('lifts')),
      night: yesNo(stat('night')),
      terrainParks: yesNo(stat('t-parks')),
    }
    resorts.push({
      id: Number(a.attr('data-id')),
      slug: href.split('/').pop() ?? '',
      name: clean(a.find('.cardTitle .label').first().text()) ?? '',
      url: BASE + href,
      location,
      city: parts.length >= 2 ? parts[0] : undefined,
      lat: Number(loc[2]),
      lon: Number(loc[1]),
      categories,
      typeLabel: clean(a.find('.tag').first().text()) ?? '',
      isAllied: a.attr('data-isallied') === 'true',
      isXCOnly: a.attr('data-isxconly') === 'true',
      hasXC: a.attr('data-isnordic') === 'true' || a.attr('data-isxconly') === 'true' || categories.includes('xc'),
      stats,
    })
  })
  return resorts
}

function parseDetail(html: string, r: Resort) {
  const $ = cheerio.load(html)
  r.area = clean($('.hero .tag-subtitle').first().text())
  Object.assign(r, normalizeLocation(r.location, r.area))
  const site = $('a.button-inverted')
    .filter((_, a) => /resort website/i.test($(a).text()))
    .attr('href')
  if (site && /^https?:/.test(site)) r.website = site

  const field = (name: string, scope = $.root()) => {
    const el = scope.find(`.field--name-field-${name}`).first()
    return el.length ? (el.attr('content') ?? el.text()) : undefined
  }
  // Alpine and XC sections each have their own block; find them by heading.
  let alpine = $.root()
  let xc: ReturnType<typeof $.root> | undefined
  $('.row.details').each((_, sec) => {
    const h = $(sec).find('h2').first().text().trim().toLowerCase()
    if (h.startsWith('alpine')) alpine = $(sec) as never
    if (h.startsWith('cross')) xc = $(sec) as never
  })
  const tag = (cls: string) => num($(`.elevation__tag--${cls}`).first().text())
  const s = r.stats
  s.vertical ??= tag('vertical')
  s.summit = tag('summit')
  s.base = tag('base')
  s.acres = num(field('acres', alpine))
  s.trails ??= num(field('trails', alpine))
  s.lifts ??= num(field('lifts', alpine))
  s.snowfallAvg = num($('.label.average span').first().text())
  s.beginnerPct = num(field('beginner', alpine))
  s.intermediatePct = num(field('intermediate', alpine))
  s.advancedPct = num(field('advanced', alpine))
  if (xc) {
    s.xcTrails = num(field('trails-xc', xc))
    s.xcKm = num(field('trail-length', xc))
    s.dogFriendly = yesNo(field('dog-friendly', xc))
    s.snowshoeing = yesNo(field('snowshoeing', xc))
  }
  for (const k of Object.keys(s) as (keyof ResortStats)[]) if (s[k] === undefined) delete s[k]
}

/** Override entries may carry "_name" etc. for humans; drop those keys. */
function stripMeta<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_'))) as T
}

// ---------------- main ----------------

async function main() {
  const overrides: Overrides = JSON.parse(await readFile(OVERRIDES, 'utf8').catch(() => '{}'))

  console.log('Fetching resort list…')
  const listingUrl = `${BASE}/our-resorts`
  const resorts = parseListing(await get(listingUrl, 'our-resorts.html'))
  console.log(`  ${resorts.length} resorts`)
  if (resorts.length < 100) throw new Error('Suspiciously few resorts — page layout probably changed.')

  console.log('Fetching resort detail pages…')
  let done = 0
  await mapLimit(resorts, 4, async (r) => {
    try {
      parseDetail(await get(r.url, `resorts/${r.slug}.html`), r)
    } catch (e) {
      console.warn(`  ! ${r.name}: ${(e as Error).message}`)
    }
    if (++done % 50 === 0) console.log(`  ${done}/${resorts.length}`)
  })

  console.log('Fetching blackout dates…')
  const boUrl = `${BASE}/blackout-dates-reservations`
  const boHtml = await get(boUrl, 'blackouts.html')
  const $ = cheerio.load(boHtml)
  const seasonMatch = $.root().text().match(/(\d{2})\/(\d{2})\s+Blackout Dates/)
  if (!seasonMatch) throw new Error('Could not find season (e.g. "26/27 Blackout Dates") on blackout page')
  const season = `${seasonMatch[1]}/${seasonMatch[2]}`
  const seasonStartYear = 2000 + Number(seasonMatch[1])

  const sheetLink = $('a[href*="docs.google.com/spreadsheets"]').first().attr('href')
  if (!sheetLink) throw new Error('No Google Sheet link on blackout page')
  const csvUrl = sheetLink.replace(/\/pubhtml\?/, '/pub?').replace(/[&?]output=\w+/, '').replace(/&widget=\w+|&headers=\w+/g, '') + '&output=csv'
  const rows = parseCSV(await get(csvUrl, 'blackouts.csv')).filter((r) => r.some((c) => c.trim()))
  const [header, ...body] = rows

  const columns: { header: string; col: BlackoutColumn }[] = []
  let noteHeader: string | undefined
  for (const h of header.slice(1)) {
    const col = parseColumnHeader(h, seasonStartYear)
    if (col) columns.push({ header: h, col })
    else if (/additional|notes?/i.test(h)) noteHeader = h
    else console.warn(`  ! unrecognized blackout column "${h.replace(/\s+/g, ' ')}"`)
  }

  const candidates: Candidate[] = resorts.map((r) => ({ id: r.id, name: r.name, state: r.state }))
  const byId = new Map(resorts.map((r) => [r.id, r]))
  const resolveName = (raw: string) => {
    const key = raw.trim()
    if (overrides.nameMatches && key in overrides.nameMatches) return overrides.nameMatches[key] ?? null
    return bestMatch(key, candidates)?.id ?? null
  }

  const unmatched: string[] = []
  const matched: [string, number][] = []
  for (const row of body) {
    const name = row[0]?.trim()
    if (!name) continue
    const id = resolveName(name)
    if (id == null) { unmatched.push(name); continue }
    const cells = Object.fromEntries(header.map((h, i) => [h, row[i] ?? '']))
    const bo = parseRow(cells, columns, noteHeader, seasonStartYear)
    const r = byId.get(id)!
    r.blackout = bo
    matched.push([name, id])
  }

  // Reservations: two <ul>s after "Reservations" / "Voluntary Reservations" headings.
  $('h3, h4').each((_, h) => {
    const title = $(h).text().trim().toLowerCase()
    const kind = title === 'reservations' ? 'required' : title === 'voluntary reservations' ? 'voluntary' : null
    if (!kind) return
    $(h).nextAll('ul').first().find('li').each((_, li) => {
      const a = $(li).find('a').first()
      const name = clean(a.text()) ?? ''
      const note = clean($(li).text().replace(a.text(), '').replace(/^[\s\-–]+/, ''))
      const id = resolveName(name)
      if (id == null) { unmatched.push(`${name} (reservation)`); return }
      byId.get(id)!.reservation = { kind, note, url: a.attr('href') }
    })
  })

  // Overrides last.
  for (const [id, b] of Object.entries(overrides.blackouts ?? {})) {
    const r = byId.get(Number(id))
    if (!r) { console.warn(`  ! override for unknown resort id ${id}`); continue }
    r.blackout = { dates: [], periods: [], partialPeriods: [], needsReview: false, closed: false, ...r.blackout, ...stripMeta(b) }
  }
  for (const [id, patch] of Object.entries(overrides.resorts ?? {})) {
    const r = byId.get(Number(id))
    if (r) Object.assign(r, stripMeta(patch))
    else console.warn(`  ! override for unknown resort id ${id}`)
  }

  const data: DataFile = {
    generatedAt: new Date().toISOString(),
    season,
    seasonStartYear,
    sources: { resorts: listingUrl, blackouts: boUrl },
    blackoutPeriods: columns.map((c) => c.col),
    resorts: resorts.sort((a, b) => a.name.localeCompare(b.name)),
  }
  // Keep the old timestamp when nothing else changed, so unchanged data makes no git diff.
  try {
    const prev = JSON.parse(await readFile(OUT, 'utf8')) as DataFile
    if (JSON.stringify({ ...prev, generatedAt: '' }) === JSON.stringify({ ...data, generatedAt: '' })) {
      data.generatedAt = prev.generatedAt
      console.log('\nNo data changes since last run.')
    }
  } catch { /* first run */ }
  await mkdir(path.dirname(OUT), { recursive: true })
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n')

  console.log('\nBlackout sheet matches:')
  for (const [name, id] of matched) {
    const r = byId.get(id)!
    console.log(`  ${name.padEnd(45)} -> ${r.name}${r.blackout?.needsReview ? '  [needs review]' : ''}`)
  }
  const review = resorts.filter((r) => r.blackout?.needsReview)
  console.log(`\nWrote ${path.relative(ROOT, OUT)}: ${resorts.length} resorts, season ${season}, ` +
    `${resorts.filter((r) => r.blackout).length} with blackouts, ${review.length} needing review, ` +
    `${resorts.filter((r) => r.reservation).length} with reservations.`)
  if (unmatched.length) {
    console.log(`\n${unmatched.length} names could not be matched — add them to data/overrides.json "nameMatches":`)
    for (const n of unmatched) console.log(`  ${JSON.stringify(n)}  (looks like: ${JSON.stringify(splitNameState(n))})`)
    if (process.argv.includes('--strict')) process.exit(1)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
