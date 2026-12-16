import { MEDIOS, type Medio } from '../compartido/venta.ts'
import { finDia, inicioDia, type Contexto, type Fila } from './base.ts'
import { descripcionComprobante, nombreCondicion } from './fiscal.ts'
import type { Hoja } from './planilla.ts'

// Las devoluciones restan; el día y la hora son los de Argentina (UTC-3 fijo).
const SIGNO = `(CASE v.tipo WHEN 'venta' THEN 1 ELSE -1 END)`
const DIA = `date(v.fecha, '-3 hours')`

export function ventas(ctx: Contexto, desde: string, hasta: string) {
  const { base, comercio_id } = ctx
  const r: [string, string, string] = [comercio_id, inicioDia(desde), finDia(hasta)]
  const donde = 'v.comercio_id = ? AND v.fecha >= ? AND v.fecha < ?'
  const agrupar = (campo: string, union = '') => base.todos(`SELECT ${campo} clave, SUM(v.total * ${SIGNO}) total, SUM(v.tipo = 'venta') ventas FROM venta v ${union} WHERE ${donde} GROUP BY 1 ORDER BY 1`, ...r)
  const tot = base.uno(`SELECT COALESCE(SUM(v.total * ${SIGNO}), 0) total, COALESCE(SUM(v.tipo = 'venta'), 0) ventas, COALESCE(SUM(v.tipo = 'devolucion'), 0) devoluciones FROM venta v WHERE ${donde}`, ...r)!
  // Margen contra el costo de reposición del momento de la venta: es lo que cuesta volver a comprar.
  const margen = `SUM(i.total * ${SIGNO}) total, SUM(i.cantidad * ${SIGNO}) cantidad, SUM((i.total - i.costo_reposicion * i.cantidad / 1000) * ${SIGNO}) margen, SUM(i.costo_reposicion = 0) sin_costo`
  const productos = base.todos(`SELECT i.producto_id id, p.nombre, p.categoria, p.unidad, ${margen} FROM venta_item i JOIN venta v ON v.id = i.venta_id JOIN producto p ON p.id = i.producto_id WHERE ${donde} GROUP BY 1 ORDER BY total DESC`, ...r)
  const categorias = new Map<string, { clave: string; total: number; margen: number }>()
  for (const p of productos) {
    const c = categorias.get(p.categoria ?? '') ?? { clave: p.categoria ?? 'Sin categoría', total: 0, margen: 0 }
    c.total += p.total; c.margen += p.margen
    categorias.set(p.categoria ?? '', c)
  }
  return {
    total: tot.total as number, ventas: tot.ventas as number, devoluciones: tot.devoluciones as number, margen: productos.reduce((s, p) => s + p.margen, 0),
    por_dia: agrupar(DIA), por_hora: agrupar(`CAST(strftime('%H', v.fecha, '-3 hours') AS INTEGER)`),
    por_caja: agrupar('c.nombre', 'JOIN caja c ON c.id = v.caja_id'), por_vendedor: agrupar('u.nombre', 'JOIN usuario u ON u.id = v.usuario_id'),
    por_medio: base.todos(`SELECT p.medio clave, SUM(p.monto * ${SIGNO}) total, COUNT(*) ventas FROM venta_pago p JOIN venta v ON v.id = p.venta_id WHERE ${donde} GROUP BY 1 ORDER BY 2 DESC`, ...r).map((f) => ({ ...f, clave: MEDIOS[f.clave as Medio] })),
    por_categoria: [...categorias.values()].sort((a, b) => b.total - a.total), productos,
  }
}

export function stockValorizado(ctx: Contexto) {
  const t = ctx.base.uno(`SELECT COALESCE(SUM(MAX(stock,0) * costo_reposicion / 1000),0) costo, COALESCE(SUM(MAX(stock,0) * precio / 1000),0) venta, COUNT(*) productos, COALESCE(SUM(stock < 0),0) negativos, COALESCE(SUM(stock <= stock_minimo AND stock_minimo > 0),0) bajo_minimo FROM producto WHERE comercio_id = ? AND activo = 1`, ctx.comercio_id)!
  return { ...t, por_categoria: ctx.base.todos(`SELECT COALESCE(categoria,'Sin categoría') clave, SUM(MAX(stock,0) * costo_reposicion / 1000) costo, SUM(MAX(stock,0) * precio / 1000) venta FROM producto WHERE comercio_id = ? AND activo = 1 GROUP BY 1 ORDER BY 2 DESC`, ctx.comercio_id) }
}

export const sinMovimiento = (ctx: Contexto, dias: number): Fila[] =>
  ctx.base.todos(`SELECT p.id, p.codigo, p.nombre, p.stock, p.unidad, p.stock * p.costo_reposicion / 1000 inmovilizado, (SELECT MAX(v.fecha) FROM venta_item i JOIN venta v ON v.id = i.venta_id WHERE i.producto_id = p.id) ultima
    FROM producto p WHERE p.comercio_id = ? AND p.activo = 1 AND p.stock > 0 AND p.creado < ?
    AND NOT EXISTS (SELECT 1 FROM venta_item i JOIN venta v ON v.id = i.venta_id WHERE i.producto_id = p.id AND v.fecha >= ?) ORDER BY inmovilizado DESC LIMIT 500`,
    ctx.comercio_id, ...(Array(2).fill(new Date(Date.now() - dias * 86400_000).toISOString()) as [string, string]))

