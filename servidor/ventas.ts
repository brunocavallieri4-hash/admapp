/** Operaciones de caja. Todas llegan por la cola de sincronización con un id generado en la caja, así que son idempotentes. */
import { z } from 'zod'
import { calcularVenta, MEDIOS, montoPago, netoItem, type Medio } from '../compartido/venta.ts'
import { aplicarBp, cantidadTexto, pesos, porCantidad, prorratear } from '../compartido/dinero.ts'
import { ahora, auditar, ErrorNegocio, exigir, propio, type Contexto, type Fila } from './base.ts'
import { crearComprobante } from './fiscal.ts'
import { moverStock } from './productos.ts'

const id = z.string().regex(/^[\w-]{8,64}$/)
const fecha = z.iso.datetime()
const monto = z.number().int().min(0).max(1e13)
const bp = z.number().int().min(0).max(10000)
const medio = z.enum(Object.keys(MEDIOS) as [Medio, ...Medio[]])

export const DatosVenta = z.object({
  id, turno_id: id, fecha, cliente_id: id.nullish(), offline: z.boolean().default(false), comprobante: z.enum(['factura', 'ticket']), desc_bp: bp.default(0),
  items: z.array(z.object({ producto_id: id, cantidad: z.number().int().positive().max(1e9), precio: monto, desc_bp: bp.default(0) })).min(1).max(500),
  pagos: z.array(z.object({ medio, base: monto, ajuste_bp: z.number().int().min(-10000).max(20000).default(0), recibido: monto.nullish(), pago_electronico_id: id.nullish() })).min(1).max(10),
})
export const DatosDevolucion = z.object({
  id, turno_id: id, fecha, venta_id: id, motivo: z.string().trim().min(1).max(300), medio,
  items: z.array(z.object({ item_id: z.number().int(), cantidad: z.number().int().positive() })).min(1),
})
const DatosTurno = z.object({ id, caja_id: id, fecha, monto_inicial: monto })
const DatosMovimiento = z.object({ id, turno_id: id, fecha, tipo: z.enum(['retiro', 'ingreso']), monto: monto.positive(), motivo: z.string().trim().min(1).max(200) })
const DatosCobro = z.object({ id, turno_id: id, fecha, cliente_id: id, monto: monto.positive(), medio, nota: z.string().max(200).default('') })

/** La hora de la caja puede estar mal: nunca se acepta una fecha futura ni de hace más de 60 días. */
function fechaReal(f: string): string {
  const t = Date.parse(f), n = Date.now()
  return t > n || t < n - 60 * 86400_000 ? ahora() : new Date(t).toISOString()
}

function siguienteVenta(ctx: Contexto): number {
  return ctx.base.uno('UPDATE comercio SET ultimo_numero_venta = ultimo_numero_venta + 1 WHERE id = ? RETURNING ultimo_numero_venta n', ctx.comercio_id)!.n
}

function abrirTurno(ctx: Contexto, d: z.infer<typeof DatosTurno>) {
  const caja = propio(ctx, 'caja', d.caja_id)
  if (!caja.activa) throw new ErrorNegocio('Esa caja está desactivada.')
  const abierto = ctx.base.uno('SELECT t.*, u.nombre FROM turno t JOIN usuario u ON u.id = t.usuario_id WHERE caja_id = ? AND cerrado IS NULL', d.caja_id)
  if (abierto) {
    // Pudo abrirse sin internet en dos equipos: no se frena la venta, pero queda avisado.
    auditar(ctx, 'turno', `Se abrió otro turno en ${caja.nombre} mientras seguía abierto el de ${abierto.nombre}`, d.id, true)
  }
  ctx.base.insertar('turno', { id: d.id, comercio_id: ctx.comercio_id, caja_id: d.caja_id, usuario_id: ctx.usuario_id, abierto: fechaReal(d.fecha), monto_inicial: d.monto_inicial })
  return { turno_id: d.id }
}

