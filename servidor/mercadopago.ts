/** Cobros con Mercado Pago por la API de Orders: terminal Point y QR dinámico. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { ahora, auditar, ErrorNegocio, leerSecreto, nuevoId, propio, type Base, type Contexto, type Fila } from './base.ts'

const API = () => process.env.MP_API_URL ?? 'https://api.mercadopago.com'

async function pedir(token: string, metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown, idempotencia?: string): Promise<Fila> {
  let r: Response
  try {
    r = await fetch(API() + ruta, {
      method: metodo, signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(idempotencia && { 'X-Idempotency-Key': idempotencia }) },
      ...(cuerpo !== undefined && { body: JSON.stringify(cuerpo) }),
    })
  } catch { throw new ErrorNegocio('No se pudo conectar con Mercado Pago. Cobrá con otro medio o probá de nuevo.') }
  const j = (await r.json().catch(() => ({}))) as Fila
  if (!r.ok) {
    console.error('Mercado Pago respondió', r.status, JSON.stringify(j).slice(0, 500))
    throw new ErrorNegocio(r.status === 401 ? 'La credencial de Mercado Pago no es válida.' : `Mercado Pago rechazó la operación: ${j.errors?.[0]?.message ?? j.message ?? `código ${r.status}`}`)
  }
  return j
}

function estadoInterno(o: Fila): 'pendiente' | 'aprobado' | 'rechazado' | 'reembolsado' {
  if (o.status === 'processed') return 'aprobado'
  if (o.status === 'refunded') return 'reembolsado'
  if (['canceled', 'cancelled', 'failed', 'expired'].includes(o.status)) return 'rechazado'
  return 'pendiente'
}

export async function crearCobro(ctx: Contexto, d: { caja_id: string; monto: number; tipo: 'qr' | 'point' }): Promise<Fila> {
  if (!Number.isSafeInteger(d.monto) || d.monto <= 0) throw new ErrorNegocio('El importe no es válido.')
  const caja = propio(ctx, 'caja', d.caja_id)
  const token = leerSecreto(ctx.base, ctx.comercio_id, 'mercadopago:token')
  const ambiente = ctx.base.uno('SELECT ambiente_fiscal FROM comercio WHERE id = ?', ctx.comercio_id)!.ambiente_fiscal
  if (!token && ambiente === 'produccion') throw new ErrorNegocio('Falta conectar Mercado Pago en Configuración.')
  if (token && d.tipo === 'point' && !caja.terminal_point) throw new ErrorNegocio('Esta caja no tiene una terminal Point asignada.')
  if (token && d.tipo === 'qr' && !caja.pos_qr) throw new ErrorNegocio('Esta caja no tiene un código de caja de Mercado Pago para el QR.')
  const id = nuevoId()
  ctx.base.insertar('pago_electronico', { id, comercio_id: ctx.comercio_id, caja_id: caja.id, tipo: d.tipo, monto: d.monto, estado: 'pendiente', simulado: !token, creado: ahora(), actualizado: ahora() })
  if (!token) {
    ctx.base.correr('UPDATE pago_electronico SET qr = ? WHERE id = ?', `PAGO DE PRUEBA ${id}`, id)
    return propio(ctx, 'pago_electronico', id)
  }
  const importe = (d.monto / 100).toFixed(2)
  try {
    const o = await pedir(token, 'POST', '/v1/orders', {
      type: d.tipo, external_reference: id, expiration_time: 'PT15M', description: 'Venta en mostrador',
      ...(d.tipo === 'qr' && { total_amount: importe }),
      config: d.tipo === 'qr' ? { qr: { external_pos_id: caja.pos_qr, mode: 'dynamic' } } : { point: { terminal_id: caja.terminal_point, print_on_terminal: 'no_ticket' } },
      transactions: { payments: [{ amount: importe }] },
    }, id)
    ctx.base.correr('UPDATE pago_electronico SET externo_id = ?, qr = ?, actualizado = ? WHERE id = ?', o.id, o.type_response?.qr_data ?? o.qr_data ?? null, ahora(), id)
  } catch (e) {
    ctx.base.correr(`UPDATE pago_electronico SET estado = 'rechazado', actualizado = ? WHERE id = ?`, ahora(), id)
    throw e
  }
  return propio(ctx, 'pago_electronico', id)
}

/** La verdad siempre se lee de la API de Mercado Pago; la notificación solo avisa que hay que mirar. */
export async function actualizarCobro(base: Base, p: Fila): Promise<Fila> {
  if (p.simulado || !p.externo_id || p.estado === 'reembolsado') return p
  const token = leerSecreto(base, p.comercio_id, 'mercadopago:token')
  if (!token) return p
  const o = await pedir(token, 'GET', `/v1/orders/${encodeURIComponent(p.externo_id)}`)
  if (o.external_reference !== p.id) throw new ErrorNegocio('El pago no corresponde a este cobro.')
  let estado = estadoInterno(o)
  if (estado === 'aprobado') {
    const pagado = Math.round(Number(o.total_paid_amount ?? o.total_amount ?? o.transactions?.payments?.[0]?.amount) * 100)
    if (pagado < p.monto) {
      estado = 'pendiente'
      base.insertar('auditoria', { comercio_id: p.comercio_id, accion: 'pago', detalle: 'Mercado Pago informó un pago menor al pedido', ref_id: p.id, alerta: 1, fecha: ahora() })
    }
  }
  base.correr('UPDATE pago_electronico SET estado = ?, actualizado = ? WHERE id = ?', estado, ahora(), p.id)
  return base.uno('SELECT * FROM pago_electronico WHERE id = ?', p.id)!
}

