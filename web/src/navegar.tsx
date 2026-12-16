import { useSyncExternalStore, type ReactNode } from 'react'

const oyentes = new Set<() => void>()
const avisar = () => oyentes.forEach((f) => f())
addEventListener('popstate', avisar)
export function ir(ruta: string) { history.pushState(null, '', ruta); avisar(); scrollTo(0, 0) }
export const usarRuta = () => useSyncExternalStore((f) => { oyentes.add(f); return () => void oyentes.delete(f) }, () => location.pathname)

export function Enlace({ a, children, actual }: { a: string; children: ReactNode; actual?: boolean }) {
  return <a href={a} aria-current={actual ? 'page' : undefined} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); ir(a) }}>{children}</a>
}
export function Solapas({ base, opciones, actual }: { base: string; opciones: [string, string][]; actual: string }) {
  return <nav className="solapas" aria-label="Secciones">{opciones.map(([k, t]) => <Enlace key={k} a={k ? `${base}/${k}` : base} actual={k === actual}>{t}</Enlace>)}</nav>
}