function movimientoCaja(ctx: Contexto, d: z.infer<typeof DatosMovimiento>) {
  exigir(ctx, 'abrir_cajon')
  const t = propio(ctx, 'turno', d.turno_id)
  if (t.cerrado) throw new ErrorNegocio('El turno ya está cerrado.')
  ctx.base.insertar('caja_mov', { id: d.id, comercio_id: ctx.comercio_id, turno_id: d.turno_id, tipo: d.tipo, monto: d.monto, motivo: d.motivo, usuario_id: ctx.usuario_id, fecha: fechaReal(d.fecha) })
  auditar(ctx, 'caja', `${d.tipo === 'retiro' ? 'Retiro' : 'Ingreso'} de ${pesos(d.monto)}: ${d.motivo}`, d.turno_id)
  return {}
}

function registrarVenta(ctx: Contexto, d: z.infer<typeof DatosVenta>) {
  const { base, comercio_id, usuario_id } = ctx
  const turno = propio(ctx, 'turno', d.turno_id)
  const cliente = d.cliente_id ? propio(ctx, 'cliente', d.cliente_id) : undefined
  if ((d.desc_bp > 0 || d.items.some((i) => i.desc_bp > 0)) && !ctx.permisos.has('descuentos')) throw new ErrorNegocio('Tu usuario no puede hacer descuentos.', 403)
  if (turno.cerrado) auditar(ctx, 'venta', 'Llegó una venta de un turno que ya estaba cerrado', d.id, true)

  const t = calcularVenta(d.items, d.desc_bp, d.pagos)
  if (t.falta !== 0) throw new ErrorNegocio(`Los pagos no coinciden con el total (diferencia de ${pesos(Math.abs(t.falta))}).`)
  const cuando = fechaReal(d.fecha)
  const productos = d.items.map((i) => propio(ctx, 'producto', i.producto_id))

  d.items.forEach((i, k) => {
    const p = productos[k]!
    if (i.precio !== p.precio) {
      const huboEsePrecio = base.uno('SELECT 1 FROM precio_historial WHERE producto_id = ? AND precio = ? AND (hasta IS NULL OR hasta > ?)', p.id, i.precio, new Date(Date.now() - 60 * 86400_000).toISOString())
      auditar(ctx, 'venta', `${p.nombre} se vendió a ${pesos(i.precio)} y su precio es ${pesos(p.precio)}`, d.id, !huboEsePrecio)
    }
  })

  for (const p of d.pagos) {
    const m = base.uno('SELECT * FROM medio_pago WHERE comercio_id = ? AND clave = ?', comercio_id, p.medio)
    if (!m) throw new ErrorNegocio(`El medio de pago ${MEDIOS[p.medio]} no está habilitado.`)
    if (m.ajuste_bp !== p.ajuste_bp) auditar(ctx, 'venta', `Se cobró con ${MEDIOS[p.medio]} con un ajuste de ${p.ajuste_bp / 100} % (el configurado es ${m.ajuste_bp / 100} %)`, d.id, true)
    if (p.recibido != null && p.recibido < montoPago(p)) throw new ErrorNegocio('El efectivo recibido no alcanza.')
  }
  const fiado = d.pagos.filter((p) => p.medio === 'cuenta_corriente').reduce((s, p) => s + montoPago(p), 0)
  if (fiado > 0) {
    if (!cliente?.cuenta_corriente) throw new ErrorNegocio('Para vender en cuenta corriente elegí un cliente habilitado.')
    if (cliente.saldo + fiado > cliente.limite) {
      const aviso = `${cliente.nombre} supera su límite de ${pesos(cliente.limite)}: debería ${pesos(cliente.saldo + fiado)}`
      // Sin internet la venta ya ocurrió: se registra y se avisa.
      if (!d.offline) throw new ErrorNegocio(`${aviso}.`)
      auditar(ctx, 'cuenta', aviso, cliente.id, true)
    }
  }

  const numero = siguienteVenta(ctx)
  base.insertar('venta', { id: d.id, comercio_id, numero, tipo: 'venta', turno_id: turno.id, caja_id: turno.caja_id, usuario_id, cliente_id: cliente?.id, fecha: cuando, recibida: ahora(), subtotal: t.subtotal, desc_bp: d.desc_bp, descuento: t.descuento, ajuste: t.ajuste, total: t.total, offline: d.offline })
  // El total de cada ítem ya incluye su parte del descuento general y del ajuste por medio de pago.
  const totales = prorratear(t.total, d.items.map(netoItem))
  d.items.forEach((i, k) => {
    const p = productos[k]!
    base.insertar('venta_item', { venta_id: d.id, producto_id: p.id, nombre: p.nombre, cantidad: i.cantidad, precio: i.precio, desc_bp: i.desc_bp, total: totales[k]!, costo: p.costo, costo_reposicion: p.costo_reposicion, iva_bp: p.iva_bp, internos_bp: p.internos_bp })
    moverStock(ctx, p.id, 'venta', -i.cantidad, { tipo: 'venta', id: d.id })
  })
  if (d.offline) for (const p of productos) {
    const s = propio(ctx, 'producto', p.id).stock
    if (s < 0 && p.stock >= 0) auditar(ctx, 'stock', `${p.nombre} quedó en ${cantidadTexto(s)} por ventas hechas sin internet`, p.id, true)
  }
  for (const p of d.pagos) {
    const m = montoPago(p)
    let pe: Fila | undefined
    if (p.pago_electronico_id) {
      pe = propio(ctx, 'pago_electronico', p.pago_electronico_id)
      if (pe.venta_id && pe.venta_id !== d.id) throw new ErrorNegocio('Ese pago ya está asignado a otra venta.', 409)
      if (pe.estado !== 'aprobado') throw new ErrorNegocio('El pago electrónico todavía no está aprobado.')
      if (pe.monto !== m) auditar(ctx, 'pago', `El pago de Mercado Pago es de ${pesos(pe.monto)} y la venta registró ${pesos(m)}`, d.id, true)
      base.correr('UPDATE pago_electronico SET venta_id = ?, actualizado = ? WHERE id = ?', d.id, ahora(), pe.id)
    }
    base.insertar('venta_pago', { venta_id: d.id, medio: p.medio, base: p.base, ajuste_bp: p.ajuste_bp, monto: m, recibido: p.recibido ?? null, pago_electronico_id: pe?.id })
    if (p.medio === 'cuenta_corriente') base.insertar('cuenta_mov', { comercio_id, cliente_id: cliente!.id, tipo: 'venta', monto: m, turno_id: turno.id, ref_id: d.id, nota: `Venta ${numero}`, usuario_id, fecha: cuando })
  }
  const descuentoTotal = t.descuento + d.items.reduce((s, i) => s + aplicarBp(porCantidad(i.precio, i.cantidad), i.desc_bp), 0)
  if (descuentoTotal > 0) auditar(ctx, 'descuento', `Descuento de ${pesos(descuentoTotal)} en la venta ${numero}`, d.id)
  if (d.comprobante === 'factura' && t.total > 0) crearComprobante(ctx, d.id)
  return { venta_id: d.id, numero }
}

