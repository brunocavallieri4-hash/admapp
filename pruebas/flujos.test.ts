/** Flujos completos contra la API real, con base en memoria y un Mercado Pago de mentira. */
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { crearApp } from '../servidor/app.ts'
import { Base, diaLocal, prepararCifrado, type Fila } from '../servidor/base.ts'
import { procesarCola, registrarProveedor, type SolicitudFiscal } from '../servidor/fiscal.ts'
import { esperarLista } from '../servidor/listas.ts'
import { escribirXlsx, leerXlsx } from '../servidor/planilla.ts'

prepararCifrado(null)
const base = new Base(':memory:')
let ip = 0
const app = crearApp(base, () => String(ip++))

class Cliente {
  cookie = ''
  async pedir(metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}): Promise<{ estado: number; j: any }> {
    const r = await app.request(ruta, { method: metodo, headers: { 'x-app': '1', cookie: this.cookie, 'content-type': 'application/json', ...extra }, ...(cuerpo !== undefined && { body: JSON.stringify(cuerpo) }) })
    const c = r.headers.get('set-cookie')
    if (c) this.cookie = c.split(';')[0]!
    const t = await r.text()
    return { estado: r.status, j: t ? JSON.parse(t) : null }
  }
  async ok(metodo: string, ruta: string, cuerpo?: unknown): Promise<any> {
    const r = await this.pedir(metodo, ruta, cuerpo)
    assert.equal(r.estado, 200, `${metodo} ${ruta}: ${JSON.stringify(r.j)}`)
    return r.j
  }
  async op(tipo: string, datos: Fila): Promise<any> {
    const id = datos.id ?? randomUUID()
    return (await this.ok('POST', '/api/sync', { ops: [{ id, tipo, datos: { id, fecha: new Date().toISOString(), ...datos } }] })).resultados[0]
  }
}

async function alta(nombre: string, cuit = '30-50001091-2', condicion_iva = 'responsable_inscripto') {
  const c = new Cliente()
  await c.ok('POST', '/api/registro', { nombre, razon_social: nombre, cuit, condicion_iva, usuario: 'Ana', email: `${nombre.toLowerCase().replace(/\s/g, '')}@prueba.test`, clave: 'clave-de-prueba' })
  return c
}
async function conTurno(nombre: string) {
  const c = await alta(nombre)
  const caja = (await c.ok('GET', '/api/pos/datos')).cajas[0].id as string
  const turno = randomUUID()
  assert.ok((await c.op('turno', { id: turno, caja_id: caja, monto_inicial: 100000 })).ok)
  return { c, caja, turno }
}
const venta = (turno_id: string, items: [string, number, number][], medio = 'efectivo', extra: Fila = {}) => ({
  turno_id, comprobante: 'factura', items: items.map(([producto_id, cantidad, precio]) => ({ producto_id, cantidad, precio })),
  pagos: [{ medio, base: items.reduce((s, [, q, p]) => s + Math.round((p * q) / 1000), 0) }], ...extra,
})
const b64 = (d: Uint8Array | string) => Buffer.from(d as string).toString('base64')
const stock = async (c: Cliente, id: string) => (await c.ok('GET', '/api/productos')).find((p: Fila) => p.id === id).stock

