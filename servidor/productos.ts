import { calcularPrecio, elegirRegla, margenBp, REGLA_POR_DEFECTO, type Regla } from '../compartido/precios.ts'
import { aplicarBp, pesos } from '../compartido/dinero.ts'
import { ahora, auditar, ErrorNegocio, exigir, nuevoId, propio, type Contexto, type Fila } from './base.ts'

export function reglas(ctx: Contexto): Regla[] {
  const r = ctx.base.todos('SELECT ambito, valor, margen_bp, redondeo, tope_bp FROM regla_precio WHERE comercio_id = ?', ctx.comercio_id)
  return (r.length ? r : [REGLA_POR_DEFECTO]) as unknown as Regla[]
}

/** Único camino para cambiar un precio: historial, etiqueta pendiente y auditoría quedan siempre al día. */
export function cambiarPrecio(ctx: Contexto, p: Fila, precio: number, motivo: string, lista_id?: string) {
  if (!Number.isSafeInteger(precio) || precio < 0) throw new ErrorNegocio('El precio no es válido.')
  if (precio === p.precio) return false
  const { base, comercio_id, usuario_id } = ctx
  const fecha = ahora()
  base.correr('UPDATE precio_historial SET hasta = ? WHERE producto_id = ? AND hasta IS NULL', fecha, p.id)
  base.insertar('precio_historial', { comercio_id, producto_id: p.id, precio, precio_anterior: p.precio, costo_reposicion: p.costo_reposicion, desde: fecha, motivo, lista_id, usuario_id })
  base.correr('UPDATE producto SET precio = ? WHERE id = ?', precio, p.id)
  // Se conserva el precio que todavía está en la góndola; si vuelve a ese valor, no hace falta etiqueta.
  base.correr('INSERT INTO etiqueta_pendiente VALUES (?,?,?,?) ON CONFLICT DO NOTHING', p.id, comercio_id, p.precio, fecha)
  base.correr('DELETE FROM etiqueta_pendiente WHERE producto_id = ? AND precio_anterior = ?', p.id, precio)
  auditar(ctx, 'precio', `${p.nombre}: ${pesos(p.precio)} → ${pesos(precio)} (${motivo})`, p.id)
  p.precio = precio
  return true
}

export function moverStock(ctx: Contexto, producto_id: string, tipo: 'venta' | 'compra' | 'ajuste' | 'conteo' | 'merma' | 'devolucion', cantidad: number, ref: { tipo?: string; id?: string; nota?: string } = {}) {
  if (cantidad === 0) return
  ctx.base.insertar('stock_mov', { comercio_id: ctx.comercio_id, producto_id, tipo, cantidad, ref_tipo: ref.tipo, ref_id: ref.id, nota: ref.nota ?? '', usuario_id: ctx.usuario_id, fecha: ahora() })
}

export interface DatosProducto {
  codigo?: string; nombre: string; barras?: string[]; categoria?: string | null; marca?: string | null; gondola?: string | null
  proveedor_id?: string | null; unidad?: 'unidad' | 'kg' | 'litro'; costo?: number; margen_bp?: number | null; precio?: number
  iva_bp?: number; internos_bp?: number; stock_minimo?: number; rapido?: boolean; activo?: boolean; stock_inicial?: number
}

const limpio = (t: string | null | undefined) => t?.trim() || null

export function siguienteCodigo(ctx: Contexto): string {
  const m = ctx.base.uno(`SELECT MAX(CAST(codigo AS INTEGER)) n FROM producto WHERE comercio_id = ? AND codigo GLOB '[0-9]*' AND codigo NOT GLOB '*[^0-9]*' AND length(codigo) < 7`, ctx.comercio_id)
  return String((m?.n ?? 0) + 1).padStart(4, '0')
}

function ponerBarras(ctx: Contexto, producto_id: string, nombre: string, barras: string[]) {
  const unicas = [...new Set(barras.map((b) => b.trim()).filter(Boolean))]
  ctx.base.correr('DELETE FROM producto_barras WHERE producto_id = ? AND comercio_id = ?', producto_id, ctx.comercio_id)
  for (const b of unicas) {
    const otro = ctx.base.uno('SELECT p.nombre FROM producto_barras b JOIN producto p ON p.id = b.producto_id WHERE b.comercio_id = ? AND b.barras = ?', ctx.comercio_id, b)
    if (otro) throw new ErrorNegocio(`El código de barras ${b} de "${nombre}" ya lo tiene "${otro.nombre}".`, 409)
    ctx.base.insertar('producto_barras', { comercio_id: ctx.comercio_id, barras: b, producto_id })
  }
}

