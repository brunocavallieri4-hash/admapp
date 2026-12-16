/** Datos de la caja guardados en el equipo y cola de operaciones pendientes de enviar. */
import { useSyncExternalStore } from 'react'
import type { CondicionIva, Medio } from '../../compartido/venta.ts'
import { api, conexion, SinConexion } from './api.ts'

export interface ProductoCaja { id: string; codigo: string; nombre: string; categoria: string | null; unidad: 'unidad' | 'kg' | 'litro'; precio: number; stock: number; rapido: boolean; bajo_costo: boolean; barras: string[] }
export interface ClienteCaja { id: string; nombre: string; documento: string; condicion_iva: CondicionIva; cuenta_corriente: number; limite: number; saldo: number; telefono: string; email: string }
export interface DatosCaja { version: number; productos: ProductoCaja[]; clientes: ClienteCaja[]; medios: { clave: Medio; ajuste_bp: number }[]; cajas: { id: string; nombre: string; punto_venta: number }[] }
export interface Operacion { id: string; orden: number; usuario_id: string; tipo: string; datos: Record<string, unknown>; detalle: string; error?: string }

const abierta = new Promise<IDBDatabase>((si, no) => {
  const r = indexedDB.open('remarca', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('datos'); r.result.createObjectStore('cola', { keyPath: 'id' }) }
  r.onsuccess = () => si(r.result)
  r.onerror = () => no(r.error)
})
async function almacen<T>(nombre: 'datos' | 'cola', modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abierta
  return new Promise((si, no) => {
    const t = db.transaction(nombre, modo, { durability: 'strict' })
    const r = f(t.objectStore(nombre))
    t.oncomplete = () => si(r.result)
    t.onabort = t.onerror = () => no(t.error ?? r.error)
  })
}
export const leerDato = <T>(k: string) => almacen<T | undefined>('datos', 'readonly', (s) => s.get(k))
export const guardarDato = (k: string, v: unknown) => almacen('datos', 'readwrite', (s) => s.put(v, k))
export const borrarDato = (k: string) => almacen('datos', 'readwrite', (s) => s.delete(k))

let cola: Operacion[] = []
let usuario = ''
const oyentes = new Set<() => void>()
async function refrescar() {
  cola = (await almacen<Operacion[]>('cola', 'readonly', (s) => s.getAll())).filter((o) => o.usuario_id === usuario).sort((a, b) => a.orden - b.orden)
  oyentes.forEach((f) => f())
}
export const usarCola = () => useSyncExternalStore((f) => { oyentes.add(f); return () => void oyentes.delete(f) }, () => cola)
export const usarConexion = () => useSyncExternalStore(conexion.escuchar, conexion.hay)

export async function iniciarCola(usuario_id: string) {
  usuario = usuario_id
  await refrescar()
  void navigator.storage?.persist?.()
  void sincronizar()
}

/** Se guarda en el disco antes de seguir: si se corta la luz, la venta ya está registrada en el equipo. */
export async function encolar(tipo: string, datos: Record<string, unknown> & { id: string }, detalle: string) {
  await almacen('cola', 'readwrite', (s) => s.put({ id: datos.id, orden: Date.now() + Math.random(), usuario_id: usuario, tipo, datos, detalle } satisfies Operacion))
  await refrescar()
}
export async function descartar(id: string) { await almacen('cola', 'readwrite', (s) => s.delete(id)); await refrescar() }

type Resultado = { id: string; ok: true; resultado: unknown } | { id: string; ok: false; error: string }
let enCurso: Promise<void> | null = null
export function sincronizar(reintentarErrores = false, limite = 20_000): Promise<void> {
  enCurso ??= (async () => {
    await null
    try {
      const quien = usuario
      for (;;) {
        const ops = cola.filter((o) => reintentarErrores || !o.error).slice(0, 50)
        if (!ops.length || !quien) return
        reintentarErrores = false
        const r = await api<{ resultados: Resultado[] }>('POST', '/sync', { ops: ops.map(({ id, tipo, datos }) => ({ id, tipo, datos })) }, limite)
        for (const x of r.resultados) {
          if (x.ok) await almacen('cola', 'readwrite', (s) => s.delete(x.id))
          else await almacen('cola', 'readwrite', (s) => s.put({ ...ops.find((o) => o.id === x.id)!, error: x.error }))
        }
        await refrescar()
      }
    } catch (e) { if (!(e instanceof SinConexion)) console.error('Sincronización:', e) } finally { enCurso = null }
  })()
  return enCurso
}

/** Envía una operación y espera su resultado un rato corto. Devuelve null si no hubo respuesta: queda en la cola. */
export async function operarAhora(tipo: string, datos: Record<string, unknown> & { id: string }, detalle: string): Promise<{ ok: boolean; error?: string } | null> {
  await encolar(tipo, datos, detalle)
  if (enCurso) await enCurso
  await sincronizar(false, 5000)
  const o = cola.find((x) => x.id === datos.id)
  if (!o) return { ok: true }
  if (!o.error) return null
  await descartar(o.id)
  return { ok: false, error: o.error }
}

export async function traerDatos(actual: DatosCaja | null): Promise<DatosCaja | null> {
  const r = await api<DatosCaja & { sin_cambios?: true }>('GET', `/pos/datos${actual ? `?version=${actual.version}` : ''}`)
  if (r.sin_cambios) return actual
  await guardarDato(`caja:${usuario}`, r)
  return r
}
export const datosGuardados = () => leerDato<DatosCaja>(`caja:${usuario}`)

setInterval(() => {
  if (!usuario) return
  if (cola.some((o) => !o.error)) void sincronizar()
  else if (!conexion.hay()) void api('GET', '/salud', undefined, 5000).catch(() => {})
}, 8000)
addEventListener('online', () => void api('GET', '/salud', undefined, 5000).then(() => sincronizar()).catch(() => {}))