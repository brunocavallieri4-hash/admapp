import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { aCentavos, aMilis, leerNumero } from '../../compartido/dinero.ts'
import { api, type Fila } from './api.ts'

export function usarApi<T = Fila>(ruta: string | null): { datos: T | null; error: string; recargar: () => Promise<void> } {
  const [datos, poner] = useState<T | null>(null)
  const [error, ponerError] = useState('')
  const vigente = useRef(0)
  const recargar = useCallback(async () => {
    if (!ruta) return
    const n = ++vigente.current
    try { const d = await api<T>('GET', ruta); if (n === vigente.current) { poner(d); ponerError('') } } catch (e) { if (n === vigente.current) ponerError((e as Error).message) }
  }, [ruta])
  useEffect(() => { poner(null); void recargar(); return () => { vigente.current++ } }, [recargar])
  return { datos, error, recargar }
}

type Aviso = { id: number; texto: string; tipo: 'ok' | 'error' }
let avisar: (t: string, tipo?: Aviso['tipo']) => void = () => {}
export const aviso = (t: string, tipo: Aviso['tipo'] = 'ok') => avisar(t, tipo)
export function Avisos() {
  const [lista, poner] = useState<Aviso[]>([])
  avisar = (texto, tipo = 'ok') => {
    const id = Date.now() + Math.random()
    poner((l) => [...l.slice(-3), { id, texto, tipo }])
    setTimeout(() => poner((l) => l.filter((a) => a.id !== id)), tipo === 'error' ? 8000 : 4000)
  }
  return <div className="avisos" role="status" aria-live="polite">{lista.map((a) => <div key={a.id} className={`aviso ${a.tipo}`}>{a.texto}</div>)}</div>
}

/** Ejecuta una acción mostrando el error si falla; evita el doble clic. */
export function usarAccion(): [boolean, (f: () => Promise<unknown>) => Promise<boolean>] {
  const [ocupado, poner] = useState(false)
  const corriendo = useRef(false)
  const correr = useCallback(async (f: () => Promise<unknown>) => {
    if (corriendo.current) return false
    corriendo.current = true; poner(true)
    try { await f(); return true } catch (e) { aviso((e as Error).message, 'error'); return false } finally { corriendo.current = false; poner(false) }
  }, [])
  return [ocupado, correr]
}

export function Dialogo({ titulo, cerrar, children, ancho }: { titulo: string; cerrar: () => void; children: ReactNode; ancho?: number }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    // El navegador enfoca la cruz; con Enter se cerraria en vez de confirmar.
    d.querySelector<HTMLElement>('input:not([type=checkbox]):not(:disabled), select, textarea, button.principal')?.focus()
    return () => d.close()
  }, [])
  return createPortal(
    <dialog ref={ref} style={ancho ? { width: `min(${ancho}px, 96vw)` } : undefined} aria-label={titulo} onCancel={(e) => { e.preventDefault(); cerrar() }}>
      <header><h2>{titulo}</h2><button type="button" className="cerrar" onClick={cerrar} aria-label="Cerrar">×</button></header>
      {children}
    </dialog>, document.body)
}