function compartir(ctx: Contexto, p: Fila) {
  if (!ctx.base.uno('SELECT 1 FROM comercio WHERE id = ? AND comparte_catalogo = 1', ctx.comercio_id)) return
  for (const b of ctx.base.todos('SELECT barras FROM producto_barras WHERE producto_id = ?', p.id)) {
    // Los que empiezan con 2 son códigos internos de balanza: no identifican al producto fuera del local.
    if (/^(\d{8}|\d{12,14})$/.test(b.barras) && !/^2\d{12}$/.test(b.barras)) {
      ctx.base.correr('INSERT OR REPLACE INTO catalogo_compartido VALUES (?,?,?,?,?,?)', b.barras, ctx.comercio_id, p.nombre, p.marca, p.categoria, p.unidad)
    }
  }
}

export function compartirTodo(ctx: Contexto) {
  for (const p of ctx.base.todos('SELECT * FROM producto WHERE comercio_id = ? AND activo = 1', ctx.comercio_id)) compartir(ctx, p)
}
export function dejarDeCompartir(ctx: Contexto) {
  ctx.base.correr('DELETE FROM catalogo_compartido WHERE comercio_id = ?', ctx.comercio_id)
  ctx.base.correr('DELETE FROM emparejamiento_compartido WHERE comercio_id = ?', ctx.comercio_id)
}

export function crearProducto(ctx: Contexto, d: DatosProducto, motivo = 'alta', lista_id?: string): Fila {
  const { base, comercio_id } = ctx
  return base.tx(() => {
    if (d.proveedor_id) propio(ctx, 'proveedor', d.proveedor_id)
    const nombre = d.nombre.trim()
    if (!nombre) throw new ErrorNegocio('El producto necesita un nombre.')
    const codigo = limpio(d.codigo) ?? siguienteCodigo(ctx)
    if (base.uno('SELECT 1 FROM producto WHERE comercio_id = ? AND codigo = ?', comercio_id, codigo)) throw new ErrorNegocio(`Ya existe un producto con el código ${codigo}.`, 409)
    const id = nuevoId()
    const costo = d.costo ?? 0
    const ficha = { categoria: limpio(d.categoria), marca: limpio(d.marca), proveedor_id: d.proveedor_id ?? null, margen_bp: d.margen_bp ?? null }
    const precio = d.precio ?? (costo > 0 ? calcularPrecio(costo, 0, elegirRegla(ficha, reglas(ctx))).precio : 0)
    base.insertar('producto', {
      id, comercio_id, codigo, nombre, ...ficha, gondola: limpio(d.gondola), unidad: d.unidad ?? 'unidad', costo, costo_reposicion: costo, precio: 0,
      iva_bp: d.iva_bp ?? 2100, internos_bp: d.internos_bp ?? 0, stock_minimo: d.stock_minimo ?? 0, rapido: d.rapido ?? false, activo: d.activo ?? true, creado: ahora(),
    })
    ponerBarras(ctx, id, nombre, d.barras ?? [])
    cambiarPrecio(ctx, propio(ctx, 'producto', id), precio, motivo, lista_id)
    if (d.stock_inicial) moverStock(ctx, id, 'ajuste', d.stock_inicial, { nota: 'Stock inicial' })
    const p = propio(ctx, 'producto', id)
    compartir(ctx, p)
    return p
  })
}

