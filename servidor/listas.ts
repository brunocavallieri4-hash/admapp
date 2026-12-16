/** Flujo principal: subir lista → revisar dudosos → antes/después → aplicar → etiquetas. */
import { calcularPrecio, costoDeLista, elegirRegla, margenBp, type Regla } from '../compartido/precios.ts'
import { ahora, auditar, diaLocal, ErrorNegocio, nuevoId, propio, type Contexto, type Fila } from './base.ts'
import { bultoSugerido, clavesDe, Emparejador, saltoSospechoso, type Recordado } from './emparejar.ts'
import { deGrilla, detectarMapeo, extraer, type Entrada, type Extraccion, type Mapeo } from './extraer.ts'
import { leerGrilla, type Grilla } from './planilla.ts'
import { cambiarPrecio, crearProducto, reglas } from './productos.ts'

export interface NuevaLista {
  proveedor_id: string; archivo?: { nombre: string; datos: Uint8Array }; texto?: string
  costos_sin_iva?: boolean; bonificacion_bp?: number
}

const trabajos = new Map<string, Promise<void>>()
/** Para los tests y el cierre ordenado: espera a que termine la lectura de una lista. */
export const esperarLista = (id: string) => trabajos.get(id) ?? Promise.resolve()

export function subirLista(ctx: Contexto, n: NuevaLista): string {
  const prov = propio(ctx, 'proveedor', n.proveedor_id)
  if (!n.archivo && !n.texto?.trim()) throw new ErrorNegocio('Elegí un archivo o pegá el texto de la lista.')
  const id = nuevoId()
  const nombre = n.archivo?.nombre ?? 'Mensaje pegado'
  const ext = nombre.toLowerCase().split('.').pop()!
  const imagenes: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
  const origen = !n.archivo ? 'texto' : ext === 'pdf' ? 'pdf' : imagenes[ext] ? 'foto' : ['xlsx', 'xls', 'csv', 'tsv', 'txt'].includes(ext) ? (ext === 'txt' ? 'texto' : 'planilla') : null
  if (!origen) throw new ErrorNegocio('Formato no soportado. Subí Excel (.xlsx), CSV, PDF o una foto (JPG, PNG, WEBP).')
  const sinIva = n.costos_sin_iva ?? !!prov.costos_sin_iva
  const bonif = n.bonificacion_bp ?? prov.bonificacion_bp
  ctx.base.tx(() => {
    ctx.base.insertar('lista', { id, comercio_id: ctx.comercio_id, proveedor_id: prov.id, archivo: nombre, origen, estado: 'procesando', costos_sin_iva: sinIva, bonificacion_bp: bonif, creada: ahora(), usuario_id: ctx.usuario_id })
    ctx.base.correr('UPDATE proveedor SET costos_sin_iva = ?, bonificacion_bp = ? WHERE id = ?', sinIva, bonif, prov.id)
  })

  const procesar = async () => {
    try {
      let ex: Extraccion
      if (origen === 'planilla') {
        const grilla = leerGrilla(nombre, n.archivo!.datos)
        if (!grilla.length) throw new ErrorNegocio('La planilla está vacía.')
        const recordado: Mapeo | null = prov.mapeo ? JSON.parse(prov.mapeo) : null
        // El mapeo recordado solo sirve si el proveedor mantuvo el formato.
        const usable = recordado && deGrilla(grilla, recordado).articulos.length > (grilla.length - recordado.encabezado) * 0.5 ? recordado : null
        const mapeo = usable ?? detectarMapeo(grilla)
        ctx.base.correr('UPDATE lista SET grilla = ?, mapeo = ? WHERE id = ?', JSON.stringify(grilla), mapeo && JSON.stringify(mapeo), id)
        if (!mapeo) throw new ErrorNegocio('No se reconocieron las columnas. Indicá cuál es el artículo y cuál el costo.')
        ex = deGrilla(grilla, mapeo)
      } else {
        const entrada: Entrada = origen === 'texto'
          ? { tipo: 'texto', texto: n.texto ?? new TextDecoder().decode(n.archivo!.datos) }
          : origen === 'pdf' ? { tipo: 'pdf', datos: n.archivo!.datos } : { tipo: 'imagen', datos: n.archivo!.datos, mime: imagenes[ext]! }
        ex = await extraer(entrada)
      }
      cargarItems(ctx, id, ex)
    } catch (e) {
      if (!(e instanceof ErrorNegocio)) console.error('Error al procesar la lista', id, e)
      ctx.base.correr(`UPDATE lista SET estado = 'error', error = ? WHERE id = ?`, e instanceof ErrorNegocio ? e.message : 'No se pudo leer la lista.', id)
    } finally { trabajos.delete(id) }
  }
  trabajos.set(id, new Promise<void>((listo) => setImmediate(() => void procesar().then(listo))))
  return id
}