test('remarcar con una lista: lee, empareja, aplica, etiqueta y recuerda', async () => {
  const c = await alta('Remarcar')
  await c.ok('PUT', '/api/precios/reglas', [{ ambito: 'general', valor: '', margen_bp: 4000, redondeo: '10', tope_bp: null }])
  const prov = (await c.ok('POST', '/api/proveedores', { nombre: 'Norte', cuit: '30-50001091-2' })).id
  const yerba = await c.ok('POST', '/api/productos', { nombre: 'Yerba Playadito 1kg', barras: ['7790070410122'], costo: 300000, precio: 320000 })
  const fideo = await c.ok('POST', '/api/productos', { nombre: 'Fideos Matarazzo Tirabuzón 500g', costo: 100000, precio: 140000 })
  const coca = await c.ok('POST', '/api/productos', { nombre: 'Coca Cola 2,25 L', costo: 200000, precio: 280000 })
  await c.ok('POST', '/api/precios/etiquetas/impresas', (await c.ok('GET', '/api/precios/etiquetas')).map((e: Fila) => ({ id: e.id, precio: e.precio })))

  const archivo = escribirXlsx([{ nombre: 'Lista', filas: [['DISTRIBUIDORA NORTE'], ['Codigo', 'Codigo de barras', 'Descripcion', 'Precio'], [1, '7790070410122', 'PLAYADITO 1K', 3500], [2, null, 'FIDEOS MATARAZZO TIRABUZON X 500 GR', 1200], [3, null, 'COCA COLA 2.25L', 12000], [4, null, 'Lavandina Ayudin 1L', 900]] }])
  const id = (await c.ok('POST', '/api/precios/listas', { proveedor_id: prov, archivo: { nombre: 'lista.xlsx', datos: b64(archivo) } })).id
  await esperarLista(id)
  let l = await c.ok('GET', `/api/precios/listas/${id}`)
  assert.equal(l.estado, 'revision', l.error)
  assert.deepEqual(l.items.map((i: Fila) => i.estado), ['auto', 'auto', 'dudoso', 'nuevo'])
  assert.match(l.items[2].aviso, /bulto de 6/)
  assert.equal(l.items[0].producto.bajo_costo_hoy, true)
  assert.equal(l.items[0].precio, 490000)

  await c.ok('PATCH', `/api/precios/listas/${id}/items/${l.items[2].id}`, { estado: 'confirmado', unidades_bulto: 6 })
  await c.ok('POST', `/api/precios/listas/${id}/nuevos`, { estado: 'crear' })
  const r = await c.ok('POST', `/api/precios/listas/${id}/aplicar`)
  assert.deepEqual([r.precios, r.creados, r.perdida_corregida, r.sin_resolver], [2, 1, 1, 0])
  assert.equal((await c.pedir('POST', `/api/precios/listas/${id}/aplicar`)).estado, 409)

  const ps = await c.ok('GET', '/api/productos')
  const de = (pid: string) => ps.find((p: Fila) => p.id === pid)
  assert.deepEqual([de(yerba.id).precio, de(yerba.id).costo_reposicion, de(yerba.id).costo], [490000, 350000, 300000])
  assert.equal(de(fideo.id).precio, 168000)
  assert.equal(de(coca.id).costo_reposicion, 200000)
  const et = await c.ok('GET', '/api/precios/etiquetas')
  assert.equal(et.length, 3)
  assert.equal(et.find((e: Fila) => e.id === yerba.id).precio_anterior, 320000)

  // La próxima lista del mismo proveedor ya reconoce el bulto confirmado.
  const id2 = (await c.ok('POST', '/api/precios/listas', { proveedor_id: prov, texto: 'COCA COLA 2.25L $ 13.200\nPLAYADITO 1K $ 3.600' })).id
  await esperarLista(id2)
  l = await c.ok('GET', `/api/precios/listas/${id2}`)
  assert.deepEqual(l.items.map((i: Fila) => [i.estado, i.metodo, i.costo]), [['auto', 'recordado', 220000], ['auto', 'recordado', 360000]])
})

test('una baja de costo no baja el precio salvo que se marque', async () => {
  const c = await alta('Bajas')
  const prov = (await c.ok('POST', '/api/proveedores', { nombre: 'P', costos_sin_iva: true })).id
  const p = await c.ok('POST', '/api/productos', { nombre: 'Aceite Natura 900ml', costo: 100000, precio: 150000 })
  const id = (await c.ok('POST', '/api/precios/listas', { proveedor_id: prov, texto: 'Aceite Natura 900 ml $ 700' })).id
  await esperarLista(id)
  const i = (await c.ok('GET', `/api/precios/listas/${id}`)).items[0]
  assert.deepEqual([i.costo, i.precio, i.aplicar], [84700, 119000, false])
  await c.ok('POST', `/api/precios/listas/${id}/aplicar`)
  const q = (await c.ok('GET', '/api/productos')).find((x: Fila) => x.id === p.id)
  assert.deepEqual([q.precio, q.costo_reposicion], [150000, 84700])
})