export function editarProducto(ctx: Contexto, id: string, d: Partial<DatosProducto>): Fila {
  const { base } = ctx
  return base.tx(() => {
    const p = propio(ctx, 'producto', id)
    if (d.proveedor_id) propio(ctx, 'proveedor', d.proveedor_id)
    if (d.nombre !== undefined && !d.nombre.trim()) throw new ErrorNegocio('El producto necesita un nombre.')
    if (d.codigo !== undefined && base.uno('SELECT 1 FROM producto WHERE comercio_id = ? AND codigo = ? AND id <> ?', ctx.comercio_id, d.codigo.trim(), id)) throw new ErrorNegocio(`Ya existe un producto con el código ${d.codigo}.`, 409)
    if ((d.precio !== undefined && d.precio !== p.precio) || (d.costo !== undefined && d.costo !== p.costo_reposicion)) exigir(ctx, 'precios')
    const c: Record<string, string | number | null> = {}
    if (d.codigo?.trim()) c.codigo = d.codigo.trim()
    if (d.nombre !== undefined) c.nombre = d.nombre.trim()
    for (const k of ['categoria', 'marca', 'gondola'] as const) if (d[k] !== undefined) c[k] = limpio(d[k])
    for (const k of ['proveedor_id', 'unidad', 'margen_bp', 'iva_bp', 'internos_bp', 'stock_minimo'] as const) if (d[k] !== undefined) c[k] = d[k] as string | number | null
    if (d.costo !== undefined) c.costo_reposicion = d.costo
    if (d.rapido !== undefined) c.rapido = Number(d.rapido)
    if (d.activo !== undefined) c.activo = Number(d.activo)
    const k = Object.keys(c)
    if (k.length) base.correr(`UPDATE producto SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ? AND comercio_id = ?`, ...k.map((x) => c[x]!), id, ctx.comercio_id)
    if (d.barras) ponerBarras(ctx, id, p.nombre, d.barras)
    const nuevo = propio(ctx, 'producto', id)
    if (d.costo !== undefined && d.costo !== p.costo_reposicion) auditar(ctx, 'costo', `${p.nombre}: costo ${pesos(p.costo_reposicion)} → ${pesos(d.costo)}`, id)
    if (d.precio !== undefined) cambiarPrecio(ctx, nuevo, d.precio, 'manual')
    compartir(ctx, nuevo)
    return propio(ctx, 'producto', id)
  })
}

export function conMargen(p: Fila, reg: Regla[]) {
  const regla = elegirRegla(p as never, reg)
  const r = p.costo_reposicion > 0 ? calcularPrecio(p.costo_reposicion, p.precio, regla) : null
  return { margen_actual_bp: margenBp(p.precio, p.costo_reposicion), precio_sugerido: r?.objetivo ?? null, margen_objetivo_bp: regla.margen_bp, bajo_costo: p.precio < p.costo_reposicion }
}

export interface Filtro { proveedor_id?: string; categoria?: string; marca?: string; ids?: string[] }
export function filtrar(ctx: Contexto, f: Filtro): Fila[] {
  const cond = ['comercio_id = ?', 'activo = 1']
  const v: string[] = [ctx.comercio_id]
  for (const k of ['proveedor_id', 'categoria', 'marca'] as const) if (f[k]) { cond.push(`${k} = ?`); v.push(f[k]!) }
  if (f.ids) { cond.push('id IN (SELECT value FROM json_each(?))'); v.push(JSON.stringify(f.ids)) }
  return ctx.base.todos(`SELECT * FROM producto WHERE ${cond.join(' AND ')} ORDER BY categoria, nombre`, ...v)
}

/** modo 'porcentaje' mueve el precio actual; modo 'reglas' lo lleva al margen objetivo sobre el costo de reposición. */
export function simularMasiva(ctx: Contexto, f: Filtro, modo: 'porcentaje' | 'reglas', bp = 0) {
  const reg = reglas(ctx)
  return filtrar(ctx, f).filter((p) => p.precio > 0 || modo === 'reglas').map((p) => {
    const regla = elegirRegla(p as never, reg)
    const r = modo === 'reglas'
      ? (p.costo_reposicion > 0 ? calcularPrecio(p.costo_reposicion, p.precio, regla).precio : p.precio)
      : calcularPrecio(p.precio + aplicarBp(p.precio, bp), 0, { ...regla, margen_bp: 0, tope_bp: null }).precio
    return { p, nuevo: r }
  }).filter((x) => x.nuevo !== x.p.precio)
}
export function aplicarMasiva(ctx: Contexto, f: Filtro, modo: 'porcentaje' | 'reglas', bp = 0): number {
  return ctx.base.tx(() => {
    const c = simularMasiva(ctx, f, modo, bp)
    for (const { p, nuevo } of c) cambiarPrecio(ctx, p, nuevo, modo === 'reglas' ? 'reglas de margen' : `masiva ${(bp / 100).toLocaleString('es-AR')} %`)
    return c.length
  })
}