/** Si el servidor se reinició en el medio, la lista quedaría "procesando" para siempre. */
export function recuperarListas(base: Contexto['base']) {
  base.correr(`UPDATE lista SET estado = 'error', error = 'Se interrumpió la lectura. Volvé a subir la lista.' WHERE estado = 'procesando'`)
}

export function remapear(ctx: Contexto, id: string, m: Mapeo) {
  const l = propio(ctx, 'lista', id)
  if (!l.grilla || l.estado === 'aplicada') throw new ErrorNegocio('Esta lista no se puede volver a leer.')
  const ex = deGrilla(JSON.parse(l.grilla) as Grilla, m)
  if (!ex.articulos.length) throw new ErrorNegocio('Con esas columnas no se encontró ningún artículo con costo.')
  ctx.base.tx(() => {
    ctx.base.correr('UPDATE lista SET mapeo = ?, error = NULL WHERE id = ?', JSON.stringify(m), id)
    ctx.base.correr('UPDATE proveedor SET mapeo = ? WHERE id = ?', JSON.stringify(m), l.proveedor_id)
    cargarItems(ctx, id, ex)
  })
}

function cargarItems(ctx: Contexto, lista_id: string, ex: Extraccion) {
  const { base, comercio_id } = ctx
  if (!ex.articulos.length) throw new ErrorNegocio('No se encontraron artículos con precio en la lista.')
  const l = propio(ctx, 'lista', lista_id)
  const barras = new Map<string, string[]>()
  for (const b of base.todos('SELECT producto_id, barras FROM producto_barras WHERE comercio_id = ?', comercio_id)) barras.set(b.producto_id, [...(barras.get(b.producto_id) ?? []), b.barras])
  const productos = new Map(base.todos('SELECT * FROM producto WHERE comercio_id = ? AND activo = 1', comercio_id).map((p) => [p.id as string, p]))
  const recordados = new Map(base.todos('SELECT * FROM emparejamiento WHERE comercio_id = ? AND proveedor_id = ?', comercio_id, l.proveedor_id)
    .map((r) => [r.clave as string, { producto_id: r.producto_id, unidades_bulto: r.unidades_bulto } as Recordado]))
  const compartidos = new Map<string, string[]>()
  const cuit = base.uno('SELECT p.cuit FROM proveedor p JOIN comercio c ON c.id = p.comercio_id WHERE p.id = ? AND c.comparte_catalogo = 1', l.proveedor_id)?.cuit
  if (cuit) {
    // Hacen falta dos comercios distintos que coincidan: un error de uno solo no se propaga.
    for (const r of base.todos('SELECT clave, barras FROM emparejamiento_compartido WHERE proveedor_cuit = ? AND comercio_id <> ? GROUP BY clave, barras HAVING COUNT(*) >= 2', cuit, comercio_id)) {
      compartidos.set(r.clave, [...(compartidos.get(r.clave) ?? []), r.barras])
    }
  }
  const emp = new Emparejador([...productos.values()].map((p) => ({ id: p.id, nombre: p.nombre, barras: barras.get(p.id) ?? [], costo_reposicion: p.costo_reposicion })), recordados, compartidos)
  const usados = new Map<string, number>()

  base.tx(() => {
    base.correr('DELETE FROM lista_item WHERE lista_id = ?', lista_id)
    for (const a of ex.articulos) {
      const r = emp.buscar(a)
      const p = r.producto_id ? productos.get(r.producto_id) : undefined
      let { estado } = r
      let aviso: string | null = null, unidades = r.unidades_bulto
      if (p) {
        const costo = costoDeLista(a.costo, { sin_iva: !!l.costos_sin_iva, iva_bp: p.iva_bp, bonificacion_bp: l.bonificacion_bp, unidades_bulto: r.unidades_bulto })
        if (unidades === 1) unidades = bultoSugerido(a.nombre, costo, p.costo_reposicion)
        aviso = saltoSospechoso(costo, p.costo_reposicion, unidades)
        if (estado === 'auto' && aviso) estado = 'dudoso'
        const previo = usados.get(p.id)
        if (estado === 'auto' && previo !== undefined) {
          aviso = 'Otra fila de la lista apunta al mismo producto.'
          estado = 'dudoso'
          base.correr(`UPDATE lista_item SET estado = 'dudoso', aviso = ? WHERE id = ? AND estado = 'auto'`, aviso, previo)
        }
      }
      const item = base.insertar('lista_item', {
        lista_id, comercio_id, codigo: a.codigo, barras: a.barras, nombre: a.nombre, costo_lista: a.costo, producto_id: r.producto_id, confianza: r.confianza,
        metodo: r.metodo, estado, aviso, candidatos: JSON.stringify(r.candidatos), unidades_bulto: unidades,
      })
      if (estado === 'auto') usados.set(r.producto_id!, item)
    }
    base.correr(`UPDATE lista SET estado = 'revision', error = NULL, omitidas = ? WHERE id = ?`, ex.omitidas, lista_id)
  })
}

