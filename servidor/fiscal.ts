/**
 * Facturación electrónica detrás de FiscalProvider. La venta nunca espera a ARCA: el comprobante
 * se crea pendiente y una cola lo autoriza en segundo plano, con reintentos y numeración sin huecos.
 */
import { letraComprobante, CONDICIONES, type CondicionIva } from '../compartido/venta.ts'
import { cuitValido, pesos } from '../compartido/dinero.ts'
import { ahora, diaLocal, ErrorNegocio, leerSecreto, nuevoId, propio, type Base, type Contexto, type Fila } from './base.ts'

export interface Alicuota { iva_bp: number; neto: number; iva: number; internos: number }
export interface SolicitudFiscal {
  /** Estable entre reintentos: el proveedor debe usarlo para no emitir dos veces. */
  idempotencia: string
  ambiente: 'homologacion' | 'produccion'
  emisor: { cuit: string; razon_social: string; condicion_iva: CondicionIva }
  receptor: { nombre: string; documento: string; condicion_iva: CondicionIva; domicilio: string }
  clase: 'factura' | 'nota_credito'
  letra: 'A' | 'B' | 'C'
  punto_venta: number
  numero: number
  fecha: string
  items: { descripcion: string; cantidad: number; total: number; iva_bp: number }[]
  alicuotas: Alicuota[]
  neto: number
  iva: number
  internos: number
  total: number
  asociado?: { clase: 'factura'; letra: string; punto_venta: number; numero: number }
}
export type RespuestaFiscal =
  | { estado: 'autorizado'; cae: string; cae_vence: string; crudo?: unknown }
  | { estado: 'rechazado'; error: string; crudo?: unknown }

/** Si `emitir` lanza, se entiende que no se sabe qué pasó y se reintenta con el mismo número y la misma idempotencia. */
export interface FiscalProvider {
  readonly nombre: string
  readonly ambientes: readonly ('homologacion' | 'produccion')[]
  emitir(s: SolicitudFiscal, credencial: string | null, corte: AbortSignal): Promise<RespuestaFiscal>
}

/** Para homologación y demos. Aplica las validaciones básicas, pero el CAE es inventado y no tiene valor fiscal. */
export const proveedorSimulado: FiscalProvider = {
  nombre: 'simulado',
  ambientes: ['homologacion'],
  async emitir(s) {
    if (s.letra === 'A' && !cuitValido(s.receptor.documento)) return { estado: 'rechazado', error: 'Para factura A el cliente necesita un CUIT válido.' }
    if (s.neto + s.iva + s.internos !== s.total) return { estado: 'rechazado', error: 'Los importes no suman el total.' }
    const cae = '9' + String(Math.abs([...s.idempotencia].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))).padStart(13, '0')
    return { estado: 'autorizado', cae, cae_vence: diaLocal(new Date(Date.now() + 10 * 86400_000).toISOString()) }
  },
}

const proveedores = new Map<string, FiscalProvider>([[proveedorSimulado.nombre, proveedorSimulado]])
export const registrarProveedor = (p: FiscalProvider) => void proveedores.set(p.nombre, p)
export const proveedoresFiscales = () => [...proveedores.values()].map((p) => ({ nombre: p.nombre, ambientes: p.ambientes }))
export function validarAmbiente(nombre: string, ambiente: 'homologacion' | 'produccion') {
  const p = proveedores.get(nombre)
  if (!p) throw new ErrorNegocio('Ese proveedor de facturación no está instalado.')
  if (!p.ambientes.includes(ambiente)) throw new ErrorNegocio('El proveedor simulado solo sirve para pruebas. Para pasar a producción hay que conectar un proveedor de facturación real.')
}

/** Los precios de mostrador son finales: el IVA y los internos se discriminan hacia adentro. */
export function desglosar(items: { total: number; iva_bp: number; internos_bp: number }[], conIva: boolean): Alicuota[] {
  if (!conIva) return [{ iva_bp: 0, neto: items.reduce((s, i) => s + i.total, 0), iva: 0, internos: 0 }]
  const m = new Map<string, { iva_bp: number; internos_bp: number; total: number }>()
  for (const i of items) {
    const k = `${i.iva_bp}/${i.internos_bp}`
    const g = m.get(k) ?? { iva_bp: i.iva_bp, internos_bp: i.internos_bp, total: 0 }
    g.total += i.total
    m.set(k, g)
  }
  const porIva = new Map<number, Alicuota>()
  for (const g of m.values()) {
    const neto = Math.round((g.total * 10000) / (10000 + g.iva_bp + g.internos_bp))
    const internos = Math.round((neto * g.internos_bp) / 10000)
    const a = porIva.get(g.iva_bp) ?? { iva_bp: g.iva_bp, neto: 0, iva: 0, internos: 0 }
    a.neto += neto; a.internos += internos; a.iva += g.total - neto - internos
    porIva.set(g.iva_bp, a)
  }
  // Una venta exenta no puede dejar el redondeo en el IVA.
  for (const a of porIva.values()) if (a.iva_bp === 0 && a.iva) { a.neto += a.iva; a.iva = 0 }
  return [...porIva.values()].sort((a, b) => b.iva_bp - a.iva_bp)
}

