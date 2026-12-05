export function fmtDuration(sec: number): string {
  const mins = Math.round(sec / 60)
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

/** Compact form for map labels: "2h15". */
export function fmtDurationShort(sec: number): string {
  const mins = Math.round(sec / 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`
}

export function fmtMiles(meters: number): string {
  const mi = meters / 1609.344
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`
}

export function fmtNumber(n: number): string {
  return n.toLocaleString('en-US')
}