function calcular(l: Fila, i: Fila, p: Fila | undefined, reg: Regla[]) {
  const iva = p?.iva_bp ?? 2100
  const costo = costoDeLista(i.costo_lista, { sin_iva: !!l.costos_sin_iva, iva_bp: iva, bonificacion_bp: l.bonificacion_bp, unidades_bulto: i.unidades_bulto })
  const regla = elegirRegla((p ?? { categoria: null, marca: null, proveedor_id: l.proveedor_id, margen_bp: null }) as never, reg)
  const r = calcularPrecio(costo, p?.precio ?? 0, regla)
  const precio = i.precio_manual ?? r.precio
  const actual = p?.precio ?? 0
  // Por defecto una lista solo sube precios. Las bajas se aplican si el dueño las marca.
  const aplicar = i.precio_manual !== null ? true : i.aplicar_precio === null ? precio > actual : !!i.aplicar_precio
  return { costo, precio, objetivo: r.objetivo, topeado: i.precio_manual === null && r.topeado, aplicar }
}

export function verLista(ctx: Contexto, id: string) {
  const { base } = ctx
  const l = propio(ctx, 'lista', id)
  const reg = reglas(ctx)
  const prov = propio(ctx, 'proveedor', l.proveedor_id)
  const nombres = new Map<string, Fila>()
  const prod = (pid: string) => { if (!nombres.has(pid)) { const p = base.uno('SELECT * FROM producto WHERE id = ? AND comercio_id = ?', pid, ctx.comercio_id); if (p) nombres.set(pid, p) } return nombres.get(pid) }
  const items = base.todos('SELECT * FROM lista_item WHERE lista_id = ? AND comercio_id = ? ORDER BY id', id, ctx.comercio_id).map((i) => {
    const p = i.producto_id ? prod(i.producto_id) : undefined
    const c = calcular(l, i, p, reg)
    const final = c.aplicar ? c.precio : p?.precio ?? 0
    return {
      id: i.id, codigo: i.codigo, barras: i.barras, nombre: i.nombre, costo_lista: i.costo_lista, estado: i.estado, confianza: i.confianza, metodo: i.metodo, aviso: i.aviso,
      unidades_bulto: i.unidades_bulto, precio_manual: i.precio_manual, ...c,
      producto: p && { id: p.id, nombre: p.nombre, codigo: p.codigo, costo: p.costo_reposicion, precio: p.precio, margen_bp: margenBp(p.precio, p.costo_reposicion), bajo_costo_hoy: p.precio < c.costo },
      margen_nuevo_bp: margenBp(p || i.estado === 'crear' ? (p ? final : c.precio) : 0, c.costo),
      sigue_bajo_costo: !!p && final < c.costo,
      candidatos: (JSON.parse(i.candidatos) as { id: string; confianza: number }[]).flatMap((x) => { const q = prod(x.id); return q ? [{ ...x, nombre: q.nombre, precio: q.precio, costo: q.costo_reposicion }] : [] }),
    }
  })
  const grilla = l.grilla ? (JSON.parse(l.grilla) as Grilla) : null
  return {
    id, archivo: l.archivo, origen: l.origen, estado: l.estado, error: l.error, omitidas: l.omitidas, creada: l.creada, aplicada: l.aplicada,
    costos_sin_iva: !!l.costos_sin_iva, bonificacion_bp: l.bonificacion_bp, proveedor: { id: prov.id, nombre: prov.nombre },
    mapeo: l.mapeo ? JSON.parse(l.mapeo) as Mapeo : null, muestra: l.estado === 'aplicada' ? null : grilla?.slice(0, 12) ?? null, resumen: l.resumen ? JSON.parse(l.resumen) : null,
    items: l.estado === 'aplicada' ? [] : items,
  }
}