test('una foto sin IA configurada da un error claro', async () => {
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE']) delete process.env[k]
  const c = await alta('Foto')
  const prov = (await c.ok('POST', '/api/proveedores', { nombre: 'P' })).id
  const id = (await c.ok('POST', '/api/precios/listas', { proveedor_id: prov, archivo: { nombre: 'foto.jpg', datos: b64('x') } })).id
  await esperarLista(id)
  const l = await c.ok('GET', `/api/precios/listas/${id}`)
  assert.equal(l.estado, 'error')
  assert.match(l.error, /clave de IA/)
})

test('venta: stock, factura, reenvío sin duplicar, devolución con nota de crédito y arqueo', async () => {
  const { c, turno } = await conTurno('Ventas')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Galletitas', costo: 50000, precio: 100000, stock_inicial: 10000 })
  const id = randomUUID()
  const datos = { id, fecha: new Date().toISOString(), ...venta(turno, [[p.id, 3000, 100000]]) }
  const r1 = await c.op('venta', datos), r2 = await c.op('venta', datos)
  assert.ok(r1.ok, r1.error)
  assert.deepEqual(r1, r2)
  assert.equal(await stock(c, p.id), 7000)
  assert.equal((await c.ok('GET', '/api/ventas')).length, 1)

  const dev = await c.op('devolucion', { turno_id: turno, venta_id: id, motivo: 'Vencidas', medio: 'efectivo', items: [{ item_id: (await c.ok('GET', `/api/ventas/${id}`)).items[0].id, cantidad: 1000 }] })
  assert.ok(dev.ok, dev.error)
  assert.equal(await stock(c, p.id), 8000)
  const demas = await c.op('devolucion', { turno_id: turno, venta_id: id, motivo: 'x', medio: 'efectivo', items: [{ item_id: (await c.ok('GET', `/api/ventas/${id}`)).items[0].id, cantidad: 2500 }] })
  assert.match(demas.error, /solo quedan 2/)

  await procesarCola(base)
  const v = await c.ok('GET', `/api/ventas/${id}`)
  assert.deepEqual([v.comprobante.letra, v.comprobante.estado, v.comprobante.numero, v.comprobante.neto + v.comprobante.iva], ['B', 'autorizado', 1, 300000])
  const nc = (await c.ok('GET', `/api/ventas/${dev.resultado.venta_id}`)).comprobante
  // La nota de crédito espera a la factura; puede necesitar otra vuelta de la cola.
  assert.equal(nc.clase, 'nota_credito')

  assert.ok((await c.op('movimiento', { turno_id: turno, tipo: 'retiro', monto: 20000, motivo: 'Proveedor' })).ok)
  const cierre = await c.ok('POST', `/api/turnos/${turno}/cerrar`, { contado: { efectivo: 279000 } })
  assert.deepEqual([cierre.esperado.efectivo, cierre.diferencia], [280000, -1000])
  assert.equal((await c.pedir('POST', `/api/turnos/${turno}/cerrar`, { contado: {} })).estado, 409)
})

test('el total debe cerrar y el cajero no puede saltearse permisos', async () => {
  const { c, caja } = await conTurno('Permisos')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Alfajor', costo: 50000, precio: 40000 })
  await c.ok('POST', '/api/usuarios', { nombre: 'Leo', email: 'leo@prueba.test', clave: 'clave-cajero', rol: 'cajero' })
  const k = new Cliente()
  await k.ok('POST', '/api/ingreso', { email: 'leo@prueba.test', clave: 'clave-cajero' })
  const turno = randomUUID()
  await k.op('turno', { id: turno, caja_id: caja, monto_inicial: 0 })
  assert.match((await k.op('venta', venta(turno, [[p.id, 1000, 40000]], 'efectivo', { pagos: [{ medio: 'efectivo', base: 30000 }] }))).error, /no coinciden/)
  assert.match((await k.op('venta', venta(turno, [[p.id, 1000, 40000]], 'efectivo', { desc_bp: 1000, pagos: [{ medio: 'efectivo', base: 36000 }] }))).error, /descuentos/)
  assert.match((await k.op('movimiento', { turno_id: turno, tipo: 'retiro', monto: 100, motivo: 'x' })).error, /permiso/)
  for (const [m, r] of [['GET', '/api/precios/reglas'], ['GET', '/api/tablero'], ['GET', '/api/config'], ['GET', '/api/usuarios'], ['GET', '/api/reportes/auditoria'], ['GET', `/api/productos/${p.id}/historial`]]) assert.equal((await k.pedir(m!, r!)).estado, 403, r)
  assert.equal((await k.ok('GET', '/api/productos'))[0].costo_reposicion, undefined)
  const pos = await k.ok('GET', '/api/pos/datos')
  assert.equal(pos.productos[0].bajo_costo, true)
  assert.equal(JSON.stringify(pos).includes('costo_reposicion'), false)
  // Un precio que nunca existió se registra, pero queda como alerta para el dueño.
  assert.ok((await k.op('venta', venta(turno, [[p.id, 1000, 12300]]))).ok)
  assert.ok((await c.ok('GET', '/api/tablero')).alertas.some((a: Fila) => /Alfajor se vendió/.test(a.detalle)))
  assert.equal((await k.pedir('POST', '/api/salida', undefined, { 'x-app': '' })).estado, 403)
})

