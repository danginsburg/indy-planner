import * as maplibregl from 'maplibre-gl'
import { type GeoJSONSource, type LngLatBoundsLike, type MapLayerMouseEvent } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
// MapLibre runs tile parsing in a web worker; hand Vite's URL for it to MapLibre.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef } from 'react'
import { fmtDuration, fmtDurationShort } from '../lib/format'
import { ACCENT, AVAILABILITY_COLOR } from '../lib/colors'
import { AVAILABILITY_LABEL } from '../lib/passes'
import type { Home } from '../lib/store'
import type { Row } from '../App'

maplibregl.setWorkerUrl(workerUrl)

const STYLE = 'https://tiles.openfreemap.org/styles/dark'

interface Props {
  rows: Row[]
  home: Home | null
  selectedId: number | null
  hoveredId: number | null
  route: GeoJSON.LineString | null
  /** Changing this value re-fits the map to the current results. */
  fitKey: string
  onSelect: (id: number | null) => void
  onHover: (id: number | null) => void
}

const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

export function MapView({ rows, home, selectedId, hoveredId, route, fitKey, onSelect, onHover }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const readyRef = useRef(false)
  const popupRef = useRef<maplibregl.Popup | null>(null)
  const pendingFit = useRef(false)
  const fitRef = useRef<() => void>(() => {})
  const latest = useRef({ rows, home, selectedId, hoveredId, route, onSelect, onHover })
  latest.current = { rows, home, selectedId, hoveredId, route, onSelect, onHover }

  // ---- create the map once ----
  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style: STYLE,
      center: [-98, 44],
      zoom: 3.2,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    })
    map.touchZoomRotate.disableRotation()
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    mapRef.current = map
    popupRef.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'map-tip' })

    map.on('load', () => {
      map.addSource('lines', { type: 'geojson', data: empty })
      map.addSource('route', { type: 'geojson', data: empty })
      map.addSource('resorts', { type: 'geojson', data: empty, promoteId: 'id' })
      map.addSource('home', { type: 'geojson', data: empty })

      map.addLayer({
        id: 'lines',
        type: 'line',
        source: 'lines',
        layout: { 'line-cap': 'round' },
        paint: {
          // Neutral silver: lines are connections, not a status (colors on dots carry status).
          'line-color': '#e4e4e7',
          'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 2.5, 1],
          'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.95, ['interpolate', ['linear'], ['get', 'mins'], 0, 0.45, 300, 0.12]],
        },
      })
      map.addLayer({
        id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0a0a0a', 'line-width': 7 },
      })
      map.addLayer({
        id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 3.5 },
      })
      map.addLayer({
        id: 'resorts',
        type: 'circle',
        source: 'resorts',
        layout: { 'circle-sort-key': ['get', 'rank'] },
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            3, ['case', ['any', ['boolean', ['feature-state', 'hover'], false], ['get', 'selected']], 8, 4.5],
            7, ['case', ['any', ['boolean', ['feature-state', 'hover'], false], ['get', 'selected']], 10, 7],
          ],
          'circle-stroke-color': ['case', ['get', 'selected'], '#ffffff', '#0a0a0a'],
          'circle-stroke-width': ['case', ['get', 'selected'], 2.5, 1.5],
          'circle-opacity': ['case', ['get', 'dim'], 0.7, 1],
        },
      })
      // Two label layers. MapLibre places the upper layer first, so every resort that
      // has room gets "name + drive time" (nearest first, via symbol-sort-key), and
      // resorts whose full label collided fall back to just the drive time.
      const labelLayout: maplibregl.SymbolLayerSpecification['layout'] = {
        'text-font': ['Noto Sans Bold'],
        'text-size': 12,
        'text-offset': [0, 1.1],
        'text-anchor': 'top',
        'symbol-sort-key': ['get', 'rank'],
        'text-optional': true,
        'text-padding': 4,
      }
      const labelPaint: maplibregl.SymbolLayerSpecification['paint'] = { 'text-color': '#f4f4f5', 'text-halo-color': 'rgba(10,10,10,0.9)', 'text-halo-width': 1.6 }
      map.addLayer({
        id: 'resort-times',
        type: 'symbol',
        source: 'resorts',
        filter: ['has', 'drive'],
        layout: { ...labelLayout, 'text-field': ['get', 'drive'] },
        paint: labelPaint,
      })
      map.addLayer({
        id: 'resort-labels',
        type: 'symbol',
        source: 'resorts',
        minzoom: 5,
        layout: {
          ...labelLayout,
          'text-field': ['case', ['has', 'drive'], ['format', ['get', 'name'], { 'font-scale': 0.85 }, '\n', {}, ['get', 'drive'], {}], ['get', 'name']],
        },
        paint: labelPaint,
      })
      map.addLayer({
        id: 'home-halo', type: 'circle', source: 'home',
        paint: { 'circle-radius': 16, 'circle-color': ACCENT, 'circle-opacity': 0.25 },
      })
      map.addLayer({
        id: 'home', type: 'circle', source: 'home',
        paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': ACCENT, 'circle-stroke-width': 3 },
      })

      // ---- interactions ----
      let hoverResort: number | null = null
      let hoverLine: number | null = null
      const setHover = (id: number | null) => {
        if (id === hoverResort) return
        if (hoverResort != null) {
          map.setFeatureState({ source: 'resorts', id: hoverResort }, { hover: false })
          if (hoverLine != null) map.setFeatureState({ source: 'lines', id: hoverLine }, { hover: false })
        }
        hoverResort = id
        hoverLine = id
        if (id != null) {
          map.setFeatureState({ source: 'resorts', id }, { hover: true })
          map.setFeatureState({ source: 'lines', id }, { hover: true })
        }
        latest.current.onHover(id)
      }
      const showTip = (e: MapLayerMouseEvent) => {
        const f = e.features?.[0]
        if (!f) return
        const id = Number(f.properties.id)
        setHover(id)
        const row = latest.current.rows.find((r) => r.resort.id === id)
        if (!row) return
        map.getCanvas().style.cursor = 'pointer'
        const coords: [number, number] = [row.resort.lon, row.resort.lat]
        popupRef.current!.setLngLat(coords).setDOMContent(tooltip(row)).addTo(map)
      }
      const hideTip = () => {
        setHover(null)
        map.getCanvas().style.cursor = ''
        popupRef.current!.remove()
      }
      for (const layer of ['resorts', 'lines']) {
        map.on('mousemove', layer, showTip)
        map.on('mouseleave', layer, hideTip)
        map.on('click', layer, (e) => {
          const f = e.features?.[0]
          if (f) latest.current.onSelect(Number(f.properties.id))
        })
      }

      readyRef.current = true
      sync()
      if (pendingFit.current) { pendingFit.current = false; fitRef.current() }
    })

    return () => {
      readyRef.current = false
      map.remove()
    }
  }, [])

  // ---- push data into the map whenever inputs change ----
  function sync() {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const { rows, home, selectedId, route } = latest.current

    const sorted = [...rows].sort((a, b) => (a.drive?.duration ?? Infinity) - (b.drive?.duration ?? Infinity))
    const rank = new Map(sorted.map((r, i) => [r.resort.id, i]))

    ;(map.getSource('resorts') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: rows.map((r) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.resort.lon, r.resort.lat] },
        properties: {
          id: r.resort.id,
          name: r.resort.name,
          color: AVAILABILITY_COLOR[r.status.availability],
          dim: r.status.availability === 'not-included' || r.status.availability === 'used-up',
          selected: r.resort.id === selectedId,
          // Selected first, then nearest: wins label collisions.
          rank: r.resort.id === selectedId ? -1 : rank.get(r.resort.id) ?? 9999,
          ...(r.drive ? { drive: fmtDurationShort(r.drive.duration) } : {}),
        },
      })),
    })

    ;(map.getSource('home') as GeoJSONSource).setData(
      home ? { type: 'Feature', geometry: { type: 'Point', coordinates: [home.lon, home.lat] }, properties: {} } : empty,
    )

    ;(map.getSource('lines') as GeoJSONSource).setData(
      home
        ? {
            type: 'FeatureCollection',
            features: rows
              .filter((r) => r.drive)
              .map((r) => ({
                type: 'Feature',
                id: r.resort.id,
                geometry: { type: 'LineString', coordinates: [[home.lon, home.lat], [r.resort.lon, r.resort.lat]] },
                properties: { id: r.resort.id, mins: r.drive!.duration / 60 },
              })),
          }
        : empty,
    )

    ;(map.getSource('route') as GeoJSONSource).setData(route ? { type: 'Feature', geometry: route, properties: {} } : empty)
  }

  useEffect(sync, [rows, home, selectedId, route])

  // Hover coming from the list highlights the dot/line.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const prev = map.querySourceFeatures('resorts').filter((f) => map.getFeatureState({ source: 'resorts', id: f.id! }).listHover)
    prev.forEach((f) => {
      map.setFeatureState({ source: 'resorts', id: f.id! }, { listHover: false, hover: false })
      map.setFeatureState({ source: 'lines', id: f.id! }, { hover: false })
    })
    if (hoveredId != null) {
      map.setFeatureState({ source: 'resorts', id: hoveredId }, { listHover: true, hover: true })
      map.setFeatureState({ source: 'lines', id: hoveredId }, { hover: true })
    }
  }, [hoveredId])

  // Fit to results when asked.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const fit = () => {
      const { rows, home } = latest.current
      const pts: [number, number][] = []
      if (home) pts.push([home.lon, home.lat])
      let chosen = rows
      if (home) {
        // With a home, frame home plus nearby results rather than the whole world.
        const withDrive = rows.filter((r) => r.drive).sort((a, b) => a.drive!.duration - b.drive!.duration)
        chosen = withDrive.length ? withDrive.slice(0, Math.max(12, Math.min(withDrive.length, 40))) : []
      } else {
        chosen = rows.filter((r) => r.resort.country === 'USA' || r.resort.country === 'Canada')
        if (!chosen.length) chosen = rows
      }
      chosen.forEach((r) => pts.push([r.resort.lon, r.resort.lat]))
      if (!pts.length) return
      const b = pts.reduce(
        (acc, p) => [[Math.min(acc[0][0], p[0]), Math.min(acc[0][1], p[1])], [Math.max(acc[1][0], p[0]), Math.max(acc[1][1], p[1])]],
        [[pts[0][0], pts[0][1]], [pts[0][0], pts[0][1]]],
      ) as LngLatBoundsLike
      map.fitBounds(b, { padding: { top: 60, bottom: 80, left: 60, right: 70 }, maxZoom: 8.5, duration: 600 })
    }
    fitRef.current = fit
    if (readyRef.current) fit()
    else pendingFit.current = true
  }, [fitKey])

  // Pan to selected resort if it's off-screen.
  useEffect(() => {
    const map = mapRef.current
    if (!map || selectedId == null) return
    const r = latest.current.rows.find((x) => x.resort.id === selectedId)
    if (!r) return
    const pt = map.project([r.resort.lon, r.resort.lat])
    const { clientWidth: w, clientHeight: h } = map.getContainer()
    if (pt.x < 40 || pt.y < 40 || pt.x > w - 40 || pt.y > h - 40) map.easeTo({ center: [r.resort.lon, r.resort.lat], duration: 500 })
  }, [selectedId])

  return <div ref={el} className="map" />
}

function tooltip(row: Row): HTMLElement {
  const div = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = row.resort.name
  const sub = document.createElement('div')
  sub.className = 'muted'
  sub.textContent = row.resort.location
  div.append(title, sub)
  if (row.drive) {
    const d = document.createElement('div')
    d.className = 'tip-drive'
    d.textContent = fmtDuration(row.drive.duration)
    div.append(d)
  }
  const s = document.createElement('div')
  s.className = 'tip-status'
  const dot = document.createElement('span')
  dot.className = 'dot'
  dot.style.background = AVAILABILITY_COLOR[row.status.availability]
  s.append(dot, ` ${AVAILABILITY_LABEL[row.status.availability]}`)
  if (row.status.allowance > 0) s.append(` · ${row.status.daysLeft} of ${row.status.allowance} days left`)
  div.append(s)
  return div
}
