import { randomBytes } from 'node:crypto'
import { cuitValido } from '../compartido/dinero.ts'
import { MEDIOS, PERMISOS_POR_ROL, type CondicionIva, type Permiso, type Rol } from '../compartido/venta.ts'
import { ahora, auditar, claveCorrecta, ErrorNegocio, hash256, hashClave, nuevoId, propio, type Base, type Contexto } from './base.ts'

const DIAS_SESION = 30

export interface Alta { nombre: string; razon_social: string; cuit: string; condicion_iva: CondicionIva; domicilio: string; ingresos_brutos: string; usuario: string; email: string; clave: string }

export function altaComercio(base: Base, d: Alta): { comercio_id: string; usuario_id: string } {
  if (!cuitValido(d.cuit)) throw new ErrorNegocio('El CUIT no es válido. Revisá los 11 números.')
  if (d.condicion_iva === 'consumidor_final') throw new ErrorNegocio('Elegí la condición frente al IVA del comercio.')
  return base.tx(() => {
    const comercio_id = nuevoId(), sucursal_id = nuevoId()
    base.insertar('comercio', { id: comercio_id, nombre: d.nombre, razon_social: d.razon_social, cuit: d.cuit.replace(/\D/g, ''), condicion_iva: d.condicion_iva, domicilio: d.domicilio, ingresos_brutos: d.ingresos_brutos, creado: ahora() })
    base.insertar('sucursal', { id: sucursal_id, comercio_id, nombre: 'Casa central' })
    base.insertar('caja', { id: nuevoId(), comercio_id, sucursal_id, nombre: 'Caja 1', punto_venta: 1 })
    Object.keys(MEDIOS).forEach((clave, orden) => base.insertar('medio_pago', { comercio_id, clave, orden }))
    base.insertar('regla_precio', { id: nuevoId(), comercio_id, ambito: 'general', valor: '', margen_bp: 4000, redondeo: '10', tope_bp: null })
    const usuario_id = insertarUsuario(base, comercio_id, { nombre: d.usuario, email: d.email, clave: d.clave, rol: 'dueno' })
    return { comercio_id, usuario_id }
  })
}

function insertarUsuario(base: Base, comercio_id: string, d: { nombre: string; email: string; clave: string; rol: Rol; permisos?: Permiso[] }): string {
  const email = d.email.trim().toLowerCase()
  if (d.clave.length < 8) throw new ErrorNegocio('La contraseña necesita al menos 8 caracteres.')
  if (base.uno('SELECT 1 FROM usuario WHERE email = ?', email)) throw new ErrorNegocio('Ya existe un usuario con ese email.', 409)
  const id = nuevoId()
  base.insertar('usuario', { id, comercio_id, nombre: d.nombre.trim(), email, clave_hash: hashClave(d.clave), rol: d.rol, permisos: JSON.stringify(d.permisos ?? PERMISOS_POR_ROL[d.rol]) })
  return id
}

export function crearUsuario(ctx: Contexto, d: { nombre: string; email: string; clave: string; rol: Rol; permisos?: Permiso[] }) {
  const id = insertarUsuario(ctx.base, ctx.comercio_id, d)
  auditar(ctx, 'usuario', `Alta de ${d.nombre} (${d.rol})`, id)
  return id
}

export function editarUsuario(ctx: Contexto, id: string, d: { nombre?: string; rol?: Rol; permisos?: Permiso[]; activo?: boolean; clave?: string }) {
  const { base } = ctx
  base.tx(() => {
    const u = propio(ctx, 'usuario', id)
    const rol = d.rol ?? u.rol
    const permisos = rol === 'dueno' ? PERMISOS_POR_ROL.dueno : d.permisos ?? (d.rol && d.rol !== u.rol ? PERMISOS_POR_ROL[d.rol] : JSON.parse(u.permisos))
    if (d.clave !== undefined && d.clave.length < 8) throw new ErrorNegocio('La contraseña necesita al menos 8 caracteres.')
    base.correr('UPDATE usuario SET nombre = ?, rol = ?, permisos = ?, activo = ?, clave_hash = ? WHERE id = ?', d.nombre?.trim() || u.nombre, rol, JSON.stringify(permisos), d.activo ?? u.activo, d.clave ? hashClave(d.clave) : u.clave_hash, id)
    if (!base.uno(`SELECT 1 FROM usuario WHERE comercio_id = ? AND rol = 'dueno' AND activo = 1`, ctx.comercio_id)) throw new ErrorNegocio('Tiene que quedar al menos un dueño activo.')
    if (d.clave || d.activo === false) base.correr('DELETE FROM sesion WHERE usuario_id = ?', id)
    auditar(ctx, 'usuario', `Cambios en el usuario ${u.nombre}`, id)
  })
}

export function iniciarSesion(base: Base, usuario_id: string): { token: string; vence: Date } {
  const token = randomBytes(32).toString('base64url')
  const vence = new Date(Date.now() + DIAS_SESION * 86400_000)
  base.correr('DELETE FROM sesion WHERE vence < ?', ahora())
  base.insertar('sesion', { token_hash: hash256(token), usuario_id, vence: vence.toISOString() })
  return { token, vence }
}

const HASH_FALSO = hashClave('para-igualar-tiempos')
export function verificarClave(base: Base, email: string, clave: string): string {
  const u = base.uno('SELECT id, clave_hash, activo FROM usuario WHERE email = ?', email.trim().toLowerCase())
  // Se calcula el hash igual aunque el email no exista, para no revelarlo por el tiempo de respuesta.
  const bien = claveCorrecta(clave, u?.clave_hash ?? HASH_FALSO)
  if (!u || !bien || !u.activo) throw new ErrorNegocio('Email o contraseña incorrectos.', 401)
  return u.id
}

export function contextoDe(base: Base, usuario_id: string): Contexto | null {
  const u = base.uno('SELECT * FROM usuario WHERE id = ? AND activo = 1', usuario_id)
  return u ? { base, comercio_id: u.comercio_id, usuario_id: u.id, rol: u.rol, permisos: new Set(JSON.parse(u.permisos) as Permiso[]) } : null
}
export function contextoDeToken(base: Base, token: string | undefined): Contexto | null {
  if (!token) return null
  const s = base.uno('SELECT usuario_id FROM sesion WHERE token_hash = ? AND vence > ?', hash256(token), ahora())
  return s ? contextoDe(base, s.usuario_id) : null
}