test('fiado: valida límite en línea, avisa si fue sin internet y cobra la deuda', async () => {
  const { c, turno } = await conTurno('Fiado')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Pan', costo: 50000, precio: 100000 })
  const cli = (await c.ok('POST', '/api/clientes', { nombre: 'Marta', cuenta_corriente: true, limite: 150000 })).id
  assert.match((await c.op('venta', venta(turno, [[p.id, 1000, 100000]], 'cuenta_corriente'))).error, /cliente habilitado/)
  assert.ok((await c.op('venta', venta(turno, [[p.id, 1000, 100000]], 'cuenta_corriente', { cliente_id: cli }))).ok)
  assert.match((await c.op('venta', venta(turno, [[p.id, 1000, 100000]], 'cuenta_corriente', { cliente_id: cli }))).error, /límite/)
  assert.ok((await c.op('venta', venta(turno, [[p.id, 1000, 100000]], 'cuenta_corriente', { cliente_id: cli, offline: true }))).ok)
  assert.equal((await c.op('cobro_cuenta', { turno_id: turno, cliente_id: cli, monto: 50000, medio: 'efectivo' })).resultado.saldo, 150000)
  const f = await c.ok('GET', `/api/clientes/${cli}`)
  assert.deepEqual([f.saldo, f.movimientos.map((m: Fila) => m.saldo)], [150000, [150000, 200000, 100000]])
  assert.equal((await c.ok('GET', `/api/turnos/${turno}`)).esperado.efectivo, 150000)
})

test('un comercio no puede ver ni tocar datos de otro', async () => {
  const a = await conTurno('Inquilino A'), b = await conTurno('Inquilino B')
  const p = await a.c.ok('POST', '/api/productos', { nombre: 'Secreto', costo: 1, precio: 2 })
  const v = randomUUID()
  assert.ok((await a.c.op('venta', { id: v, ...venta(a.turno, [[p.id, 1000, 2]]) })).ok)
  assert.deepEqual(await b.c.ok('GET', '/api/productos'), [])
  for (const [m, r, d] of [['PATCH', `/api/productos/${p.id}`, { precio: 1 }], ['GET', `/api/ventas/${v}`, undefined], ['GET', `/api/turnos/${a.turno}`, undefined], ['POST', '/api/stock', { producto_id: p.id, tipo: 'merma', cantidad: 1, nota: 'x' }], ['POST', '/api/precios/aplicar', [{ id: p.id, precio: 5 }]]] as const) {
    assert.equal((await b.c.pedir(m, r, d)).estado, 404, r)
  }
  assert.match((await b.c.op('venta', venta(b.turno, [[p.id, 1000, 2]]))).error, /No se encontró/)
  assert.match((await b.c.op('venta', venta(a.turno, [[p.id, 1000, 2]]))).error, /No se encontró/)
})

