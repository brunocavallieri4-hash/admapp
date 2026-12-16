import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { cuitValido } from '../compartido/dinero.ts'
import { CONDICIONES, MEDIOS, PERMISOS, type Permiso } from '../compartido/venta.ts'
import { ahora, auditar, diaLocal, ErrorNegocio, exigir, guardarSecreto, hash256, inicioDia, finDia, leerSecreto, nuevoId, propio, type Base, type Contexto, type Fila } from './base.ts'
import { altaComercio, contextoDeToken, crearUsuario, editarUsuario, iniciarSesion, verificarClave } from './comercios.ts'
import { hayIA } from './extraer.ts'
import { procesarCola, proveedoresFiscales, reintentarComprobante, validarAmbiente } from './fiscal.ts'
import { analizar, importar, type TipoImportacion } from './importar.ts'
import { aplicarLista, cambiarItem, plataSalvada, remapear, resolverNuevos, subirLista, verLista } from './listas.ts'
import { actualizarCobro, auditarCredencial, cancelarCobro, crearCobro, notificacion, pagosSinVenta, simularCobro, terminales } from './mercadopago.ts'
import { escribirXlsx, leerGrilla, type Grilla, type Hoja } from './planilla.ts'
import { aplicarMasiva, cambiarPrecio, compartirTodo, conMargen, crearProducto, dejarDeCompartir, editarProducto, moverStock, reglas, simularMasiva } from './productos.ts'
import { hojasVentas, libroContador, sinMovimiento, stockValorizado, ventas } from './reportes.ts'
import { cerrarTurno, esperadoTurno, operar, verVenta, type TipoOperacion } from './ventas.ts'

type Env = { Variables: { ctx: Contexto } }
const entero = z.number().int()
const plata = entero.min(0).max(1e13)
const texto = (max = 200) => z.string().trim().max(max)
const requerido = (max = 200) => z.string().trim().min(1).max(max)
const bp = entero.min(0).max(1_000_000)
const dia = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((d) => !Number.isNaN(Date.parse(d)), 'fecha inválida')
const base64 = z.string().max(40_000_000).transform((t) => new Uint8Array(Buffer.from(t, 'base64')))
const condicion = z.enum(Object.keys(CONDICIONES) as [keyof typeof CONDICIONES, ...(keyof typeof CONDICIONES)[]])
const permiso = z.enum(Object.keys(PERMISOS) as [Permiso, ...Permiso[]])

const Producto = z.object({
  codigo: texto(40).optional(), nombre: requerido(), barras: z.array(texto(40)).max(50).optional(), categoria: texto(80).nullish(), marca: texto(80).nullish(), gondola: texto(80).nullish(),
  proveedor_id: z.string().nullish(), unidad: z.enum(['unidad', 'kg', 'litro']).optional(), costo: plata.optional(), margen_bp: bp.nullish(), precio: plata.optional(),
  iva_bp: z.union([0, 250, 500, 1050, 2100, 2700].map((x) => z.literal(x))).optional(), internos_bp: bp.optional(), stock_minimo: entero.min(0).optional(), rapido: z.boolean().optional(), activo: z.boolean().optional(),
})
const Cliente = z.object({ nombre: requerido(), documento: texto(20).default(''), condicion_iva: condicion.default('consumidor_final'), telefono: texto(40).default(''), email: texto(120).default(''), domicilio: texto().default(''), cuenta_corriente: z.boolean().default(false), limite: plata.default(0) })
const Proveedor = z.object({ nombre: requerido(), cuit: texto(20).nullish(), telefono: texto(40).default(''), email: texto(120).default(''), costos_sin_iva: z.boolean().default(false), bonificacion_bp: entero.min(0).max(9900).default(0) })
const Filtro = z.object({ proveedor_id: z.string().optional(), categoria: z.string().optional(), marca: z.string().optional(), ids: z.array(z.string()).max(50_000).optional() })
const Masiva = z.object({ filtro: Filtro, modo: z.enum(['porcentaje', 'reglas']), bp: entero.min(-9000).max(100_000).default(0) })

/** Límite simple por IP en memoria; alcanza para un solo proceso. */
function limitador(maximo: number, ventana: number) {
  const m = new Map<string, number[]>()
  return (clave: string) => {
    const n = Date.now()
    if (m.size > 10_000) m.clear()
    const v = (m.get(clave) ?? []).filter((t) => n - t < ventana)
    if (v.length >= maximo) throw new ErrorNegocio('Demasiados intentos. Esperá unos minutos.', 429)
    m.set(clave, [...v, n])
  }
}