export interface CambioItem { producto_id?: string; estado?: 'confirmado' | 'ignorado' | 'crear' | 'dudoso'; unidades_bulto?: number; aplicar_precio?: boolean; precio_manual?: number | null }

export function cambiarItem(ctx: Contexto, lista_id: string, item_id: number, c: CambioItem) {
  const l = propio(ctx, 'lista', lista_id)
  if (l.estado !== 'revision') throw new ErrorNegocio('La lista ya no se puede modificar.')
  const i = ctx.base.uno('SELECT * FROM lista_item WHERE id = ? AND lista_id = ? AND comercio_id = ?', item_id, lista_id, ctx.comercio_id)
  if (!i) throw new ErrorNegocio('No se encontró la fila.', 404)
  const producto_id = c.producto_id ?? i.producto_id
  if (c.producto_id) propio(ctx, 'producto', c.producto_id)
  let estado = c.estado ?? (c.producto_id ? 'confirmado' : i.estado)
  if (estado === 'confirmado' && !producto_id) throw new ErrorNegocio('Elegí a qué producto corresponde.')
  if (c.unidades_bulto !== undefined && estado === 'auto') estado = 'confirmado'
  const p = producto_id ? propio(ctx, 'producto', producto_id) : undefined
  const unidades = c.unidades_bulto ?? i.unidades_bulto
  const costo = costoDeLista(i.costo_lista, { sin_iva: !!l.costos_sin_iva, iva_bp: p?.iva_bp ?? 2100, bonificacion_bp: l.bonificacion_bp, unidades_bulto: unidades })
  ctx.base.correr('UPDATE lista_item SET producto_id = ?, estado = ?, unidades_bulto = ?, aplicar_precio = ?, precio_manual = ?, aviso = ? WHERE id = ?',
    producto_id, estado, unidades, c.aplicar_precio ?? i.aplicar_precio, c.precio_manual === undefined ? i.precio_manual : c.precio_manual,
    p ? saltoSospechoso(costo, p.costo_reposicion) : null, item_id)
}

/** Crea de una vez todos los artículos que no están en el catálogo, o los descarta. */
export function resolverNuevos(ctx: Contexto, lista_id: string, estado: 'crear' | 'nuevo') {
  if (propio(ctx, 'lista', lista_id).estado !== 'revision') throw new ErrorNegocio('La lista ya no se puede modificar.')
  ctx.base.correr(`UPDATE lista_item SET estado = ? WHERE lista_id = ? AND estado = ?`, estado, lista_id, estado === 'crear' ? 'nuevo' : 'crear')
}