test('fiscal: si el proveedor se cae reintenta con el mismo número y sin huecos', async () => {
  const { c, turno } = await conTurno('Fiscal')
  const pedidos: SolicitudFiscal[] = []
  let caido = true
  registrarProveedor({ nombre: 'prueba', ambientes: ['homologacion', 'produccion'], async emitir(s) {
    pedidos.push(s)
    if (caido) throw new Error('timeout')
    return s.total === 77700 ? { estado: 'rechazado', error: 'no' } : { estado: 'autorizado', cae: '1'.repeat(14), cae_vence: '2027-01-01' }
  } })
  base.correr(`UPDATE comercio SET proveedor_fiscal = 'prueba' WHERE nombre = 'Fiscal'`)
  const p = await c.ok('POST', '/api/productos', { nombre: 'Cosa', costo: 100, precio: 100000 })
  for (const t of [100000, 77700, 100000]) assert.ok((await c.op('venta', venta(turno, [[p.id, 1000, t]]))).ok)
  await procesarCola(base); await procesarCola(base)
  assert.deepEqual([...new Set(pedidos.map((x) => x.numero))], [1], 'mientras el 1 está en duda no se emite el 2')
  caido = false
  for (let i = 0; i < 4; i++) { base.correr(`UPDATE comprobante SET proximo_intento = '2020' WHERE estado = 'pendiente'`); await procesarCola(base) }
  assert.equal(new Set(pedidos.filter((x) => x.numero === 1).map((x) => x.idempotencia)).size, 1)
  const f = base.todos(`SELECT estado, numero FROM comprobante WHERE comercio_id = (SELECT id FROM comercio WHERE nombre = 'Fiscal') ORDER BY creado`)
  assert.deepEqual(f.map((x) => [x.estado, x.numero]), [['autorizado', 1], ['rechazado', null], ['autorizado', 2]])
})

test('factura A sin CUIT se rechaza, se corrige el cliente y se reintenta', async () => {
  const { c, turno } = await conTurno('Letra A')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Cosa', costo: 100, precio: 1000 })
  assert.equal((await c.pedir('POST', '/api/clientes', { nombre: 'SRL', condicion_iva: 'responsable_inscripto' })).estado, 400)
  const cli = (await c.ok('POST', '/api/clientes', { nombre: 'SRL' })).id
  base.correr(`UPDATE cliente SET condicion_iva = 'responsable_inscripto' WHERE id = ?`, cli)
  assert.ok((await c.op('venta', venta(turno, [[p.id, 1000, 1000]], 'efectivo', { cliente_id: cli }))).ok)
  const [r] = await c.ok('GET', '/api/comprobantes/rechazados')
  assert.match(r.error, /CUIT/)
  await c.ok('PUT', `/api/clientes/${cli}`, { nombre: 'SRL', documento: '30500010912', condicion_iva: 'responsable_inscripto' })
  await c.ok('POST', `/api/comprobantes/${r.id}/reintentar`)
  await procesarCola(base)
  assert.equal((await c.ok('GET', `/api/ventas/${r.venta_id}`)).comprobante.estado, 'autorizado')
})

let mp: ReturnType<typeof createServer>
const ordenes = new Map<string, any>()
before(async () => {
  mp = createServer((q, s) => {
    let t = ''
    q.on('data', (d) => (t += d)).on('end', () => {
      s.setHeader('content-type', 'application/json')
      if (q.headers.authorization !== 'Bearer TOKEN') { s.statusCode = 401; return s.end('{}') }
      if (q.method === 'POST' && q.url === '/v1/orders') {
        const o = { ...JSON.parse(t), id: `ORD${ordenes.size + 1}`, status: 'created', type_response: { qr_data: 'QR-DATA' }, idem: q.headers['x-idempotency-key'] }
        ordenes.set(o.id, o); return s.end(JSON.stringify(o))
      }
      const o = ordenes.get(q.url!.split('/')[3]!)
      if (q.url!.endsWith('/cancel')) o.status = 'canceled'
      s.end(JSON.stringify(o))
    })
  })
  await new Promise<void>((r) => mp.listen(0, '127.0.0.1', r))
  process.env.MP_API_URL = `http://127.0.0.1:${(mp.address() as { port: number }).port}`
})
after(() => mp.close())

