import { DatabaseSync, backup, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ESQUEMA } from './esquema.ts'
import type { Permiso, Rol } from '../compartido/venta.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Fila = Record<string, any>
type Valor = SQLInputValue | boolean | undefined

/** Error que se le muestra tal cual al usuario. */
export class ErrorNegocio extends Error {
  estado: 400 | 401 | 403 | 404 | 409 | 429
  constructor(mensaje: string, estado: 400 | 401 | 403 | 404 | 409 | 429 = 400) {
    super(mensaje)
    this.estado = estado
  }
}

export class Base {
  readonly db: DatabaseSync
  private preparadas = new Map<string, StatementSync>()
  private nivel = 0

  constructor(ruta: string) {
    this.db = new DatabaseSync(ruta)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;')
    this.db.exec(ESQUEMA)
  }

  private preparar(sql: string): StatementSync {
    let s = this.preparadas.get(sql)
    if (!s) this.preparadas.set(sql, (s = this.db.prepare(sql)))
    return s
  }
  private static valores(v: Valor[]): SQLInputValue[] {
    return v.map((x) => (x === undefined ? null : typeof x === 'boolean' ? Number(x) : x))
  }
  uno(sql: string, ...v: Valor[]): Fila | undefined { return this.preparar(sql).get(...Base.valores(v)) as Fila | undefined }
  todos(sql: string, ...v: Valor[]): Fila[] { return this.preparar(sql).all(...Base.valores(v)) as Fila[] }
  correr(sql: string, ...v: Valor[]) { return this.preparar(sql).run(...Base.valores(v)) }

  insertar(tabla: string, fila: Record<string, Valor>): number {
    const k = Object.keys(fila)
    return Number(this.correr(`INSERT INTO ${tabla} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...k.map((c) => fila[c])).lastInsertRowid)
  }

  /** Transacción síncrona, anidable. No puede contener awaits. */
  tx<T>(f: () => T): T {
    const punto = `n${this.nivel}`
    this.db.exec(this.nivel === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${punto}`)
    this.nivel++
    try {
      const r = f()
      this.nivel--
      this.db.exec(this.nivel === 0 ? 'COMMIT' : `RELEASE ${punto}`)
      return r
    } catch (e) {
      this.nivel--
      this.db.exec(this.nivel === 0 ? 'ROLLBACK' : `ROLLBACK TO ${punto}; RELEASE ${punto}`)
      throw e
    }
  }

  async respaldar(carpeta: string, conservar = 14): Promise<string> {
    mkdirSync(carpeta, { recursive: true })
    const destino = join(carpeta, `respaldo-${new Date().toISOString().slice(0, 10)}.db`)
    await backup(this.db, destino)
    const viejos = readdirSync(carpeta).filter((f) => /^respaldo-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -conservar)
    for (const v of viejos) rmSync(join(carpeta, v))
    return destino
  }
  cerrar() { this.preparadas.clear(); this.db.close() }
}

export interface Contexto {
  base: Base
  comercio_id: string
  usuario_id: string
  rol: Rol
  permisos: Set<Permiso>
}

export function exigir(ctx: Contexto, p: Permiso) {
  if (!ctx.permisos.has(p)) throw new ErrorNegocio('Tu usuario no tiene permiso para hacer esto.', 403)
}

type TablaPropia = 'producto' | 'proveedor' | 'cliente' | 'caja' | 'turno' | 'venta' | 'lista' | 'usuario' | 'comprobante' | 'pago_electronico' | 'sucursal'

/** Busca una fila y garantiza que sea de este comercio. Todo id que llega de afuera pasa por acá. */
export function propio(ctx: Contexto, tabla: TablaPropia, id: string): Fila {
  const f = ctx.base.uno(`SELECT * FROM ${tabla} WHERE id = ? AND comercio_id = ?`, id, ctx.comercio_id)
  if (!f) throw new ErrorNegocio(`No se encontró ${tabla.replace('_', ' ')}.`, 404)
  return f
}

export function auditar(ctx: Contexto, accion: string, detalle: string, ref_id?: string, alerta = false) {
  ctx.base.insertar('auditoria', { comercio_id: ctx.comercio_id, usuario_id: ctx.usuario_id, accion, detalle, ref_id, alerta, fecha: ahora() })
}

export const ahora = () => new Date().toISOString()
export const nuevoId = () => randomUUID()
/** Argentina no tiene horario de verano: siempre UTC-3. */
export const diaLocal = (iso: string = ahora()) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10)
export const inicioDia = (dia: string) => new Date(`${dia}T00:00:00-03:00`).toISOString()
export const finDia = (dia: string) => new Date(Date.parse(`${dia}T00:00:00-03:00`) + 86400_000).toISOString()

export const hash256 = (t: string) => createHash('sha256').update(t).digest('hex')

export function hashClave(clave: string): string {
  const sal = randomBytes(16)
  return `${sal.toString('hex')}:${scryptSync(clave, sal, 32).toString('hex')}`
}
export function claveCorrecta(clave: string, guardada: string): boolean {
  const [sal, h] = guardada.split(':') as [string, string]
  return timingSafeEqual(scryptSync(clave, Buffer.from(sal, 'hex'), 32), Buffer.from(h, 'hex'))
}

let claveCifrado: Buffer | null = null
/** Clave maestra para certificados y tokens: CLAVE_CIFRADO (64 hex) o un archivo generado en la carpeta de datos. */
export function prepararCifrado(carpetaDatos: string | null) {
  const env = process.env.CLAVE_CIFRADO
  if (env) {
    if (!/^[0-9a-f]{64}$/i.test(env)) throw new Error('CLAVE_CIFRADO debe tener 64 caracteres hexadecimales')
    claveCifrado = Buffer.from(env, 'hex')
  } else if (carpetaDatos) {
    const ruta = join(carpetaDatos, 'clave-cifrado')
    if (!existsSync(ruta)) writeFileSync(ruta, randomBytes(32).toString('hex'), { mode: 0o600 })
    claveCifrado = Buffer.from(readFileSync(ruta, 'utf8').trim(), 'hex')
  } else claveCifrado = randomBytes(32)
}
export function guardarSecreto(base: Base, comercio_id: string, clave: string, valor: string) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', claveCifrado!, iv)
  c.setAAD(Buffer.from(`${comercio_id}:${clave}`))
  const cuerpo = Buffer.concat([c.update(valor, 'utf8'), c.final()])
  const texto = Buffer.concat([iv, c.getAuthTag(), cuerpo]).toString('base64')
  base.correr('INSERT INTO secreto VALUES (?,?,?) ON CONFLICT DO UPDATE SET valor = excluded.valor', comercio_id, clave, texto)
}
export function leerSecreto(base: Base, comercio_id: string, clave: string): string | null {
  const f = base.uno('SELECT valor FROM secreto WHERE comercio_id = ? AND clave = ?', comercio_id, clave)
  if (!f) return null
  const b = Buffer.from(f.valor, 'base64')
  const d = createDecipheriv('aes-256-gcm', claveCifrado!, b.subarray(0, 12))
  d.setAAD(Buffer.from(`${comercio_id}:${clave}`))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
