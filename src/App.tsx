import { useEffect, useMemo, useRef, useState } from 'react'
import { AddressSearch } from './components/AddressSearch'
import { MapView } from './components/MapView'
import { ResortDetail } from './components/ResortDetail'
import { ResortList } from './components/ResortList'
import { AVAILABILITY_COLOR } from './lib/colors'
import { dateRange, todayISO, upcomingWeekend } from './lib/dates'
import { isUsable, PASS_TYPES, passInfo, resortStatus, type PassType, type ResortStatus } from './lib/passes'
import { driveTimes, refineDrives, route as fetchRoute, type Drive } from './lib/routing'
import { exportState, usePersistentState, validateState, type SavedState, type TypeFilter } from './lib/store'
import type { DataFile, Resort } from './types'

export interface Row {
  resort: Resort
  drive?: Drive
  status: ResortStatus
}

/** Set at build time by the deploy workflow (VITE_REPO_URL); the link is hidden when unset. */
const REPO_URL: string | undefined = import.meta.env.VITE_REPO_URL

/** Only ask the router about resorts plausibly drivable from home. */
const MAX_DRIVE_KM = 2500
const DRIVE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12]

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = ((b.lon - a.lon) * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export default function App() {
  const [data, setData] = useState<DataFile | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [state, setState] = usePersistentState()
  const [drives, setDrives] = useState<Record<number, Drive>>({})
  const [driveStatus, setDriveStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [drivesReady, setDrivesReady] = useState(0)
  const drivesRef = useRef(drives)
  drivesRef.current = drives
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [hoveredId, setHoveredId] = useState<number | null>(null)
  const [route, setRoute] = useState<GeoJSON.LineString | null>(null)
  const [fitKey, setFitKey] = useState('init')
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list')

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/resorts.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: DataFile) => setData(d))
      .catch((e) => setLoadError(String(e.message ?? e)))
  }, [])

  // ---- drive times whenever home changes ----
  const { home, pass, used, filters } = state
  useEffect(() => {
    if (!data || !home) { setDrives({}); return }
    const ctrl = new AbortController()
    const dests = data.resorts.filter((r) => haversineKm(home, r) < MAX_DRIVE_KM).map(({ id, lat, lon }) => ({ id, lat, lon }))
    setDriveStatus('loading')
    driveTimes(home, dests, ctrl.signal)
      .then((d) => { setDrives(d); setDriveStatus('idle'); setDrivesReady((n) => n + 1); setFitKey(`home:${home.lat},${home.lon}`) })
      .catch((e) => { if (!ctrl.signal.aborted) { console.error(e); setDriveStatus('error') } })
    return () => ctrl.abort()
  }, [data, home])

  // ---- then swap estimates for real route times, for resorts within the drive limit ----
  useEffect(() => {
    if (!data || !home || drivesReady === 0) return
    const ctrl = new AbortController()
    const dests = data.resorts.map(({ id, lat, lon }) => ({ id, lat, lon }))
    const maxSec = filters.maxDriveHours == null ? null : filters.maxDriveHours * 3600
    // Small delay so dragging the slider doesn't start and cancel a burst of requests.
    const t = setTimeout(() => {
      refineDrives(home, dests, drivesRef.current, maxSec, (id, drive) => setDrives((prev) => ({ ...prev, [id]: drive })), ctrl.signal)
    }, 600)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [data, home, drivesReady, filters.maxDriveHours])

  // Trip dates only matter for passes with blackouts.
  const hasBlackouts = passInfo(pass).blackouts
  const tripDates = useMemo(() => {
    const { start, end } = state.trip
    return hasBlackouts && start && end && end >= start ? dateRange(start, end) : []
  }, [hasBlackouts, state.trip])

  const allRows: Row[] = useMemo(
    () => (data?.resorts ?? []).map((resort) => ({ resort, drive: drives[resort.id], status: resortStatus(pass, used[resort.id] ?? 0, resort, tripDates) })),
    [data, drives, pass, used, tripDates],
  )

  const rows = useMemo(() => {
    const maxSec = filters.maxDriveHours != null && home ? filters.maxDriveHours * 3600 : null
    const out = allRows.filter(({ resort: r, drive, status }) => {
      if (status.availability === 'not-included') return false // e.g. alpine resorts on an XC pass
      if (filters.type === 'alpine' && !r.categories.includes('alpine')) return false
      if (filters.type === 'xc' && !r.hasXC) return false
      if (maxSec != null && (!drive || drive.duration > maxSec)) return false
      if (filters.hideUnavailable && !isUsable(status.availability)) return false
      return true
    })
    return out.sort((a, b) => {
      if (home) {
        const d = (a.drive?.duration ?? Infinity) - (b.drive?.duration ?? Infinity)
        if (d) return d
      }
      return a.resort.name.localeCompare(b.resort.name)
    })
  }, [allRows, filters, home])

  useEffect(() => {
    setFitKey(`f:${filters.type}|${filters.maxDriveHours}|${filters.hideUnavailable}|${pass}`)
  }, [filters.type, filters.maxDriveHours, filters.hideUnavailable, pass])

  const selected = selectedId != null ? allRows.find((r) => r.resort.id === selectedId) ?? null : null

  useEffect(() => {
    setRoute(null)
    if (!home || !selected?.drive) return
    const ctrl = new AbortController()
    fetchRoute(home, selected.resort, ctrl.signal).then(setRoute).catch(() => {})
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home, selected?.resort.id, selected?.drive != null])

  const select = (id: number | null) => {
    setSelectedId(id)
    if (id != null) setMobileView('list')
  }

  const setUsed = (id: number, n: number) =>
    setState((s) => {
      const next = { ...s.used }
      if (n > 0) next[id] = n
      else delete next[id]
      return { ...s, used: next }
    })

  const setFilters = (patch: Partial<SavedState['filters']>) => setState((s) => ({ ...s, filters: { ...s.filters, ...patch } }))

  // Until drive times arrive, the drive filter would wrongly show "no resorts".
  const calculating = !!home && driveStatus === 'loading'

  const totalUsed = Object.values(used).reduce((a, b) => a + b, 0)

  return (
    <div className={`app mobile-${mobileView}`}>
      <aside className="sidebar">
        <header className="brand">
          <div className="logo">
            <span className="logo-mark" aria-hidden />
            <div>
              <div className="logo-title">Indy Trip Planner</div>
              <div className="logo-sub">Unofficial</div>
            </div>
          </div>
          <label className="pass-select">
            <span className="sr-only">Your pass</span>
            <select value={pass} onChange={(e) => setState((s) => ({ ...s, pass: e.target.value as PassType }))}>
              {PASS_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        </header>

        {selected ? (
          <ResortDetail
            row={selected}
            home={home}
            pass={pass}
            used={used[selected.resort.id] ?? 0}
            onBack={() => setSelectedId(null)}
            onUsedChange={(n) => setUsed(selected.resort.id, n)}
          />
        ) : (
          <div className="scroll">
            <section className="controls">
              <AddressSearch home={home} onChange={(h) => setState((s) => ({ ...s, home: h }))} />
              {driveStatus === 'error' && <p className="hint error">Couldn’t reach the free routing service. Try again in a minute.</p>}

              {hasBlackouts && <TripDates state={state} setState={setState} />}

              <div className="control-row">
                <div className="drive-control">
                  <div className="control-label">
                    <span>Max drive</span>
                    <strong>{!home ? '—' : filters.maxDriveHours == null ? 'Any' : `${filters.maxDriveHours} h`}</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={DRIVE_STEPS.length}
                    value={filters.maxDriveHours == null ? DRIVE_STEPS.length : Math.max(0, DRIVE_STEPS.indexOf(filters.maxDriveHours))}
                    disabled={!home}
                    aria-label="Maximum drive time"
                    onChange={(e) => {
                      const i = Number(e.target.value)
                      setFilters({ maxDriveHours: i >= DRIVE_STEPS.length ? null : DRIVE_STEPS[i] })
                    }}
                  />
                </div>
              </div>

              <div className="control-row">
                {pass !== 'xc' && (
                  <div className="segmented" role="radiogroup" aria-label="Resort type">
                    {([['all', 'All'], ['alpine', 'Alpine'], ['xc', 'XC']] as [TypeFilter, string][]).map(([id, label]) => (
                      <button key={id} role="radio" aria-checked={filters.type === id} className={filters.type === id ? 'on' : ''} onClick={() => setFilters({ type: id })}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <label className="switch">
                  <input type="checkbox" checked={filters.hideUnavailable} onChange={(e) => setFilters({ hideUnavailable: e.target.checked })} />
                  <span className="switch-track" aria-hidden />
                  Hide used up
                </label>
              </div>
            </section>

            <div className="list-head">
              {data && calculating ? (
                <span className="muted">Calculating drive times…</span>
              ) : data ? (
                <>
                  <span>
                    <strong>{rows.length}</strong> resorts{home && filters.maxDriveHours != null ? ` within ${filters.maxDriveHours} h` : ''}
                  </span>
                  {totalUsed > 0 && <span className="muted">{totalUsed} day{totalUsed === 1 ? '' : 's'} used</span>}
                </>
              ) : (
                <span className="muted">{loadError ? `Couldn’t load resorts: ${loadError}` : 'Loading resorts…'}</span>
              )}
            </div>
            {!home && data && <p className="empty">Enter where you’re starting from to see drive times.</p>}
            {data && !calculating && (
              <ResortList
                rows={rows}
                hasHome={!!home}
                hoveredId={hoveredId}
                used={used}
                onHover={setHoveredId}
                onSelect={select}
                onUsedChange={setUsed}
              />
            )}

            <Footer data={data} state={state} setState={setState} />
          </div>
        )}
      </aside>

      <main className="map-wrap">
        <MapView
          rows={rows}
          home={home}
          selectedId={selectedId}
          hoveredId={hoveredId}
          route={route}
          fitKey={fitKey}
          onSelect={select}
          onHover={setHoveredId}
        />
        <Legend showBlackouts={hasBlackouts && tripDates.length > 0} />
      </main>

      <nav className="mobile-toggle">
        <button className={mobileView === 'list' ? 'on' : ''} onClick={() => setMobileView('list')}>List</button>
        <button className={mobileView === 'map' ? 'on' : ''} onClick={() => setMobileView('map')}>Map</button>
      </nav>
    </div>
  )
}

function TripDates({ state, setState }: { state: SavedState; setState: React.Dispatch<React.SetStateAction<SavedState>> }) {
  const { start, end } = state.trip
  const today = todayISO()
  const setTrip = (s: string | null, e: string | null) => setState((st) => ({ ...st, trip: { start: s, end: e } }))
  return (
    <div className="trip">
      <div className="control-label"><span>Trip dates</span><span className="muted">Base pass blackouts</span></div>
      <div className="date-row">
        <input type="date" aria-label="First day" value={start ?? ''} onChange={(e) => {
          const s = e.target.value || null
          setTrip(s, s && (!end || end < s) ? s : end)
        }} />
        <span className="muted">→</span>
        <input type="date" aria-label="Last day" value={end ?? ''} min={start ?? undefined} onChange={(e) => setTrip(start, e.target.value || null)} />
      </div>
      <div className="quick">
        <button onClick={() => setTrip(...upcomingWeekend(today))}>This weekend</button>
        <button onClick={() => setTrip(...upcomingWeekend(today, 1))}>Next weekend</button>
        {(start || end) && <button onClick={() => setTrip(null, null)}>Clear</button>}
      </div>
    </div>
  )
}

function Footer({ data, state, setState }: { data: DataFile | null; state: SavedState; setState: React.Dispatch<React.SetStateAction<SavedState>> }) {
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <footer className="footer">
      <p>
        Unofficial and AI-built, for information only. Not affiliated with Indy Pass. Verify blackouts, reservations, and road conditions before you go.
        {data && <> {data.season} data from indyskipass.com, updated {new Date(data.generatedAt).toLocaleDateString()}.</>}
      </p>
      <p>
        Your days are saved in this browser.{' '}
        <button className="link" onClick={() => exportState(state)}>Back up</button> ·{' '}
        <button className="link" onClick={() => fileRef.current?.click()}>Restore</button>
        {REPO_URL && <> · <a href={REPO_URL} target="_blank" rel="noreferrer">Source code</a></>}
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0]
            if (!f) return
            try { setState(validateState(JSON.parse(await f.text()))) } catch { alert('That file isn’t a planner backup.') }
          }}
        />
      </p>
    </footer>
  )
}

function Legend({ showBlackouts }: { showBlackouts: boolean }) {
  const items: [string, string][] = [
    [AVAILABILITY_COLOR.available, 'Days left'],
    ...(showBlackouts ? ([[AVAILABILITY_COLOR['some-days'], 'Some days blacked out'], [AVAILABILITY_COLOR.blocked, 'Blacked out']] as [string, string][]) : []),
    [AVAILABILITY_COLOR['used-up'], 'Used up'],
    [AVAILABILITY_COLOR.discount, 'Discount only'],
  ]
  return (
    <div className="legend">
      {items.map(([c, l]) => <span key={l}><span className="dot" style={{ background: c }} />{l}</span>)}
    </div>
  )
}