test('Mercado Pago: orden QR, aviso firmado, conciliación con la venta y cancelación', async () => {
  const { c, caja, turno } = await conTurno('Cobros')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Cosa', costo: 100, precio: 123450 })
  await c.ok('PUT', '/api/config/mercadopago', { token: 'TOKEN', webhook: 'SECRETO' })
  assert.equal(base.todos(`SELECT valor FROM secreto`).some((s) => /TOKEN|SECRETO/.test(s.valor)), false)
  await c.ok('PUT', `/api/config/cajas/${caja}`, { nombre: 'Caja 1', punto_venta: 1, pos_qr: 'CAJA1' })
  const cobro = await c.ok('POST', '/api/cobros', { caja_id: caja, monto: 123450, tipo: 'qr' })
  const orden = ordenes.get(cobro.externo_id)
  assert.deepEqual([cobro.qr, orden.total_amount, orden.config.qr, orden.external_reference], ['QR-DATA', '1234.50', { external_pos_id: 'CAJA1', mode: 'dynamic' }, cobro.id])

  const conPago = venta(turno, [[p.id, 1000, 123450]], 'mercadopago_qr', { pagos: [{ medio: 'mercadopago_qr', base: 123450, pago_electronico_id: cobro.id }] })
  assert.match((await c.op('venta', conPago)).error, /no está aprobado/)

  orden.status = 'processed'
  const com = base.uno(`SELECT id FROM comercio WHERE nombre = 'Cobros'`)!.id
  const avisar = (secreto: string) => {
    const v1 = createHmac('sha256', secreto).update(`id:${orden.id.toLowerCase()};request-id:req1;ts:99;`).digest('hex')
    return app.request(`/api/webhooks/mercadopago/${com}?data.id=${orden.id}`, { method: 'POST', body: '{}', headers: { 'x-signature': `ts=99,v1=${v1}`, 'x-request-id': 'req1' } })
  }
  assert.equal((await avisar('FALSO')).status, 401)
  assert.equal((await avisar('SECRETO')).status, 200)
  assert.equal(base.uno('SELECT estado FROM pago_electronico WHERE id = ?', cobro.id)!.estado, 'aprobado')
  assert.ok((await c.op('venta', conPago)).ok)
  assert.match((await c.op('venta', conPago)).error, /otra venta/)

  const otro = await c.ok('POST', '/api/cobros', { caja_id: caja, monto: 1000, tipo: 'qr' })
  assert.equal((await c.ok('POST', `/api/cobros/${otro.id}/cancelar`)).estado, 'rechazado')
  assert.equal((await c.pedir('POST', `/api/cobros/${otro.id}/simular`, { estado: 'aprobado' })).estado, 400)
})

test('importa productos y clientes, informa las filas con error y no duplica', async () => {
  const c = await alta('Importar')
  const csv = 'Código;Código de barras;Producto;Rubro;Proveedor;Costo;Precio;Stock;IVA\n1;7790070410122;Arroz;Almacén;Norte;1.000,50;1.500;12;21\n2;;Pan;Almacén;Norte;500;;3,5;10,5\n3;;;Almacén;;1;1;1;21\n4;;Raro;;;abc;1;1;21'
  const a = await c.ok('POST', '/api/config/importar/analizar', { tipo: 'productos', nombre: 'p.csv', datos: b64(csv) })
  const pedido = { tipo: 'productos', grilla: a.grilla, encabezado: a.encabezado, mapeo: a.mapeo }
  const r = await c.ok('POST', '/api/config/importar', pedido)
  assert.deepEqual([r.creados, r.errores.map((e: Fila) => e.fila)], [2, [4, 5]])
  const [arroz, pan] = await c.ok('GET', '/api/productos')
  assert.deepEqual([arroz.costo_reposicion, arroz.precio, arroz.stock, arroz.barras], [100050, 150000, 12000, ['7790070410122']])
  assert.deepEqual([pan.precio, pan.stock, pan.iva_bp], [70000, 3500, 1050])
  assert.equal((await c.ok('POST', '/api/config/importar', pedido)).actualizados, 2)
  assert.equal(await stock(c, arroz.id), 12000)
  const k = await c.ok('POST', '/api/config/importar/analizar', { tipo: 'clientes', nombre: 'c.csv', datos: b64('Cliente,DNI,Saldo\nMarta,20111222,"1.500,50"') })
  await c.ok('POST', '/api/config/importar', { tipo: 'clientes', grilla: k.grilla, encabezado: k.encabezado, mapeo: k.mapeo })
  assert.equal((await c.ok('GET', '/api/clientes'))[0].saldo, 150050)
})