function registrarDevolucion(ctx: Contexto, d: z.infer<typeof DatosDevolucion>) {
  exigir(ctx, 'anular')
  const { base, comercio_id, usuario_id } = ctx
  const orig = propio(ctx, 'venta', d.venta_id)
  if (orig.tipo !== 'venta') throw new ErrorNegocio('Solo se puede devolver una venta.')
  const turno = propio(ctx, 'turno', d.turno_id)
  if (turno.cerrado) throw new ErrorNegocio('El turno ya está cerrado.')
  if (d.medio === 'cuenta_corriente' && !orig.cliente_id) throw new ErrorNegocio('La venta no tiene cliente para acreditarle la devolución.')
  if (new Set(d.items.map((i) => i.item_id)).size !== d.items.length) throw new ErrorNegocio('Hay ítems repetidos.')
  const lineas = d.items.map((x) => {
    const i = base.uno('SELECT * FROM venta_item WHERE id = ? AND venta_id = ?', x.item_id, orig.id)
    if (!i) throw new ErrorNegocio('El ítem no es de esta venta.', 404)
    const ya = base.uno('SELECT COALESCE(SUM(cantidad),0) c, COALESCE(SUM(total),0) t FROM venta_item WHERE item_origen = ?', i.id)!
    if (ya.c + x.cantidad > i.cantidad) throw new ErrorNegocio(`De "${i.nombre}" solo quedan ${cantidadTexto(i.cantidad - ya.c)} por devolver.`)
    // La última devolución se lleva el resto, para que la suma dé exactamente lo cobrado.
    const total = ya.c + x.cantidad === i.cantidad ? i.total - ya.t : Math.round((i.total * x.cantidad) / i.cantidad)
    return { i, cantidad: x.cantidad, total }
  })
  const total = lineas.reduce((s, l) => s + l.total, 0)
  const numero = siguienteVenta(ctx)
  const cuando = fechaReal(d.fecha)
  base.insertar('venta', { id: d.id, comercio_id, numero, tipo: 'devolucion', venta_origen: orig.id, turno_id: turno.id, caja_id: turno.caja_id, usuario_id, cliente_id: orig.cliente_id, fecha: cuando, recibida: ahora(), subtotal: total, total, motivo: d.motivo })
  for (const { i, cantidad, total: tot } of lineas) {
    base.insertar('venta_item', { venta_id: d.id, producto_id: i.producto_id, nombre: i.nombre, cantidad, precio: i.precio, desc_bp: i.desc_bp, total: tot, costo: i.costo, costo_reposicion: i.costo_reposicion, iva_bp: i.iva_bp, internos_bp: i.internos_bp, item_origen: i.id })
    moverStock(ctx, i.producto_id, 'devolucion', cantidad, { tipo: 'venta', id: d.id, nota: `Devolución de la venta ${orig.numero}` })
  }
  base.insertar('venta_pago', { venta_id: d.id, medio: d.medio, base: total, monto: total })
  if (d.medio === 'cuenta_corriente') base.insertar('cuenta_mov', { comercio_id, cliente_id: orig.cliente_id, tipo: 'devolucion', monto: -total, turno_id: turno.id, ref_id: d.id, nota: `Devolución de la venta ${orig.numero}`, usuario_id, fecha: cuando })
  auditar(ctx, 'devolucion', `Devolución de ${pesos(total)} de la venta ${orig.numero}: ${d.motivo}`, d.id)
  if (total > 0 && base.uno('SELECT 1 FROM comprobante WHERE venta_id = ?', orig.id)) crearComprobante(ctx, d.id, orig.id)
  return { venta_id: d.id, numero, total }
}