export function crearApp(base: Base, ipDe: (c: Context) => string = () => 'local') {
  const app = new Hono<Env>()
  const frenoLogin = limitador(20, 15 * 60_000)
  const frenoAlta = limitador(10, 3600_000)

  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"] },
  }))
  app.use('/api/*', compress())
  app.use('/api/*', bodyLimit({ maxSize: 42 * 1024 * 1024, onError: (c) => c.json({ error: 'El archivo es demasiado grande (máximo 30 MB).' }, 413) }))
  app.use('/api/*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next() })
  app.onError((e, c) => {
    if (e instanceof ErrorNegocio) return c.json({ error: e.message }, e.estado)
    if (e instanceof z.ZodError) return c.json({ error: `Revisá los datos: ${e.issues[0]?.path.join(' › ')}: ${e.issues[0]?.message}` }, 400)
    if (e instanceof SyntaxError) return c.json({ error: 'Pedido mal formado.' }, 400)
    console.error(c.req.method, c.req.path, e)
    return c.json({ error: 'Algo falló en el servidor. Probá de nuevo.' }, 500)
  })

  const leer = async <T extends z.ZodType>(c: Context, esquema: T): Promise<z.output<T>> => esquema.parse(await c.req.json())
  const segura = (c: Context) => (c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol).startsWith('https')
  const abrir = (c: Context, usuario_id: string) => {
    const s = iniciarSesion(base, usuario_id)
    setCookie(c, 'sesion', s.token, { httpOnly: true, sameSite: 'Strict', secure: segura(c), path: '/', expires: s.vence })
  }
  const excel = (c: Context, nombre: string, hojas: Hoja[]) =>
    c.body(escribirXlsx(hojas) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${nombre}.xlsx"` })

  // ---------- Público ----------
  app.get('/api/salud', (c) => c.json({ ok: true }))
  app.post('/api/webhooks/mercadopago/:comercio', async (c) => {
    const cuerpo = (await c.req.json().catch(() => ({}))) as Fila
    const dataId = c.req.query('data.id') ?? String(cuerpo.data?.id ?? '')
    await notificacion(base, c.req.param('comercio'), dataId, c.req.header('x-signature'), c.req.header('x-request-id'))
    return c.json({ ok: true })
  })
  // SameSite=Strict más un encabezado propio: otro sitio no puede mandar pedidos en nombre del usuario.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.path.startsWith('/api/webhooks/') && c.req.header('x-app') !== '1') throw new ErrorNegocio('Pedido no permitido.', 403)
    await next()
  })
  app.post('/api/registro', async (c) => {
    frenoAlta(ipDe(c))
    const d = await leer(c, z.object({ nombre: requerido(), razon_social: requerido(), cuit: requerido(20), condicion_iva: condicion, domicilio: texto().default(''), ingresos_brutos: texto(40).default(''), usuario: requerido(), email: z.email(), clave: z.string().min(8, 'al menos 8 caracteres').max(200) }))
    abrir(c, altaComercio(base, d).usuario_id)
    return c.json({ ok: true })
  })
  app.post('/api/ingreso', async (c) => {
    const d = await leer(c, z.object({ email: z.string().max(200), clave: z.string().max(200) }))
    frenoLogin(`${ipDe(c)}|${d.email.toLowerCase()}`)
    abrir(c, verificarClave(base, d.email, d.clave))
    return c.json({ ok: true })
  })

  app.use('/api/*', async (c, next) => {
    const ctx = contextoDeToken(base, getCookie(c, 'sesion'))
    if (!ctx) throw new ErrorNegocio('Tu sesión venció. Ingresá de nuevo.', 401)
    c.set('ctx', ctx)
    await next()
  })
  app.post('/api/salida', (c) => {
    base.correr('DELETE FROM sesion WHERE token_hash = ?', hash256(getCookie(c, 'sesion')!))
    deleteCookie(c, 'sesion', { path: '/' })
    return c.json({ ok: true })
  })

  // ---------- Sesión y caja ----------
  const comercio = (ctx: Contexto) => base.uno('SELECT * FROM comercio WHERE id = ?', ctx.comercio_id)!
  app.get('/api/yo', (c) => {
    const ctx = c.get('ctx')
    const u = propio(ctx, 'usuario', ctx.usuario_id)
    const { ultimo_numero_venta: _, ...com } = comercio(ctx)
    return c.json({ id: u.id, nombre: u.nombre, rol: u.rol, permisos: [...ctx.permisos], comercio: com, ia: hayIA() })
  })
  app.get('/api/pos/datos', (c) => {
    const ctx = c.get('ctx')
    const version = comercio(ctx).version_catalogo
    if (c.req.query('version') === String(version)) return c.json({ version, sin_cambios: true })
    const barras = new Map<string, string[]>()
    for (const b of base.todos('SELECT producto_id, barras FROM producto_barras WHERE comercio_id = ?', ctx.comercio_id)) barras.set(b.producto_id, [...(barras.get(b.producto_id) ?? []), b.barras])
    return c.json({
      version,
      // El costo no viaja a la caja: solo si el precio quedó por debajo.
      productos: base.todos('SELECT id, codigo, nombre, categoria, unidad, precio, stock, rapido, (precio < costo_reposicion) bajo_costo FROM producto WHERE comercio_id = ? AND activo = 1 ORDER BY nombre', ctx.comercio_id)
        .map((p) => ({ ...p, rapido: !!p.rapido, bajo_costo: !!p.bajo_costo, barras: barras.get(p.id) ?? [] })),
      clientes: base.todos('SELECT id, nombre, documento, condicion_iva, cuenta_corriente, limite, saldo, telefono, email FROM cliente WHERE comercio_id = ? AND activo = 1 ORDER BY nombre', ctx.comercio_id),
      medios: base.todos('SELECT clave, ajuste_bp FROM medio_pago WHERE comercio_id = ? AND activo = 1 ORDER BY orden', ctx.comercio_id),
      cajas: base.todos('SELECT id, nombre, punto_venta FROM caja WHERE comercio_id = ? AND activa = 1 ORDER BY punto_venta', ctx.comercio_id),
    })
  })
  app.post('/api/sync', async (c) => {
    const ctx = c.get('ctx')
    const { ops } = await leer(c, z.object({ ops: z.array(z.object({ id: z.string().max(64), tipo: z.string(), datos: z.unknown() })).max(100) }))
    const resultados = ops.map((o) => ({ id: o.id, ...operar(ctx, o as { id: string; tipo: TipoOperacion; datos: unknown }) }))
    void procesarCola(base)
    return c.json({ resultados })
  })
  app.get('/api/turnos/abierto', (c) => {
    const ctx = c.get('ctx')
    const t = base.uno('SELECT id, caja_id, usuario_id, abierto, monto_inicial FROM turno WHERE comercio_id = ? AND usuario_id = ? AND cerrado IS NULL ORDER BY abierto DESC LIMIT 1', ctx.comercio_id, ctx.usuario_id)
    return c.json(t ?? null)
  })
  app.get('/api/turnos', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'reportes')
    return c.json(base.todos('SELECT t.id, t.abierto, t.cerrado, t.monto_inicial, t.diferencia, t.esperado, t.contado, t.nota, c.nombre caja, u.nombre usuario FROM turno t JOIN caja c ON c.id = t.caja_id JOIN usuario u ON u.id = t.usuario_id WHERE t.comercio_id = ? ORDER BY t.abierto DESC LIMIT 100', ctx.comercio_id)
      .map((t) => ({ ...t, esperado: t.esperado && JSON.parse(t.esperado), contado: t.contado && JSON.parse(t.contado) })))
  })
  app.get('/api/turnos/:id', (c) => {
    const ctx = c.get('ctx')
    const t = propio(ctx, 'turno', c.req.param('id'))
    if (t.usuario_id !== ctx.usuario_id) exigir(ctx, 'abrir_cajon')
    const ventasTurno = base.uno(`SELECT COUNT(*) n FROM venta WHERE turno_id = ? AND tipo = 'venta'`, t.id)!.n
    return c.json({ id: t.id, abierto: t.abierto, cerrado: t.cerrado, monto_inicial: t.monto_inicial, ventas: ventasTurno, esperado: esperadoTurno(ctx, t.id), movimientos: base.todos('SELECT tipo, monto, motivo, fecha FROM caja_mov WHERE turno_id = ? ORDER BY fecha', t.id) })
  })
  app.post('/api/turnos/:id/cerrar', async (c) => {
    const d = await leer(c, z.object({ contado: z.partialRecord(z.enum(Object.keys(MEDIOS) as [string, ...string[]]), plata), nota: texto(500).default('') }))
    return c.json(cerrarTurno(c.get('ctx'), c.req.param('id'), d.contado as Record<string, number>, d.nota))
  })

  app.post('/api/cobros', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'vender')
    return c.json(await crearCobro(ctx, await leer(c, z.object({ caja_id: z.string(), monto: plata, tipo: z.enum(['qr', 'point']) }))))
  })
  app.get('/api/cobros/sin-venta', (c) => { exigir(c.get('ctx'), 'reportes'); return c.json(pagosSinVenta(c.get('ctx'))) })
  app.get('/api/cobros/:id', async (c) => c.json(await actualizarCobro(base, propio(c.get('ctx'), 'pago_electronico', c.req.param('id')))))
  app.post('/api/cobros/:id/cancelar', async (c) => { exigir(c.get('ctx'), 'vender'); return c.json(await cancelarCobro(c.get('ctx'), c.req.param('id'))) })
  app.post('/api/cobros/:id/simular', async (c) => {
    exigir(c.get('ctx'), 'vender')
    simularCobro(c.get('ctx'), c.req.param('id'), (await leer(c, z.object({ estado: z.enum(['aprobado', 'rechazado']) }))).estado)
    return c.json({ ok: true })
  })

  // ---------- Ventas y comprobantes ----------
  app.get('/api/ventas', (c) => {
    const ctx = c.get('ctx')
    const desde = dia.parse(c.req.query('desde') ?? diaLocal()), hasta = dia.parse(c.req.query('hasta') ?? diaLocal())
    const numero = c.req.query('numero')
    const todas = ctx.permisos.has('reportes') || ctx.permisos.has('anular')
    const f = numero ? 'v.numero = ?' : 'v.fecha >= ? AND v.fecha < ?'
    return c.json(base.todos(`SELECT v.id, v.numero, v.tipo, v.fecha, v.total, v.offline, u.nombre vendedor, c.nombre cliente, f.clase, f.letra, f.punto_venta, f.numero comprobante, f.estado, f.error,
      (SELECT group_concat(medio) FROM venta_pago WHERE venta_id = v.id) medios FROM venta v JOIN usuario u ON u.id = v.usuario_id LEFT JOIN cliente c ON c.id = v.cliente_id LEFT JOIN comprobante f ON f.venta_id = v.id
      WHERE v.comercio_id = ? AND ${f} ${todas ? '' : 'AND v.usuario_id = ?'} ORDER BY v.fecha DESC LIMIT 1000`,
      ctx.comercio_id, ...(numero ? [Number(numero)] : [inicioDia(desde), finDia(hasta)]), ...(todas ? [] : [ctx.usuario_id])))
  })
  app.get('/api/ventas/:id', (c) => {
    const ctx = c.get('ctx')
    const v = verVenta(ctx, c.req.param('id')) as Fila
    if (v.usuario_id !== ctx.usuario_id && !ctx.permisos.has('reportes')) exigir(ctx, 'anular')
    return c.json(v)
  })
  app.get('/api/comprobantes/resumen', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'reportes')
    return c.json(Object.fromEntries(base.todos('SELECT estado, COUNT(*) n FROM comprobante WHERE comercio_id = ? GROUP BY 1', ctx.comercio_id).map((r) => [r.estado, r.n])))
  })
  app.get('/api/comprobantes/rechazados', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'reportes')
    return c.json(base.todos(`SELECT f.id, f.venta_id, f.clase, f.letra, f.error, f.total, f.creado, v.numero, v.cliente_id FROM comprobante f JOIN venta v ON v.id = f.venta_id WHERE f.comercio_id = ? AND f.estado = 'rechazado' ORDER BY f.creado DESC LIMIT 200`, ctx.comercio_id))
  })
  app.post('/api/comprobantes/:id/reintentar', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'anular')
    reintentarComprobante(ctx, c.req.param('id'))
    void procesarCola(base)
    return c.json({ ok: true })
  })

  // ---------- Productos, stock y precios ----------
  const completo = (ctx: Contexto, ps: Fila[]) => {
    const reg = reglas(ctx)
    const barras = new Map<string, string[]>()
    for (const b of base.todos('SELECT producto_id, barras FROM producto_barras WHERE comercio_id = ?', ctx.comercio_id)) barras.set(b.producto_id, [...(barras.get(b.producto_id) ?? []), b.barras])
    return ps.map((p) => {
      const r: Fila = { ...p, rapido: !!p.rapido, activo: !!p.activo, barras: barras.get(p.id) ?? [], ...conMargen(p, reg) }
      if (!ctx.permisos.has('ver_costos')) for (const k of ['costo', 'costo_reposicion', 'margen_bp', 'margen_actual_bp', 'margen_objetivo_bp', 'precio_sugerido']) delete r[k]
      return r
    })
  }
  app.get('/api/productos', (c) => { const ctx = c.get('ctx'); return c.json(completo(ctx, base.todos('SELECT * FROM producto WHERE comercio_id = ? ORDER BY activo DESC, nombre', ctx.comercio_id))) })
  app.post('/api/productos', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'stock')
    return c.json(crearProducto(ctx, await leer(c, Producto.extend({ stock_inicial: entero.optional() }))))
  })
  app.patch('/api/productos/:id', async (c) => { const ctx = c.get('ctx'); exigir(ctx, 'stock'); return c.json(editarProducto(ctx, c.req.param('id'), await leer(c, Producto.partial()))) })
  app.get('/api/productos/:id/historial', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'ver_costos')
    const p = propio(ctx, 'producto', c.req.param('id'))
    return c.json({
      precios: base.todos('SELECT h.precio, h.precio_anterior, h.costo_reposicion, h.desde, h.hasta, h.motivo, u.nombre usuario FROM precio_historial h LEFT JOIN usuario u ON u.id = h.usuario_id WHERE producto_id = ? ORDER BY h.id DESC LIMIT 50', p.id),
      stock: base.todos('SELECT m.tipo, m.cantidad, m.nota, m.fecha, u.nombre usuario FROM stock_mov m LEFT JOIN usuario u ON u.id = m.usuario_id WHERE producto_id = ? ORDER BY m.id DESC LIMIT 50', p.id),
    })
  })
  app.get('/api/compartido/:barras', (c) => {
    const ctx = c.get('ctx')
    if (!comercio(ctx).comparte_catalogo) return c.json(null)
    return c.json(base.uno('SELECT nombre, marca, categoria, unidad FROM catalogo_compartido WHERE barras = ? AND comercio_id <> ? GROUP BY nombre ORDER BY COUNT(*) DESC LIMIT 1', c.req.param('barras'), ctx.comercio_id) ?? null)
  })
  app.post('/api/stock', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'stock')
    const d = await leer(c, z.object({ producto_id: z.string(), tipo: z.enum(['ajuste', 'conteo', 'merma']), cantidad: entero.min(-1e9).max(1e9), nota: requerido(300) }))
    base.tx(() => {
      const p = propio(ctx, 'producto', d.producto_id)
      const delta = d.tipo === 'conteo' ? d.cantidad - p.stock : d.tipo === 'merma' ? -Math.abs(d.cantidad) : d.cantidad
      moverStock(ctx, p.id, d.tipo, delta, { nota: d.nota })
      auditar(ctx, 'stock', `${p.nombre}: ${d.tipo} de ${(delta / 1000).toLocaleString('es-AR')} (${d.nota})`, p.id)
    })
    return c.json({ ok: true })
  })

  const R = new Hono<Env>()
  R.use(async (c, next) => { exigir(c.get('ctx'), 'precios'); await next() })
  R.get('/reglas', (c) => c.json(base.todos('SELECT * FROM regla_precio WHERE comercio_id = ? ORDER BY ambito, valor', c.get('ctx').comercio_id)))
  R.put('/reglas', async (c) => {
    const ctx = c.get('ctx')
    const d = await leer(c, z.array(z.object({ ambito: z.enum(['general', 'categoria', 'marca', 'proveedor']), valor: texto(80), margen_bp: bp, redondeo: z.enum(['ninguno', '10', '50', '100', '9']), tope_bp: bp.nullable() })).max(500))
    if (d.filter((r) => r.ambito === 'general').length !== 1) throw new ErrorNegocio('Tiene que haber una regla general.')
    if (d.some((r) => r.ambito !== 'general' && !r.valor)) throw new ErrorNegocio('Elegí a qué categoría, marca o proveedor se aplica cada regla.')
    if (new Set(d.map((r) => `${r.ambito}|${r.valor.toLowerCase()}`)).size !== d.length) throw new ErrorNegocio('Hay dos reglas para lo mismo.')
    base.tx(() => {
      base.correr('DELETE FROM regla_precio WHERE comercio_id = ?', ctx.comercio_id)
      for (const r of d) base.insertar('regla_precio', { id: nuevoId(), comercio_id: ctx.comercio_id, ...r, valor: r.ambito === 'general' ? '' : r.valor })
      auditar(ctx, 'reglas', 'Se cambiaron las reglas de precio')
    })
    return c.json({ ok: true })
  })
  R.post('/simular', async (c) => {
    const d = await leer(c, Masiva)
    return c.json(simularMasiva(c.get('ctx'), d.filtro, d.modo, d.bp).map(({ p, nuevo }) => ({ id: p.id, nombre: p.nombre, categoria: p.categoria, costo: p.costo_reposicion, precio: p.precio, nuevo })))
  })
  R.post('/masiva', async (c) => { const d = await leer(c, Masiva); return c.json({ cambiados: aplicarMasiva(c.get('ctx'), d.filtro, d.modo, d.bp) }) })
  R.post('/aplicar', async (c) => {
    const ctx = c.get('ctx')
    const d = await leer(c, z.array(z.object({ id: z.string(), precio: plata })).max(5000))
    base.tx(() => { for (const x of d) cambiarPrecio(ctx, propio(ctx, 'producto', x.id), x.precio, 'manual') })
    return c.json({ ok: true })
  })
  R.get('/etiquetas', (c) => c.json(base.todos(`SELECT p.id, p.nombre, p.codigo, p.categoria, p.gondola, p.unidad, p.precio, e.precio_anterior, e.desde, (SELECT barras FROM producto_barras WHERE producto_id = p.id LIMIT 1) barras
    FROM etiqueta_pendiente e JOIN producto p ON p.id = e.producto_id WHERE e.comercio_id = ? AND p.activo = 1`, c.get('ctx').comercio_id)))
  R.post('/etiquetas/impresas', async (c) => {
    const ctx = c.get('ctx')
    // Solo se descarta si el precio impreso sigue siendo el vigente.
    const d = await leer(c, z.array(z.object({ id: z.string(), precio: plata })).max(50_000))
    base.tx(() => {
      for (const x of d) base.correr('DELETE FROM etiqueta_pendiente WHERE producto_id = ? AND comercio_id = ? AND EXISTS (SELECT 1 FROM producto WHERE id = ? AND precio = ?)', x.id, ctx.comercio_id, x.id, x.precio)
      base.correr(`UPDATE lista SET impresa = ? WHERE comercio_id = ? AND estado = 'aplicada' AND impresa IS NULL`, ahora(), ctx.comercio_id)
    })
    return c.json({ ok: true })
  })
  R.get('/listas', (c) => c.json(base.todos(`SELECT l.id, l.archivo, l.origen, l.estado, l.error, l.creada, l.aplicada, l.impresa, l.resumen, p.nombre proveedor, (SELECT COUNT(*) FROM lista_item WHERE lista_id = l.id) items,
    (SELECT COUNT(*) FROM lista_item WHERE lista_id = l.id AND estado = 'dudoso') dudosos FROM lista l JOIN proveedor p ON p.id = l.proveedor_id WHERE l.comercio_id = ? ORDER BY l.creada DESC LIMIT 50`, c.get('ctx').comercio_id).map((l) => ({ ...l, resumen: l.resumen && JSON.parse(l.resumen) }))))
  R.post('/listas', async (c) => {
    const d = await leer(c, z.object({ proveedor_id: z.string(), archivo: z.object({ nombre: requerido(), datos: base64 }).optional(), texto: z.string().max(500_000).optional(), costos_sin_iva: z.boolean().optional(), bonificacion_bp: entero.min(0).max(9900).optional() }))
    return c.json({ id: subirLista(c.get('ctx'), d) })
  })
  R.get('/listas/:id', (c) => c.json(verLista(c.get('ctx'), c.req.param('id'))))
  R.post('/listas/:id/mapeo', async (c) => {
    const col = entero.min(0).max(200)
    remapear(c.get('ctx'), c.req.param('id'), await leer(c, z.object({ encabezado: entero.min(-1), nombre: col, costo: col, codigo: col.nullable(), barras: col.nullable() })))
    return c.json({ ok: true })
  })
  R.patch('/listas/:id/items/:item', async (c) => {
    const d = await leer(c, z.object({ producto_id: z.string().optional(), estado: z.enum(['confirmado', 'ignorado', 'crear', 'dudoso']).optional(), unidades_bulto: entero.min(1).max(10_000).optional(), aplicar_precio: z.boolean().optional(), precio_manual: plata.nullable().optional() }))
    cambiarItem(c.get('ctx'), c.req.param('id'), Number(c.req.param('item')), d)
    return c.json({ ok: true })
  })
  R.post('/listas/:id/nuevos', async (c) => { resolverNuevos(c.get('ctx'), c.req.param('id'), (await leer(c, z.object({ estado: z.enum(['crear', 'nuevo']) }))).estado); return c.json({ ok: true }) })
  R.post('/listas/:id/aplicar', (c) => c.json(aplicarLista(c.get('ctx'), c.req.param('id'))))
  app.route('/api/precios', R)

  // ---------- Proveedores y compras ----------
  app.get('/api/proveedores', (c) => {
    const ctx = c.get('ctx')
    if (!ctx.permisos.has('compras')) exigir(ctx, 'precios')
    return c.json(base.todos('SELECT id, nombre, cuit, telefono, email, costos_sin_iva, bonificacion_bp, (SELECT COUNT(*) FROM producto WHERE proveedor_id = proveedor.id AND activo = 1) productos FROM proveedor WHERE comercio_id = ? AND activo = 1 ORDER BY nombre', ctx.comercio_id).map((p) => ({ ...p, costos_sin_iva: !!p.costos_sin_iva })))
  })
  const cuitLimpio = (t: string | null | undefined) => {
    const d = (t ?? '').replace(/\D/g, '')
    if (d && !cuitValido(d)) throw new ErrorNegocio('El CUIT no es válido.')
    return d || null
  }
  app.post('/api/proveedores', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'compras')
    const d = await leer(c, Proveedor)
    const id = nuevoId()
    base.insertar('proveedor', { id, comercio_id: ctx.comercio_id, ...d, cuit: cuitLimpio(d.cuit) })
    return c.json({ id })
  })
  app.put('/api/proveedores/:id', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'compras')
    const d = await leer(c, Proveedor)
    propio(ctx, 'proveedor', c.req.param('id'))
    base.correr('UPDATE proveedor SET nombre = ?, cuit = ?, telefono = ?, email = ?, costos_sin_iva = ?, bonificacion_bp = ? WHERE id = ?', d.nombre, cuitLimpio(d.cuit), d.telefono, d.email, d.costos_sin_iva, d.bonificacion_bp, c.req.param('id'))
    return c.json({ ok: true })
  })
  app.get('/api/compras', (c) => { const ctx = c.get('ctx'); exigir(ctx, 'compras'); return c.json(base.todos('SELECT c.*, p.nombre proveedor, (SELECT COUNT(*) FROM compra_item WHERE compra_id = c.id) items FROM compra c JOIN proveedor p ON p.id = c.proveedor_id WHERE c.comercio_id = ? ORDER BY c.fecha DESC, c.rowid DESC LIMIT 100', ctx.comercio_id)) })
  app.post('/api/compras', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'compras')
    const d = await leer(c, z.object({ proveedor_id: z.string(), fecha: dia, comprobante_tipo: texto(40).default(''), comprobante_numero: texto(40).default(''), items: z.array(z.object({ producto_id: z.string(), cantidad: entero.positive().max(1e9), costo: plata })).min(1).max(1000) }))
    const reg = reglas(ctx)
    return c.json(base.tx(() => {
      propio(ctx, 'proveedor', d.proveedor_id)
      const id = nuevoId()
      let neto = 0, total = 0
      const lineas = d.items.map((i) => {
        const p = propio(ctx, 'producto', i.producto_id)
        const t = Math.round((i.costo * i.cantidad) / 1000)
        total += t; neto += Math.round((t * 10000) / (10000 + p.iva_bp))
        return { ...i, p }
      })
      base.insertar('compra', { id, comercio_id: ctx.comercio_id, proveedor_id: d.proveedor_id, fecha: d.fecha, comprobante_tipo: d.comprobante_tipo, comprobante_numero: d.comprobante_numero, neto, iva: total - neto, total, usuario_id: ctx.usuario_id })
      const sugerencias: Fila[] = []
      for (const { p, cantidad, costo } of lineas) {
        base.insertar('compra_item', { compra_id: id, producto_id: p.id, cantidad, costo, iva_bp: p.iva_bp })
        moverStock(ctx, p.id, 'compra', cantidad, { tipo: 'compra', id })
        base.correr('UPDATE producto SET costo = ?, costo_reposicion = ?, proveedor_id = COALESCE(proveedor_id, ?) WHERE id = ?', costo, costo, d.proveedor_id, p.id)
        if (costo !== p.costo_reposicion) {
          const nuevo = { ...p, costo_reposicion: costo }
          const m = conMargen(nuevo, reg)
          if (m.precio_sugerido !== null && m.precio_sugerido !== p.precio) sugerencias.push({ id: p.id, nombre: p.nombre, costo_anterior: p.costo_reposicion, costo, precio: p.precio, sugerido: m.precio_sugerido, bajo_costo: m.bajo_costo })
        }
      }
      return { id, total, sugerencias }
    }))
  })

  // ---------- Clientes ----------
  app.get('/api/clientes', (c) => { const ctx = c.get('ctx'); return c.json(base.todos('SELECT * FROM cliente WHERE comercio_id = ? AND activo = 1 ORDER BY nombre', ctx.comercio_id).map((x) => ({ ...x, cuenta_corriente: !!x.cuenta_corriente }))) })
  app.get('/api/clientes/:id', (c) => {
    const ctx = c.get('ctx')
    const cli = propio(ctx, 'cliente', c.req.param('id'))
    let saldo = cli.saldo
    const movs = base.todos('SELECT id, tipo, monto, medio, nota, fecha, ref_id FROM cuenta_mov WHERE cliente_id = ? ORDER BY id DESC LIMIT 200', cli.id).map((m) => { const r = { ...m, saldo }; saldo -= m.monto; return r })
    return c.json({ ...cli, cuenta_corriente: !!cli.cuenta_corriente, movimientos: movs })
  })
  const datosCliente = (d: z.output<typeof Cliente>) => {
    const documento = d.documento.replace(/\D/g, '')
    if (documento.length === 11 && !cuitValido(documento)) throw new ErrorNegocio('El CUIT no es válido.')
    if ((d.condicion_iva === 'responsable_inscripto' || d.condicion_iva === 'monotributo') && documento.length !== 11) throw new ErrorNegocio('Un responsable inscripto o monotributista necesita CUIT.')
    return { ...d, documento }
  }
  app.post('/api/clientes', async (c) => {
    const ctx = c.get('ctx')
    const d = datosCliente(await leer(c, Cliente))
    // El cajero puede dar de alta un cliente para facturarle, pero no habilitarle crédito.
    if (d.cuenta_corriente || d.limite) exigir(ctx, 'clientes')
    const id = nuevoId()
    base.insertar('cliente', { id, comercio_id: ctx.comercio_id, ...d })
    return c.json({ id })
  })
  app.put('/api/clientes/:id', async (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'clientes')
    const d = datosCliente(await leer(c, Cliente))
    const x = propio(ctx, 'cliente', c.req.param('id'))
    base.correr('UPDATE cliente SET nombre=?, documento=?, condicion_iva=?, telefono=?, email=?, domicilio=?, cuenta_corriente=?, limite=? WHERE id=?', d.nombre, d.documento, d.condicion_iva, d.telefono, d.email, d.domicilio, d.cuenta_corriente, d.limite, x.id)
    if (x.limite !== d.limite) auditar(ctx, 'cuenta', `Límite de ${d.nombre}: ${x.limite / 100} → ${d.limite / 100}`, x.id)
    return c.json({ ok: true })
  })

  // ---------- Tablero, reportes y auditoría ----------
  app.get('/api/tablero', (c) => {
    const ctx = c.get('ctx'); exigir(ctx, 'reportes')
    const hoy = diaLocal(), v = ventas(ctx, hoy, hoy)
    const hace7 = diaLocal(new Date(Date.now() - 7 * 86400_000).toISOString())
    const verCostos = ctx.permisos.has('ver_costos')
    const aPerdida = verCostos ? completo(ctx, base.todos('SELECT * FROM producto WHERE comercio_id = ? AND activo = 1 AND precio < costo_reposicion ORDER BY (costo_reposicion - precio) * 1.0 / costo_reposicion DESC LIMIT 200', ctx.comercio_id)) : []
    return c.json({
      hoy: { total: v.total, ventas: v.ventas, margen: verCostos ? v.margen : null, por_medio: v.por_medio }, semana_pasada: ventas(ctx, hace7, hace7).total,
      a_perdida: aPerdida.map((p) => ({ id: p.id, nombre: p.nombre, costo: p.costo_reposicion, precio: p.precio, sugerido: p.precio_sugerido })),
      productos: base.uno('SELECT COUNT(*) n FROM producto WHERE comercio_id = ? AND activo = 1', ctx.comercio_id)!.n,
      etiquetas: base.uno('SELECT COUNT(*) n FROM etiqueta_pendiente WHERE comercio_id = ?', ctx.comercio_id)!.n,
      stock_minimo: base.todos('SELECT id, nombre, stock, stock_minimo, unidad FROM producto WHERE comercio_id = ? AND activo = 1 AND stock_minimo > 0 AND stock <= stock_minimo ORDER BY stock LIMIT 50', ctx.comercio_id),
      deuda_clientes: base.uno('SELECT COALESCE(SUM(saldo),0) s FROM cliente WHERE comercio_id = ? AND saldo > 0', ctx.comercio_id)!.s,
      rechazados: base.uno(`SELECT COUNT(*) n FROM comprobante WHERE comercio_id = ? AND estado = 'rechazado'`, ctx.comercio_id)!.n,
      pagos_sin_venta: pagosSinVenta(ctx).length, listas_en_revision: base.uno(`SELECT COUNT(*) n FROM lista WHERE comercio_id = ? AND estado = 'revision'`, ctx.comercio_id)!.n,
      alertas: base.todos('SELECT id, accion, detalle, fecha FROM auditoria WHERE comercio_id = ? AND alerta = 1 AND fecha >= ? ORDER BY id DESC LIMIT 10', ctx.comercio_id, new Date(Date.now() - 7 * 86400_000).toISOString()),
      plata_salvada: verCostos ? plataSalvada(ctx) : null,
    })
  })
  const rango = (c: Context) => {
    const desde = dia.parse(c.req.query('desde')), hasta = dia.parse(c.req.query('hasta'))
    if (desde > hasta) throw new ErrorNegocio('La fecha de inicio es posterior a la de fin.')
    return [desde, hasta] as const
  }
  const P = new Hono<Env>()
  P.use(async (c, next) => { exigir(c.get('ctx'), 'reportes'); await next() })
  P.get('/ventas', (c) => {
    const ctx = c.get('ctx'), r = ventas(ctx, ...rango(c))
    if (ctx.permisos.has('ver_costos')) return c.json(r)
    return c.json({ ...r, margen: null, por_categoria: r.por_categoria.map((x) => ({ ...x, margen: null })), productos: r.productos.map((p) => ({ ...p, margen: null })) })
  })
  P.get('/stock', (c) => { exigir(c.get('ctx'), 'ver_costos'); return c.json(stockValorizado(c.get('ctx'))) })
  P.get('/sin-movimiento', (c) => { exigir(c.get('ctx'), 'ver_costos'); return c.json(sinMovimiento(c.get('ctx'), Math.min(365, Math.max(1, Number(c.req.query('dias')) || 30)))) })
  P.get('/plata-salvada', (c) => {
    exigir(c.get('ctx'), 'ver_costos')
    return c.json(Array.from({ length: 8 }, (_, i) => plataSalvada(c.get('ctx'), diaLocal(new Date(Date.now() - i * 7 * 86400_000).toISOString()))))
  })
  P.get('/auditoria', (c) => c.json(base.todos('SELECT a.id, a.accion, a.detalle, a.alerta, a.fecha, u.nombre usuario FROM auditoria a LEFT JOIN usuario u ON u.id = a.usuario_id WHERE a.comercio_id = ? ORDER BY a.id DESC LIMIT 500', c.get('ctx').comercio_id)))
  P.get('/ventas.xlsx', (c) => { exigir(c.get('ctx'), 'ver_costos'); const r = rango(c); return excel(c, `ventas-${r[0]}-a-${r[1]}`, hojasVentas(c.get('ctx'), ...r)) })
  P.get('/contador.xlsx', (c) => { const r = rango(c); return excel(c, `contador-${r[0]}-a-${r[1]}`, libroContador(c.get('ctx'), ...r)) })
  app.route('/api/reportes', P)

  // ---------- Configuración ----------
  const F = new Hono<Env>()
  F.use(async (c, next) => { exigir(c.get('ctx'), 'configurar'); await next() })
  F.get('/', (c) => {
    const ctx = c.get('ctx')
    return c.json({
      comercio: comercio(ctx), cajas: base.todos('SELECT * FROM caja WHERE comercio_id = ? ORDER BY punto_venta', ctx.comercio_id), medios: base.todos('SELECT clave, ajuste_bp, activo FROM medio_pago WHERE comercio_id = ? ORDER BY orden', ctx.comercio_id),
      proveedores_fiscales: proveedoresFiscales(), mercadopago: !!leerSecreto(base, ctx.comercio_id, 'mercadopago:token'), mercadopago_webhook: !!leerSecreto(base, ctx.comercio_id, 'mercadopago:webhook'),
    })
  })
  F.put('/comercio', async (c) => {
    const ctx = c.get('ctx')
    const d = await leer(c, z.object({ nombre: requerido(), razon_social: requerido(), cuit: requerido(20), condicion_iva: condicion.exclude(['consumidor_final']), domicilio: texto(), ingresos_brutos: texto(40), telefono: texto(40), ancho_ticket: z.union([z.literal(58), z.literal(80)]), comparte_catalogo: z.boolean(), ambiente_fiscal: z.enum(['homologacion', 'produccion']), proveedor_fiscal: z.string(), tope_consumidor_final: plata }))
    const cuit = cuitLimpio(d.cuit)!
    validarAmbiente(d.proveedor_fiscal, d.ambiente_fiscal)
    const antes = comercio(ctx)
    base.tx(() => {
      const k = Object.keys(d) as (keyof typeof d)[]
      base.correr(`UPDATE comercio SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`, ...k.map((x) => (x === 'cuit' ? cuit : d[x])), ctx.comercio_id)
      if (d.comparte_catalogo && !antes.comparte_catalogo) compartirTodo(ctx)
      if (!d.comparte_catalogo && antes.comparte_catalogo) dejarDeCompartir(ctx)
      auditar(ctx, 'configuracion', 'Se cambiaron los datos del comercio')
    })
    return c.json({ ok: true })
  })
  F.put('/medios', async (c) => {
    const ctx = c.get('ctx')
    const d = await leer(c, z.array(z.object({ clave: z.string(), ajuste_bp: entero.min(-9000).max(20000), activo: z.boolean() })))
    base.tx(() => {
      for (const m of d) base.correr('UPDATE medio_pago SET ajuste_bp = ?, activo = ? WHERE comercio_id = ? AND clave = ?', m.clave === 'cuenta_corriente' ? 0 : m.ajuste_bp, m.activo || m.clave === 'efectivo', ctx.comercio_id, m.clave)
      auditar(ctx, 'configuracion', 'Se cambiaron los medios de pago')
    })
    return c.json({ ok: true })
  })
  const Caja = z.object({ nombre: requerido(60), punto_venta: entero.min(1).max(99999), terminal_point: texto(100).nullish(), pos_qr: texto(60).nullish(), activa: z.boolean().default(true) })
  const puntoLibre = (ctx: Contexto, pv: number, id = '') => { if (base.uno('SELECT 1 FROM caja WHERE comercio_id = ? AND punto_venta = ? AND id <> ?', ctx.comercio_id, pv, id)) throw new ErrorNegocio('Otra caja ya usa ese punto de venta.', 409) }
  F.post('/cajas', async (c) => {
    const ctx = c.get('ctx'), d = await leer(c, Caja)
    puntoLibre(ctx, d.punto_venta)
    base.insertar('caja', { id: nuevoId(), comercio_id: ctx.comercio_id, sucursal_id: base.uno('SELECT id FROM sucursal WHERE comercio_id = ? LIMIT 1', ctx.comercio_id)!.id, ...d, terminal_point: d.terminal_point || null, pos_qr: d.pos_qr || null })
    base.correr('UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = ?', ctx.comercio_id)
    return c.json({ ok: true })
  })
  F.put('/cajas/:id', async (c) => {
    const ctx = c.get('ctx'), d = await leer(c, Caja), id = c.req.param('id')
    propio(ctx, 'caja', id); puntoLibre(ctx, d.punto_venta, id)
    base.correr('UPDATE caja SET nombre = ?, punto_venta = ?, terminal_point = ?, pos_qr = ?, activa = ? WHERE id = ?', d.nombre, d.punto_venta, d.terminal_point || null, d.pos_qr || null, d.activa, id)
    base.correr('UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = ?', ctx.comercio_id)
    return c.json({ ok: true })
  })
  F.put('/mercadopago', async (c) => {
    const ctx = c.get('ctx'), d = await leer(c, z.object({ token: texto(500).optional(), webhook: texto(500).optional() }))
    if (d.token) guardarSecreto(base, ctx.comercio_id, 'mercadopago:token', d.token)
    if (d.webhook) guardarSecreto(base, ctx.comercio_id, 'mercadopago:webhook', d.webhook)
    auditarCredencial(ctx)
    return c.json({ ok: true })
  })
  F.get('/mercadopago/terminales', async (c) => c.json(await terminales(c.get('ctx'))))
  F.post('/importar/analizar', async (c) => {
    const d = await leer(c, z.object({ tipo: z.enum(['productos', 'clientes', 'proveedores']), nombre: requerido(), datos: base64 }))
    const g = leerGrilla(d.nombre, d.datos)
    return c.json({ ...analizar(d.tipo as TipoImportacion, g), grilla: g })
  })
  F.post('/importar', async (c) => {
    const d = await leer(c, z.object({ tipo: z.enum(['productos', 'clientes', 'proveedores']), grilla: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).max(50_000), encabezado: entero.min(0), mapeo: z.record(z.string(), entero.nullable()) }))
    return c.json(importar(c.get('ctx'), d.tipo, d.grilla as Grilla, d.encabezado, d.mapeo))
  })
  app.route('/api/config', F)

  const U = new Hono<Env>()
  U.use(async (c, next) => { exigir(c.get('ctx'), 'usuarios'); await next() })
  const Usuario = z.object({ nombre: requerido(), email: z.email(), clave: z.string().min(8).max(200), rol: z.enum(['dueno', 'encargado', 'cajero']), permisos: z.array(permiso).optional() })
  U.get('/', (c) => c.json(base.todos('SELECT id, nombre, email, rol, permisos, activo FROM usuario WHERE comercio_id = ? ORDER BY nombre', c.get('ctx').comercio_id).map((u) => ({ ...u, permisos: JSON.parse(u.permisos), activo: !!u.activo }))))
  U.post('/', async (c) => c.json({ id: crearUsuario(c.get('ctx'), await leer(c, Usuario)) }))
  U.patch('/:id', async (c) => { editarUsuario(c.get('ctx'), c.req.param('id'), await leer(c, Usuario.omit({ email: true }).partial().extend({ activo: z.boolean().optional() }))); return c.json({ ok: true }) })
  app.route('/api/usuarios', U)

  app.all('/api/*', (c) => c.json({ error: 'No existe.' }, 404))
  return app
}