test('compra: sube stock y costo, y sugiere el precio nuevo', async () => {
  const c = await alta('Compras')
  const prov = (await c.ok('POST', '/api/proveedores', { nombre: 'P' })).id
  const p = await c.ok('POST', '/api/productos', { nombre: 'Cosa', costo: 10000, precio: 14000 })
  const r = await c.ok('POST', '/api/compras', { proveedor_id: prov, fecha: diaLocal(), comprobante_tipo: 'Factura A', items: [{ producto_id: p.id, cantidad: 5000, costo: 12100 }] })
  assert.deepEqual([r.total, r.sugerencias[0].sugerido], [60500, 17000])
  assert.equal(await stock(c, p.id), 5000)
  assert.deepEqual(base.todos('SELECT neto, iva FROM compra WHERE id = ?', r.id).map((x) => [x.neto, x.iva]), [[50000, 10500]])
})

test('reportes: margen a reposición, plata salvada y Excel del contador', async () => {
  const { c, turno } = await conTurno('Reportes')
  const p = await c.ok('POST', '/api/productos', { nombre: 'Cosa', costo: 10000, precio: 9000 })
  await c.ok('PATCH', `/api/productos/${p.id}`, { precio: 15000 })
  assert.ok((await c.op('venta', venta(turno, [[p.id, 2000, 15000]]))).ok)
  await procesarCola(base)
  const t = await c.ok('GET', '/api/tablero')
  assert.deepEqual([t.hoy.total, t.hoy.margen, t.plata_salvada.recuperado, t.plata_salvada.corregidos], [30000, 10000, 12000, 1])
  const hoy = diaLocal()
  assert.equal((await c.ok('GET', `/api/reportes/ventas?desde=${hoy}&hasta=${hoy}`)).por_medio[0].clave, 'Efectivo')
  const x = await app.request(`/api/reportes/contador.xlsx?desde=${hoy}&hasta=${hoy}`, { headers: { cookie: c.cookie } })
  const g = leerXlsx(new Uint8Array(await x.arrayBuffer()))
  assert.ok(g.length >= 2)
})

test('catálogo compartido: solo si ambos aceptan, y nunca costos', async () => {
  const a = await alta('Comparte A'), b = await alta('Comparte B')
  const activar = async (c: Cliente) => {
    const { comercio: m } = await c.ok('GET', '/api/config')
    await c.ok('PUT', '/api/config/comercio', { ...Object.fromEntries(['nombre', 'razon_social', 'cuit', 'condicion_iva', 'domicilio', 'ingresos_brutos', 'telefono', 'ancho_ticket', 'ambiente_fiscal', 'proveedor_fiscal', 'tope_consumidor_final'].map((k) => [k, m[k]])), comparte_catalogo: true })
  }
  await a.ok('POST', '/api/productos', { nombre: 'Arroz Gallo 1kg', barras: ['7790070410122'], costo: 5, precio: 9 })
  assert.equal(await b.ok('GET', '/api/compartido/7790070410122'), null)
  await activar(a)
  assert.equal(await b.ok('GET', '/api/compartido/7790070410122'), null)
  await activar(b)
  assert.deepEqual(await b.ok('GET', '/api/compartido/7790070410122'), { nombre: 'Arroz Gallo 1kg', marca: null, categoria: null, unidad: 'unidad' })
})

test('no se puede pasar a producción con el proveedor simulado', async () => {
  const c = await alta('Produccion')
  const { comercio: m } = await c.ok('GET', '/api/config')
  const r = await c.pedir('PUT', '/api/config/comercio', { ...Object.fromEntries(['nombre', 'razon_social', 'cuit', 'condicion_iva', 'domicilio', 'ingresos_brutos', 'telefono', 'ancho_ticket', 'proveedor_fiscal', 'tope_consumidor_final'].map((k) => [k, m[k]])), comparte_catalogo: false, ambiente_fiscal: 'produccion' })
  assert.match(r.j.error, /simulado/)
})

test('los movimientos de stock no se pueden editar ni borrar', () => {
  assert.throws(() => base.db.exec('UPDATE stock_mov SET cantidad = 1'), /no se editan/)
  assert.throws(() => base.db.exec('DELETE FROM cuenta_mov'), /no se borran/)
})
