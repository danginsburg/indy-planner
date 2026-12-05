import { useEffect, useRef, useState } from 'react'
import { reverseGeocode, searchPlaces, type Place } from '../lib/geocode'
import type { Home } from '../lib/store'

interface Props {
  home: Home | null
  onChange: (h: Home | null) => void
}

export function AddressSearch({ home, onChange }: Props) {
  const [text, setText] = useState(home?.label ?? '')
  const [results, setResults] = useState<Place[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const typed = useRef(false)

  useEffect(() => { setText(home?.label ?? '') }, [home?.label])

  useEffect(() => {
    if (!typed.current) return
    const q = text.trim()
    if (q.length < 3) { setResults([]); return }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      setBusy(true)
      searchPlaces(q, ctrl.signal)
        .then((r) => { setResults(r); setActive(0); setOpen(true); setError(null) })
        .catch(() => { if (!ctrl.signal.aborted) setError('Address search is unavailable right now.') })
        .finally(() => setBusy(false))
    }, 350)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [text])

  const choose = (p: Place) => {
    typed.current = false
    const label = p.detail ? `${p.label}, ${p.detail}` : p.label
    setText(label)
    setOpen(false)
    onChange({ label, lat: p.lat, lon: p.lon })
  }

  const locate = () => {
    if (!navigator.geolocation) { setError('Your browser can’t share its location.'); return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords
        const label = await reverseGeocode(lat, lon)
        typed.current = false
        onChange({ label, lat, lon })
        setLocating(false)
      },
      () => { setError('Couldn’t get your location.'); setLocating(false) },
      { timeout: 10000 },
    )
  }

  return (
    <div className="search">
      <div className="search-row">
        <input
          type="text"
          autoComplete="off"
          placeholder="Enter an address or town"
          value={text}
          aria-label="Starting address"
          aria-autocomplete="list"
          aria-expanded={open}
          onChange={(e) => { typed.current = true; setText(e.target.value) }}
          onFocus={() => results.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || !results.length) return
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); choose(results[active]) }
            else if (e.key === 'Escape') setOpen(false)
          }}
        />
        <button className="btn icon" onClick={locate} title="Use my location" aria-label="Use my location" disabled={locating}>
          {locating ? '…' : '◎'}
        </button>
        {home && (
          <button className="btn icon" onClick={() => { typed.current = false; setText(''); onChange(null) }} title="Clear" aria-label="Clear starting point">
            ✕
          </button>
        )}
      </div>
      {busy && <div className="search-busy" />}
      {open && results.length > 0 && (
        <ul className="search-results" role="listbox">
          {results.map((p, i) => (
            <li
              key={`${p.lat},${p.lon},${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => { e.preventDefault(); choose(p) }}
              onMouseEnter={() => setActive(i)}
            >
              <strong>{p.label}</strong>
              {p.detail && <span className="muted"> {p.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="hint error">{error}</p>}
    </div>
  )
}