export function crearComprobante(ctx: Contexto, venta_id: string, asociadoVenta?: string) {
  const { base, comercio_id } = ctx
  const com = base.uno('SELECT * FROM comercio WHERE id = ?', comercio_id)!
  const v = propio(ctx, 'venta', venta_id)
  const caja = propio(ctx, 'caja', v.caja_id)
  const cli = v.cliente_id ? propio(ctx, 'cliente', v.cliente_id) : undefined
  const asociado = asociadoVenta ? base.uno('SELECT * FROM comprobante WHERE venta_id = ?', asociadoVenta) : undefined
  const receptor = asociado ? JSON.parse(asociado.datos).receptor
    : { nombre: cli?.nombre ?? 'Consumidor final', documento: (cli?.documento ?? '').replace(/\D/g, ''), condicion_iva: cli?.condicion_iva ?? 'consumidor_final', domicilio: cli?.domicilio ?? '' }
  const letra = asociado?.letra ?? letraComprobante(com.condicion_iva, receptor.condicion_iva)
  const items = base.todos('SELECT nombre, cantidad, total, iva_bp, internos_bp FROM venta_item WHERE venta_id = ?', venta_id)
  const alicuotas = desglosar(items as never, letra !== 'C')
  const sumar = (k: 'neto' | 'iva' | 'internos') => alicuotas.reduce((s, a) => s + a[k], 0)
  let error: string | null = null
  if (letra === 'A' && !cuitValido(receptor.documento)) error = 'Para factura A el cliente necesita un CUIT válido.'
  if (!asociado && letra !== 'A' && !receptor.documento && v.total >= com.tope_consumidor_final) error = `Desde ${pesos(com.tope_consumidor_final)} hay que identificar al cliente con DNI o CUIT.`
  base.insertar('comprobante', {
    id: nuevoId(), comercio_id, venta_id, clase: asociado ? 'nota_credito' : 'factura', letra, punto_venta: asociado?.punto_venta ?? caja.punto_venta,
    ambiente: com.ambiente_fiscal, proveedor: com.proveedor_fiscal, estado: error ? 'rechazado' : 'pendiente', error,
    datos: JSON.stringify({ receptor, alicuotas, items: items.map((i) => ({ descripcion: i.nombre, cantidad: i.cantidad, total: i.total, iva_bp: i.iva_bp })) }),
    neto: sumar('neto'), iva: sumar('iva'), internos: sumar('internos'), total: v.total, asociado_id: asociado?.id, proximo_intento: ahora(), creado: ahora(),
  })
}

/** Vuelve a la cola un comprobante rechazado, tomando los datos del cliente como están ahora. */
export function reintentarComprobante(ctx: Contexto, id: string) {
  const c = propio(ctx, 'comprobante', id)
  if (c.estado !== 'rechazado') throw new ErrorNegocio('Solo se puede reintentar un comprobante rechazado.')
  const v = propio(ctx, 'venta', c.venta_id)
  const datos = JSON.parse(c.datos)
  if (c.clase === 'factura') {
    const com = ctx.base.uno('SELECT condicion_iva, tope_consumidor_final FROM comercio WHERE id = ?', ctx.comercio_id)!
    if (v.cliente_id) {
      const cli = propio(ctx, 'cliente', v.cliente_id)
      datos.receptor = { nombre: cli.nombre, documento: cli.documento.replace(/\D/g, ''), condicion_iva: cli.condicion_iva, domicilio: cli.domicilio }
    }
    const letra = letraComprobante(com.condicion_iva, datos.receptor.condicion_iva)
    if (letra === 'A' && !cuitValido(datos.receptor.documento)) throw new ErrorNegocio('El cliente sigue sin un CUIT válido. Corregí su ficha primero.')
    if (letra !== 'A' && !datos.receptor.documento && c.total >= com.tope_consumidor_final) throw new ErrorNegocio('Falta identificar al cliente.')
    ctx.base.correr('UPDATE comprobante SET letra = ? WHERE id = ?', letra, id)
  }
  ctx.base.correr(`UPDATE comprobante SET estado = 'pendiente', error = NULL, numero = NULL, datos = ?, proximo_intento = ? WHERE id = ?`, JSON.stringify(datos), ahora(), id)
}