function cobrarCuenta(ctx: Contexto, d: z.infer<typeof DatosCobro>) {
  const c = propio(ctx, 'cliente', d.cliente_id)
  const t = propio(ctx, 'turno', d.turno_id)
  if (t.cerrado) throw new ErrorNegocio('El turno ya está cerrado.')
  if (d.medio === 'cuenta_corriente') throw new ErrorNegocio('Elegí con qué paga el cliente.')
  ctx.base.insertar('cuenta_mov', { comercio_id: ctx.comercio_id, cliente_id: c.id, tipo: 'pago', monto: -d.monto, medio: d.medio, turno_id: t.id, ref_id: d.id, nota: d.nota || 'Pago a cuenta', usuario_id: ctx.usuario_id, fecha: fechaReal(d.fecha) })
  return { saldo: c.saldo - d.monto }
}

const OPERACIONES = {
  turno: [DatosTurno, abrirTurno],
  movimiento: [DatosMovimiento, movimientoCaja],
  venta: [DatosVenta, registrarVenta],
  devolucion: [DatosDevolucion, registrarDevolucion],
  cobro_cuenta: [DatosCobro, cobrarCuenta],
} as const
export type TipoOperacion = keyof typeof OPERACIONES

/** Aplica una operación una sola vez. Si la caja la reenvía, devuelve el resultado original. */
export function operar(ctx: Contexto, op: { id: string; tipo: TipoOperacion; datos: unknown }): { ok: true; resultado: unknown } | { ok: false; error: string } {
  try {
    exigir(ctx, 'vender')
    return ctx.base.tx(() => {
      const previa = ctx.base.uno('SELECT resultado FROM operacion WHERE comercio_id = ? AND id = ?', ctx.comercio_id, op.id)
      if (previa) return { ok: true as const, resultado: JSON.parse(previa.resultado) }
      const def = OPERACIONES[op.tipo]
      if (!def) throw new ErrorNegocio('Operación desconocida.')
      const datos = def[0].parse(op.datos)
      if (datos.id !== op.id) throw new ErrorNegocio('La operación está mal formada.')
      const resultado = (def[1] as (c: Contexto, d: unknown) => unknown)(ctx, datos)
      ctx.base.insertar('operacion', { comercio_id: ctx.comercio_id, id: op.id, tipo: op.tipo, resultado: JSON.stringify(resultado), fecha: ahora() })
      return { ok: true as const, resultado }
    })
  } catch (e) {
    if (e instanceof ErrorNegocio) return { ok: false, error: e.message }
    if (e instanceof z.ZodError) return { ok: false, error: `Datos inválidos: ${e.issues[0]?.path.join('.')} ${e.issues[0]?.message}` }
    console.error('Error en operación', op.tipo, op.id, e)
    throw e
  }
}