export function simularCobro(ctx: Contexto, id: string, estado: 'aprobado' | 'rechazado') {
  const p = propio(ctx, 'pago_electronico', id)
  if (!p.simulado) throw new ErrorNegocio('Este cobro es real: no se puede simular.')
  if (p.estado === 'pendiente') ctx.base.correr('UPDATE pago_electronico SET estado = ?, actualizado = ? WHERE id = ?', estado, ahora(), id)
}

export async function cancelarCobro(ctx: Contexto, id: string) {
  let p = propio(ctx, 'pago_electronico', id)
  if (p.estado !== 'pendiente') return p
  const token = leerSecreto(ctx.base, ctx.comercio_id, 'mercadopago:token')
  if (!p.simulado && p.externo_id && token) {
    try { await pedir(token, 'POST', `/v1/orders/${encodeURIComponent(p.externo_id)}/cancel`, undefined, `cancelar-${id}`) } catch { /* pudo haberse pagado justo ahora: se vuelve a consultar */ }
    p = await actualizarCobro(ctx.base, p)
    if (p.estado !== 'pendiente') return p
    throw new ErrorNegocio('El cobro sigue activo en la terminal. Cancelalo desde ahí.')
  }
  ctx.base.correr(`UPDATE pago_electronico SET estado = 'rechazado', actualizado = ? WHERE id = ?`, ahora(), id)
  return propio(ctx, 'pago_electronico', id)
}

export function firmaValida(secreto: string, firma: string | undefined, requestId: string | undefined, dataId: string): boolean {
  const partes = Object.fromEntries((firma ?? '').split(',').map((p) => p.trim().split('=') as [string, string]))
  if (!partes.ts || !partes.v1) return false
  const manifiesto = `id:${dataId.toLowerCase()};${requestId ? `request-id:${requestId};` : ''}ts:${partes.ts};`
  const esperado = createHmac('sha256', secreto).update(manifiesto).digest()
  const recibido = Buffer.from(partes.v1, 'hex')
  return recibido.length === esperado.length && timingSafeEqual(recibido, esperado)
}

export async function notificacion(base: Base, comercio_id: string, dataId: string, firma?: string, requestId?: string): Promise<void> {
  const secreto = leerSecreto(base, comercio_id, 'mercadopago:webhook')
  if (!secreto || !firmaValida(secreto, firma, requestId, dataId)) throw new ErrorNegocio('Firma inválida.', 401)
  const p = base.uno('SELECT * FROM pago_electronico WHERE externo_id = ? AND comercio_id = ?', dataId, comercio_id)
  if (p) await actualizarCobro(base, p)
}

export async function terminales(ctx: Contexto) {
  const token = leerSecreto(ctx.base, ctx.comercio_id, 'mercadopago:token')
  if (!token) throw new ErrorNegocio('Primero guardá la credencial de Mercado Pago.')
  const r = await pedir(token, 'GET', '/terminals/v1/list?limit=50&offset=0')
  return (r.data?.terminals ?? []).map((t: Fila) => ({ id: t.id, modo: t.operating_mode, pos_qr: t.external_pos_id }))
}

/** Pagos aprobados que quedaron sin venta (se cerró la caja en el medio): hay que resolverlos a mano. */
export const pagosSinVenta = (ctx: Contexto) =>
  ctx.base.todos(`SELECT p.*, c.nombre caja FROM pago_electronico p JOIN caja c ON c.id = p.caja_id WHERE p.comercio_id = ? AND p.estado = 'aprobado' AND p.venta_id IS NULL AND p.creado < ? ORDER BY p.creado DESC`, ctx.comercio_id, new Date(Date.now() - 120_000).toISOString())

export function auditarCredencial(ctx: Contexto) { auditar(ctx, 'configuracion', 'Se cambió la credencial de Mercado Pago') }