export function Campo({ etiqueta, ayuda, children }: { etiqueta: string; ayuda?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="campo"><label htmlFor={id}>{etiqueta}</label>{children(id)}{ayuda && <small>{ayuda}</small>}</div>
}
interface PropsTexto { etiqueta: string; valor: string; cambiar: (v: string) => void; tipo?: string; ayuda?: string; requerido?: boolean; foco?: boolean; lista?: string[]; completar?: string }
export function Texto({ etiqueta, valor, cambiar, tipo = 'text', ayuda, requerido, foco, lista, completar }: PropsTexto) {
  return <Campo etiqueta={etiqueta} ayuda={ayuda}>{(id) => <>
    <input id={id} type={tipo} value={valor} required={requerido} autoFocus={foco} list={lista && `${id}-l`} autoComplete={completar ?? 'off'} onChange={(e) => cambiar(e.target.value)} />
    {lista && <datalist id={`${id}-l`}>{lista.map((x) => <option key={x} value={x} />)}</datalist>}
  </>}</Campo>
}
export function Elegir({ etiqueta, valor, cambiar, opciones, requerido, ayuda }: { etiqueta: string; valor: string; cambiar: (v: string) => void; opciones: [string, string][]; requerido?: boolean; ayuda?: string }) {
  return <Campo etiqueta={etiqueta} ayuda={ayuda}>{(id) => <select id={id} value={valor} required={requerido} onChange={(e) => cambiar(e.target.value)}>{opciones.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Campo>
}
export function Tilde({ etiqueta, valor, cambiar, ayuda }: { etiqueta: string; valor: boolean; cambiar: (v: boolean) => void; ayuda?: string }) {
  return <label className="tilde"><input type="checkbox" checked={valor} onChange={(e) => cambiar(e.target.checked)} /><span>{etiqueta}{ayuda && <small>{ayuda}</small>}</span></label>
}

const enTexto = (n: number | null, divisor: number) => (n === null ? '' : String(n / divisor).replace('.', ','))
/** Entrada numérica que guarda enteros (centavos, milésimas o puntos básicos) y acepta coma o punto. */
export function Numero({ valor, cambiar, clase = 'plata', vacio = false, ...resto }: { valor: number | null; cambiar: (n: number | null) => void; clase?: 'plata' | 'cantidad' | 'porcentaje'; vacio?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const divisor = clase === 'cantidad' ? 1000 : 100
  const [t, poner] = useState(enTexto(valor, divisor))
  const propio = useRef(valor)
  useEffect(() => { if (valor !== propio.current) { propio.current = valor; poner(enTexto(valor, divisor)) } }, [valor, divisor])
  const leer = (x: string) => (clase === 'plata' ? aCentavos(x) : clase === 'cantidad' ? aMilis(x) : ((n) => (n === null ? null : Math.round(n * 100)))(leerNumero(x)))
  return <input inputMode="decimal" autoComplete="off" {...resto} className={`numero ${resto.className ?? ''}`} value={t}
    onFocus={(e) => { e.target.select(); resto.onFocus?.(e) }}
    onChange={(e) => { poner(e.target.value); const n = e.target.value.trim() === '' ? (vacio ? null : 0) : leer(e.target.value); if (n !== null || vacio) { propio.current = n; cambiar(n) } }}
    onBlur={(e) => { poner(enTexto(propio.current, divisor)); resto.onBlur?.(e) }} />
}
export function CampoNumero({ etiqueta, ayuda, ...r }: { etiqueta: string; ayuda?: string } & Parameters<typeof Numero>[0]) {
  return <Campo etiqueta={etiqueta} ayuda={ayuda}>{(id) => <Numero id={id} {...r} />}</Campo>
}

export function Vacio({ titulo, children }: { titulo: string; children?: ReactNode }) { return <div className="vacio"><strong>{titulo}</strong>{children && <div>{children}</div>}</div> }
export function Cargando({ error }: { error?: string }) { return error ? <Vacio titulo="No se pudo cargar">{error}</Vacio> : <p className="cargando">Cargando…</p> }

/** Tabla que dibuja de a tandas: con miles de filas el navegador de una PC vieja no se traba. */
export function Tabla<T>({ filas, cabeza, fila, tanda = 150 }: { filas: T[]; cabeza: ReactNode; fila: (f: T, i: number) => ReactNode; tanda?: number }) {
  const [ver, poner] = useState(tanda)
  return <>
    <div className="tabla"><table><thead><tr>{cabeza}</tr></thead><tbody>{filas.slice(0, ver).map(fila)}</tbody></table></div>
    {filas.length > ver && <button type="button" className="mas" onClick={() => poner(ver + tanda * 3)}>Mostrar más ({filas.length - ver} restantes)</button>}
  </>
}

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export function coincide(busqueda: string, ...campos: (string | null | undefined)[]): boolean {
  const t = sinAcentos(campos.filter(Boolean).join(' '))
  return sinAcentos(busqueda).split(/\s+/).every((p) => t.includes(p))
}
export function BuscarProducto({ productos, elegir, etiqueta = 'Buscar producto', foco }: { productos: Fila[]; elegir: (p: Fila) => void; etiqueta?: string; foco?: boolean }) {
  const [t, poner] = useState('')
  const r = t.trim().length < 2 ? [] : productos.filter((p) => p.activo !== false && coincide(t, p.nombre, p.codigo, ...(p.barras ?? []))).slice(0, 8)
  const tomar = (p: Fila) => { elegir(p); poner('') }
  return <div className="buscar">
    <input type="search" aria-label={etiqueta} placeholder={etiqueta} value={t} autoFocus={foco} onChange={(e) => poner(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const exacto = productos.find((p) => p.barras?.includes(t.trim()) || p.codigo === t.trim()) ?? r[0]; if (exacto) tomar(exacto) } }} />
    {r.length > 0 && <ul>{r.map((p) => <li key={p.id}><button type="button" onClick={() => tomar(p)}>{p.nombre}<small>{p.codigo}</small></button></li>)}</ul>}
  </div>
}

/** Imprime solo el contenido indicado, con el tamaño de página que corresponda. */
/** `pagina` es el ancho y el alto del papel; con alto "auto" (rollo de ticket) se mide el contenido. */
export function usarImpresion(): [(contenido: ReactNode, pagina: string) => void, ReactNode] {
  const [c, poner] = useState<{ contenido: ReactNode; pagina: string } | null>(null)
  const estilo = useRef<HTMLStyleElement>(null)
  useEffect(() => {
    if (!c) return
    const hoja = document.getElementById('impresion')!
    hoja.classList.add('midiendo')
    const alto = Math.ceil((hoja.getBoundingClientRect().height * 25.4) / 96) + 8
    hoja.classList.remove('midiendo')
    estilo.current!.textContent = `@page { size: ${c.pagina.replace('auto', `${alto}mm`)}; margin: ${c.pagina.startsWith('A4') ? '8mm' : '2mm'} }`
    // En el celular print() no espera: la hoja se vacía recién cuando el navegador avisa que terminó.
    const fin = () => poner(null)
    addEventListener('afterprint', fin)
    const t = setTimeout(() => window.print(), 50)
    return () => { clearTimeout(t); removeEventListener('afterprint', fin) }
  }, [c])
  return [(contenido, pagina) => poner({ contenido, pagina }), c && createPortal(<><style ref={estilo} />{c.contenido}</>, document.getElementById('impresion')!)]
}
export const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' })
export const fecha = (iso: string) => (iso.length === 10 ? iso.split('-').reverse().join('/') : new Date(iso).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }))
export const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)