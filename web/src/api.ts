// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Fila = Record<string, any>

export class ErrorApi extends Error {
  estado: number
  constructor(mensaje: string, estado: number) { super(mensaje); this.estado = estado }
}
export class SinConexion extends Error {
  constructor() { super('No hay conexión con el servidor.') }
}

type Oyente = () => void
let enLinea = navigator.onLine
const oyentes = new Set<Oyente>()
export const conexion = {
  hay: () => enLinea,
  escuchar: (f: Oyente) => { oyentes.add(f); return () => void oyentes.delete(f) },
  poner(v: boolean) { if (v !== enLinea) { enLinea = v; oyentes.forEach((f) => f()) } },
}
addEventListener('offline', () => conexion.poner(false))

let alVencer: () => void = () => {}
export const cuandoVence = (f: () => void) => { alVencer = f }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(metodo: 'GET' | 'POST' | 'PUT' | 'PATCH', ruta: string, cuerpo?: unknown, limite = 30_000): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api${ruta}`, { method: metodo, signal: AbortSignal.timeout(limite), headers: { 'x-app': '1', ...(cuerpo !== undefined && { 'content-type': 'application/json' }) }, ...(cuerpo !== undefined && { body: JSON.stringify(cuerpo) }) })
  } catch { conexion.poner(false); throw new SinConexion() }
  // El proxy responde 502 a 504 cuando el servidor esta caido: para la caja es lo mismo que no tener internet.
  if (r.status >= 502 && r.status <= 504) { conexion.poner(false); throw new SinConexion() }
  conexion.poner(true)
  const j = await r.json().catch(() => null)
  if (!r.ok) {
    if (r.status === 401 && ruta !== '/ingreso') alVencer()
    throw new ErrorApi(j?.error ?? 'Algo falló. Probá de nuevo.', r.status)
  }
  return j as T
}

export async function archivoBase64(a: File): Promise<string> {
  const url = await new Promise<string>((si, no) => { const l = new FileReader(); l.onload = () => si(l.result as string); l.onerror = () => no(new Error('No se pudo leer el archivo.')); l.readAsDataURL(a) })
  return url.slice(url.indexOf(',') + 1)
}