const plata = (c: number) => c / 100
const signo = (c: Fila) => (c.clase === 'nota_credito' ? -1 : 1)

function comprobantes(ctx: Contexto, desde: string, hasta: string) {
  return ctx.base.todos(`SELECT c.*, v.numero venta FROM comprobante c JOIN venta v ON v.id = c.venta_id WHERE c.comercio_id = ? AND COALESCE(c.autorizado, c.creado) >= ? AND COALESCE(c.autorizado, c.creado) < ? ORDER BY COALESCE(c.autorizado, c.creado)`, ctx.comercio_id, inicioDia(desde), finDia(hasta))
}
const dia = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/')

/** Paquete mensual para el contador: libro IVA ventas, libro IVA compras y listado de comprobantes. */
export function libroContador(ctx: Contexto, desde: string, hasta: string): Hoja[] {
  const com = ctx.base.uno('SELECT ambiente_fiscal FROM comercio WHERE id = ?', ctx.comercio_id)!
  const todos = comprobantes(ctx, desde, hasta)
  const autorizados = todos.filter((c) => c.estado === 'autorizado' && c.ambiente === com.ambiente_fiscal)
  const tasas = [...new Set(autorizados.flatMap((c) => (JSON.parse(c.datos).alicuotas as { iva_bp: number }[]).map((a) => a.iva_bp)))].filter((t) => t > 0).sort((a, b) => b - a)
  const prueba = com.ambiente_fiscal !== 'produccion'
  const ventasFilas = autorizados.map((c) => {
    const d = JSON.parse(c.datos), s = signo(c)
    const de = (bp: number, k: 'neto' | 'iva') => plata(s * d.alicuotas.filter((a: Fila) => a.iva_bp === bp).reduce((x: number, a: Fila) => x + a[k], 0))
    return [dia(c.autorizado), c.clase === 'factura' ? 'Factura' : 'Nota de crédito', c.letra, c.punto_venta, c.numero, d.receptor.documento, d.receptor.nombre, nombreCondicion(d.receptor.condicion_iva), ...tasas.flatMap((t) => [de(t, 'neto'), de(t, 'iva')]), de(0, 'neto'), plata(s * c.internos), plata(s * c.total), c.cae]
  })
  const compras = ctx.base.todos('SELECT c.*, p.nombre, p.cuit FROM compra c JOIN proveedor p ON p.id = c.proveedor_id WHERE c.comercio_id = ? AND c.fecha >= ? AND c.fecha <= ? ORDER BY c.fecha', ctx.comercio_id, desde, hasta)
  const aviso = prueba ? ' (PRUEBA)' : ''
  return [
    { nombre: `IVA Ventas${aviso}`, filas: [['Fecha', 'Tipo', 'Letra', 'Punto de venta', 'Número', 'CUIT/DNI', 'Cliente', 'Condición IVA', ...tasas.flatMap((t) => [`Neto ${t / 100} %`, `IVA ${t / 100} %`]), 'Sin IVA discriminado', 'Impuestos internos', 'Total', 'CAE'], ...ventasFilas] },
    { nombre: 'IVA Compras', filas: [['Fecha', 'Comprobante', 'Número', 'CUIT', 'Proveedor', 'Neto', 'IVA', 'Total'], ...compras.map((c) => [c.fecha.split('-').reverse().join('/'), c.comprobante_tipo, c.comprobante_numero, c.cuit ?? '', c.nombre, plata(c.neto), plata(c.iva), plata(c.total)])] },
    { nombre: `Comprobantes${aviso}`, filas: [['Fecha', 'Comprobante', 'Venta', 'Estado', 'Ambiente', 'Total', 'CAE', 'Vencimiento CAE', 'Error'], ...todos.map((c) => [dia(c.autorizado ?? c.creado), descripcionComprobante(c), c.venta, c.estado, c.ambiente, plata(signo(c) * c.total), c.cae ?? '', c.cae_vence ?? '', c.error ?? ''])] },
  ]
}

export function hojasVentas(ctx: Contexto, desde: string, hasta: string): Hoja[] {
  const r = ventas(ctx, desde, hasta)
  const simple = (nombre: string, titulo: string, f: Fila[]): Hoja => ({ nombre, filas: [[titulo, 'Total', 'Operaciones'], ...f.map((x) => [x.clave, plata(x.total), x.ventas])] })
  return [
    simple('Por día', 'Día', r.por_dia), simple('Por hora', 'Hora', r.por_hora), simple('Por caja', 'Caja', r.por_caja), simple('Por vendedor', 'Vendedor', r.por_vendedor), simple('Por medio de pago', 'Medio', r.por_medio),
    { nombre: 'Por producto', filas: [['Producto', 'Categoría', 'Cantidad', 'Total', 'Margen'], ...r.productos.map((p) => [p.nombre, p.categoria ?? '', p.cantidad / 1000, plata(p.total), p.sin_costo ? null : plata(Math.round(p.margen))])] },
  ]
}