export function aplicarLista(ctx: Contexto, lista_id: string) {
  const { base, comercio_id } = ctx
  return base.tx(() => {
    const l = propio(ctx, 'lista', lista_id)
    if (l.estado !== 'revision') throw new ErrorNegocio('La lista ya fue aplicada o no está lista.', 409)
    const reg = reglas(ctx)
    const prov = propio(ctx, 'proveedor', l.proveedor_id)
    const comparte = !!prov.cuit && !!base.uno('SELECT 1 FROM comercio WHERE id = ? AND comparte_catalogo = 1', comercio_id)
    const r = { costos: 0, precios: 0, creados: 0, perdida_corregida: 0, siguen_a_perdida: 0, sin_resolver: 0, sin_catalogo: 0, automaticos: 0, total: 0 }
    const items = base.todos('SELECT * FROM lista_item WHERE lista_id = ? ORDER BY id', lista_id)
    const vistos = new Set<string>()
    for (const i of items) {
      r.total++
      if (i.estado === 'auto') r.automaticos++
      if (i.estado === 'dudoso') { r.sin_resolver++; continue }
      if (i.estado === 'nuevo') { r.sin_catalogo++; continue }
      if (i.estado === 'ignorado') continue
      if (i.estado === 'crear') {
        const c = calcular(l, i, undefined, reg)
        const repetido = i.barras && base.uno('SELECT 1 FROM producto_barras WHERE comercio_id = ? AND barras = ?', comercio_id, i.barras)
        const n = crearProducto(ctx, { nombre: i.nombre, barras: i.barras && !repetido ? [i.barras] : [], proveedor_id: l.proveedor_id, costo: c.costo, precio: c.precio }, 'alta por lista', lista_id)
        i.producto_id = n.id
        r.creados++
      } else {
        const p = propio(ctx, 'producto', i.producto_id)
        if (vistos.has(p.id)) throw new ErrorNegocio(`Dos filas de la lista apuntan a "${p.nombre}". Ignorá una de las dos.`)
        vistos.add(p.id)
        const c = calcular(l, i, p, reg)
        const perdia = p.precio < c.costo
        if (p.costo_reposicion !== c.costo) {
          base.correr('UPDATE producto SET costo_reposicion = ?, proveedor_id = COALESCE(proveedor_id, ?) WHERE id = ?', c.costo, l.proveedor_id, p.id)
          p.costo_reposicion = c.costo
          r.costos++
        }
        if (c.aplicar && cambiarPrecio(ctx, p, c.precio, `lista de ${prov.nombre}`, lista_id)) r.precios++
        if (perdia) p.precio >= c.costo ? r.perdida_corregida++ : r.siguen_a_perdida++
      }
      for (const clave of clavesDe(i as never)) {
        base.correr('INSERT INTO emparejamiento VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET producto_id = excluded.producto_id, unidades_bulto = excluded.unidades_bulto', comercio_id, l.proveedor_id, clave, i.producto_id, i.unidades_bulto)
        if (comparte) for (const b of base.todos('SELECT barras FROM producto_barras WHERE producto_id = ?', i.producto_id)) {
          base.correr('INSERT OR IGNORE INTO emparejamiento_compartido VALUES (?,?,?,?)', prov.cuit, clave, b.barras, comercio_id)
        }
      }
    }
    if (!r.costos && !r.precios && !r.creados && r.sin_resolver + r.sin_catalogo === r.total) throw new ErrorNegocio('Todavía no hay nada para aplicar: confirmá al menos un artículo.')
    base.correr(`UPDATE lista SET estado = 'aplicada', aplicada = ?, resumen = ?, grilla = NULL WHERE id = ?`, ahora(), JSON.stringify(r), lista_id)
    auditar(ctx, 'lista', `Lista de ${prov.nombre} (${l.archivo}): ${r.precios} precios y ${r.costos} costos actualizados`, lista_id)
    return r
  })
}

/**
 * Plata salvada de los últimos 7 días que terminan en `hasta`:
 *  - recuperado: unidades vendidas × (precio cobrado − precio que había antes de la última remarcación), solo subas;
 *  - corregidos: productos que estaban debajo del costo de reposición y dejaron de estarlo.
 */
export function plataSalvada(ctx: Contexto, hasta = diaLocal()) {
  const fin = new Date(Date.parse(`${hasta}T00:00:00-03:00`) + 86400_000)
  const desde = new Date(fin.getTime() - 7 * 86400_000).toISOString()
  const f = ctx.base.uno(`
    SELECT COALESCE(SUM((i.precio - h.precio_anterior) * i.cantidad / 1000), 0) recuperado, COUNT(DISTINCT i.producto_id) productos
    FROM venta_item i JOIN venta v ON v.id = i.venta_id AND v.tipo = 'venta'
    JOIN precio_historial h ON h.id = (SELECT id FROM precio_historial WHERE producto_id = i.producto_id AND desde <= v.fecha ORDER BY desde DESC, id DESC LIMIT 1)
    WHERE v.comercio_id = ? AND v.fecha >= ? AND v.fecha < ? AND h.precio_anterior > 0 AND i.precio > h.precio_anterior AND h.desde >= ?`,
    ctx.comercio_id, desde, fin.toISOString(), new Date(fin.getTime() - 37 * 86400_000).toISOString())!
  const corregidos = ctx.base.uno(`SELECT COUNT(DISTINCT producto_id) n FROM precio_historial WHERE comercio_id = ? AND desde >= ? AND desde < ? AND precio_anterior > 0 AND precio_anterior < costo_reposicion AND precio >= costo_reposicion`,
    ctx.comercio_id, desde, fin.toISOString())!.n
  return { desde: diaLocal(desde), hasta, recuperado: Math.round(f.recuperado), productos: f.productos, corregidos }
}