async function procesarUno(base: Base, c: Fila, tiempo: number) {
  const prov = proveedores.get(c.proveedor)
  const com = base.uno('SELECT * FROM comercio WHERE id = ?', c.comercio_id)!
  if (!prov) { posponer(base, c, `El proveedor de facturación "${c.proveedor}" no está instalado.`); return }
  const asociado = c.asociado_id ? base.uno('SELECT * FROM comprobante WHERE id = ?', c.asociado_id)! : undefined
  // Una nota de crédito necesita el número de la factura original.
  if (asociado && asociado.estado !== 'autorizado') { posponer(base, c, 'Espera a que se autorice la factura original.', false); return }
  // El número queda reservado antes de salir a la red: si se corta, el reintento usa el mismo.
  const numero: number = c.numero ?? base.uno('SELECT COALESCE(MAX(numero), 0) + 1 n FROM comprobante WHERE comercio_id = ? AND ambiente = ? AND clase = ? AND letra = ? AND punto_venta = ?', c.comercio_id, c.ambiente, c.clase, c.letra, c.punto_venta)!.n
  base.correr('UPDATE comprobante SET numero = ?, intentos = intentos + 1 WHERE id = ?', numero, c.id)
  const d = JSON.parse(c.datos)
  const s: SolicitudFiscal = {
    idempotencia: c.id, ambiente: c.ambiente, emisor: { cuit: com.cuit, razon_social: com.razon_social, condicion_iva: com.condicion_iva }, receptor: d.receptor,
    clase: c.clase, letra: c.letra, punto_venta: c.punto_venta, numero, fecha: diaLocal(), items: d.items, alicuotas: d.alicuotas, neto: c.neto, iva: c.iva, internos: c.internos, total: c.total,
    ...(asociado && { asociado: { clase: 'factura' as const, letra: asociado.letra, punto_venta: asociado.punto_venta, numero: asociado.numero } }),
  }
  const registrar = (respuesta: unknown) => base.insertar('fiscal_registro', { comercio_id: c.comercio_id, comprobante_id: c.id, fecha: ahora(), pedido: JSON.stringify(s), respuesta: JSON.stringify(respuesta) })
  try {
    const corte = AbortSignal.timeout(tiempo)
    const r = await Promise.race([
      prov.emitir(s, leerSecreto(base, c.comercio_id, `fiscal:${c.proveedor}`), corte),
      new Promise<never>((_, no) => corte.addEventListener('abort', () => no(new Error('El proveedor no respondió a tiempo')))),
    ])
    base.tx(() => {
      registrar(r)
      if (r.estado === 'autorizado') base.correr(`UPDATE comprobante SET estado = 'autorizado', cae = ?, cae_vence = ?, autorizado = ?, error = NULL WHERE id = ?`, r.cae, r.cae_vence, ahora(), c.id)
      else {
        // Un rechazo no consume número: se libera para el próximo comprobante.
        base.correr(`UPDATE comprobante SET estado = 'rechazado', error = ?, numero = NULL WHERE id = ?`, r.error, c.id)
        base.insertar('auditoria', { comercio_id: c.comercio_id, accion: 'comprobante', detalle: `Comprobante rechazado: ${r.error}`, ref_id: c.venta_id, alerta: 1, fecha: ahora() })
      }
    })
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    registrar({ excepcion: m })
    posponer(base, c, m)
  }
}

function posponer(base: Base, c: Fila, error: string, creciente = true) {
  const espera = creciente ? Math.min(3600, 10 * 2 ** Math.min(c.intentos, 9)) : 15
  base.correr('UPDATE comprobante SET error = ?, proximo_intento = ? WHERE id = ?', error, new Date(Date.now() + espera * 1000).toISOString(), c.id)
}

let procesando: Promise<void> | null = null
/** Procesa los pendientes de a uno por serie (comercio + punto de venta + tipo), en orden de creación. */
export function procesarCola(base: Base, tiempo = 15_000): Promise<void> {
  procesando ??= (async () => {
    // Sin esta espera, una cola vacia terminaria antes de que se asigne la variable.
    await null
    try {
      const vistos = new Set<string>()
      for (;;) {
        // Si el primero de una serie está esperando reintento con número reservado, los demás de esa serie esperan.
        const c = base.todos(`SELECT * FROM comprobante c WHERE estado = 'pendiente' AND proximo_intento <= ? AND NOT EXISTS (
          SELECT 1 FROM comprobante o WHERE o.comercio_id = c.comercio_id AND o.ambiente = c.ambiente AND o.clase = c.clase AND o.letra = c.letra AND o.punto_venta = c.punto_venta
          AND o.estado = 'pendiente' AND o.numero IS NOT NULL AND o.id <> c.id) ORDER BY creado LIMIT 50`, ahora()).find((x) => !vistos.has(x.id))
        if (!c) return
        vistos.add(c.id)
        await procesarUno(base, c, tiempo)
      }
    } finally { procesando = null }
  })()
  return procesando
}

export const descripcionComprobante = (c: Fila) =>
  `${c.clase === 'factura' ? 'Factura' : 'Nota de crédito'} ${c.letra} ${String(c.punto_venta).padStart(5, '0')}-${c.numero ? String(c.numero).padStart(8, '0') : 'pendiente'}`
export const nombreCondicion = (c: string) => CONDICIONES[c as CondicionIva] ?? c