/** Lo que debería haber en la caja por cada medio de pago. */
export function esperadoTurno(ctx: Contexto, turno_id: string): Record<string, number> {
  const { base } = ctx
  const t = propio(ctx, 'turno', turno_id)
  const r: Record<string, number> = { efectivo: t.monto_inicial }
  for (const f of base.todos(`SELECT p.medio, SUM(CASE v.tipo WHEN 'venta' THEN p.monto ELSE -p.monto END) m FROM venta_pago p JOIN venta v ON v.id = p.venta_id WHERE v.turno_id = ? GROUP BY p.medio`, turno_id)) r[f.medio] = (r[f.medio] ?? 0) + f.m
  for (const f of base.todos(`SELECT medio, SUM(-monto) m FROM cuenta_mov WHERE turno_id = ? AND tipo = 'pago' GROUP BY medio`, turno_id)) r[f.medio] = (r[f.medio] ?? 0) + f.m
  r.efectivo! += base.uno(`SELECT COALESCE(SUM(CASE tipo WHEN 'ingreso' THEN monto ELSE -monto END), 0) m FROM caja_mov WHERE turno_id = ?`, turno_id)!.m
  return r
}

export function cerrarTurno(ctx: Contexto, turno_id: string, contado: Record<string, number>, nota: string) {
  return ctx.base.tx(() => {
    const t = propio(ctx, 'turno', turno_id)
    if (t.cerrado) throw new ErrorNegocio('El turno ya estaba cerrado.', 409)
    if (t.usuario_id !== ctx.usuario_id) exigir(ctx, 'abrir_cajon')
    const esperado = esperadoTurno(ctx, turno_id)
    // El fiado no se cuenta: no es dinero en la caja.
    const medios = Object.keys(esperado).filter((m) => m !== 'cuenta_corriente')
    const real = Object.fromEntries(medios.map((m) => [m, contado[m] ?? (m === 'efectivo' ? 0 : esperado[m]!)]))
    const diferencia = medios.reduce((s, m) => s + real[m]! - esperado[m]!, 0)
    ctx.base.correr('UPDATE turno SET cerrado = ?, cerrado_por = ?, esperado = ?, contado = ?, diferencia = ?, nota = ? WHERE id = ?', ahora(), ctx.usuario_id, JSON.stringify(esperado), JSON.stringify(real), diferencia, nota, turno_id)
    if (medios.some((m) => real[m] !== esperado[m])) auditar(ctx, 'turno', `Cierre con diferencia de ${pesos(diferencia)}`, turno_id, true)
    return { esperado, contado: real, diferencia }
  })
}

export function verVenta(ctx: Contexto, venta_id: string) {
  const { base } = ctx
  const v = propio(ctx, 'venta', venta_id)
  const items = base.todos(`SELECT i.id, i.nombre, i.cantidad, i.precio, i.desc_bp, i.total, COALESCE((SELECT SUM(cantidad) FROM venta_item d WHERE d.item_origen = i.id), 0) devuelto FROM venta_item i WHERE venta_id = ?`, v.id)
  const pagos = base.todos('SELECT medio, monto, ajuste_bp, recibido, pago_electronico_id FROM venta_pago WHERE venta_id = ?', v.id)
  const comp = base.uno('SELECT id, clase, letra, punto_venta, numero, estado, cae, cae_vence, error, ambiente, neto, iva FROM comprobante WHERE venta_id = ?', v.id)
  return {
    ...v, items, pagos, comprobante: comp ?? null,
    cliente: v.cliente_id ? base.uno('SELECT id, nombre, documento, condicion_iva, telefono, email FROM cliente WHERE id = ?', v.cliente_id) : null,
    vendedor: base.uno('SELECT nombre FROM usuario WHERE id = ?', v.usuario_id)!.nombre, caja: base.uno('SELECT nombre FROM caja WHERE id = ?', v.caja_id)!.nombre,
    devoluciones: base.todos('SELECT id, numero, total, fecha FROM venta WHERE venta_origen = ?', v.id),
  }
}
