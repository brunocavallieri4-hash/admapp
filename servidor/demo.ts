/**
 * Crea un comercio ficticio con productos, ventas de dos semanas y una lista de proveedor para probar.
 * Ingreso de prueba: demo@remarca.test / demo-remarca (cajera: caja@remarca.test / caja-remarca).
 * Correr con el servidor apagado. Los precios y códigos de barras son inventados.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PERMISOS_POR_ROL } from '../compartido/venta.ts'
import { crearApp } from './app.ts'
import { Base, prepararCifrado, type Fila } from './base.ts'
import { procesarCola } from './fiscal.ts'
import { escribirXlsx } from './planilla.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const carpeta = resolve(process.env.CARPETA_DATOS ?? 'datos')
mkdirSync(carpeta, { recursive: true })
prepararCifrado(carpeta)
const base = new Base(join(carpeta, 'comercios.db'))
if (base.uno('SELECT id FROM usuario WHERE email = ?', 'demo@remarca.test')) { console.log('El comercio de demostración ya existe.'); process.exit(0) }

const app = crearApp(base)
let cookie = ''
async function pedir(metodo: string, ruta: string, cuerpo?: unknown): Promise<any> {
  const r = await app.request(`/api${ruta}`, { method: metodo, headers: { 'x-app': '1', cookie, 'content-type': 'application/json' }, ...(cuerpo !== undefined && { body: JSON.stringify(cuerpo) }) })
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie
  const j = await r.json()
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${JSON.stringify(j)}`)
  return j
}
const op = async (tipo: string, datos: Fila) => {
  const r = (await pedir('POST', '/sync', { ops: [{ id: datos.id, tipo, datos }] })).resultados[0]
  if (!r.ok) throw new Error(`${tipo}: ${r.error}`)
}
/** Código EAN-13 inventado, con dígito verificador correcto. */
const ean = (n: number) => {
  const c = `779999${String(n).padStart(6, '0')}`
  return c + ((10 - ([...c].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10)
}
/** Azar repetible, para que la demo salga siempre igual. */
let semilla = 7
const azar = (n: number) => (semilla = (semilla * 48271) % 2147483647) % n

await pedir('POST', '/registro', { nombre: 'Almacén Don Tito', razon_social: 'Almacén Don Tito SRL', cuit: '30-50001091-2', condicion_iva: 'responsable_inscripto', domicilio: 'Av. Siempreviva 742, Rosario', usuario: 'Dueño de prueba', email: 'demo@remarca.test', clave: 'demo-remarca' })
await pedir('POST', '/usuarios', { nombre: 'Cajera de prueba', email: 'caja@remarca.test', clave: 'caja-remarca', rol: 'cajero', permisos: PERMISOS_POR_ROL.cajero })
const norte = (await pedir('POST', '/proveedores', { nombre: 'Distribuidora Norte' })).id
const frescos = (await pedir('POST', '/proveedores', { nombre: 'Frescos del Litoral' })).id
await pedir('PUT', '/precios/reglas', [
  { ambito: 'general', valor: '', margen_bp: 4000, redondeo: '10', tope_bp: null },
  { ambito: 'categoria', valor: 'Bebidas', margen_bp: 3500, redondeo: '50', tope_bp: null },
  { ambito: 'categoria', valor: 'Fiambrería', margen_bp: 5500, redondeo: '100', tope_bp: 3000 },
])

// nombre, marca, categoría, góndola, costo, precio, IVA, unidad, nombre en la lista del proveedor, costo nuevo, unidades por bulto
type P = [string, string, string, string, number, number, number, string?, string?, number?, number?]
const catalogo: P[] = [
  ['Yerba mate Playadito 1 kg', 'Playadito', 'Almacén', 'A1', 3100, 4340, 1050, 'unidad', 'PLAYADITO X 1KG YERBA MATE', 4480],
  ['Yerba mate Taragüí 500 g', 'Taragüí', 'Almacén', 'A1', 1650, 2310, 1050, 'unidad', 'YERBA TARAGUI 500GR', 1890],
  ['Azúcar Ledesma 1 kg', 'Ledesma', 'Almacén', 'A1', 980, 1380, 2100, 'unidad', 'AZUCAR LEDESMA 1 KG', 1090],
  ['Aceite de girasol Natura 900 ml', 'Natura', 'Almacén', 'A2', 1900, 2660, 2100, 'unidad', 'NATURA ACEITE GIRASOL 900CC', 2720],
  ['Fideos tirabuzón Matarazzo 500 g', 'Matarazzo', 'Almacén', 'A2', 980, 1380, 2100, 'unidad', 'FIDEOS MATARAZZO TIRABUZON 500G', 1120],
  ['Fideos tallarín Matarazzo 500 g', 'Matarazzo', 'Almacén', 'A2', 980, 1380, 2100, 'unidad', 'FIDEOS MATARAZZO TALLARIN 500G', 1120],
  ['Arroz Gallo Oro 1 kg', 'Gallo', 'Almacén', 'A2', 1700, 2380, 2100, 'unidad', 'ARROZ GALLO ORO 1K', 1950],
  ['Harina 000 Pureza 1 kg', 'Pureza', 'Almacén', 'A3', 720, 1010, 1050, 'unidad', 'HARINA PUREZA 000 X 1KG', 810],
  ['Puré de tomate Arcor 520 g', 'Arcor', 'Almacén', 'A3', 690, 970, 2100, 'unidad', 'PURE TOMATE ARCOR 520G', 1015],
  ['Galletitas Oreo 118 g', 'Oreo', 'Galletitas', 'B1', 1150, 1610, 2100, 'unidad', 'OREO 118 GR GALLETITAS', 1290],
  ['Galletitas Criollitas 100 g', 'Criollitas', 'Galletitas', 'B1', 640, 900, 2100, 'unidad', 'CRIOLLITAS GALL. 100G', 705],
  ['Alfajor triple Jorgito', 'Jorgito', 'Kiosco', 'B2', 780, 1090, 2100, 'unidad', 'ALFAJOR JORGITO TRIPLE X 24', 21600, 24],
  ['Coca-Cola 2,25 L', 'Coca-Cola', 'Bebidas', 'C1', 2850, 3850, 2100, 'unidad', 'COCA COLA 2.25 LT X 6', 19200, 6],
  ['Coca-Cola Zero 2,25 L', 'Coca-Cola', 'Bebidas', 'C1', 2850, 3850, 2100, 'unidad', 'COCA COLA ZERO 2.25 LT X 6', 19200, 6],
  ['Agua Villavicencio 1,5 L', 'Villavicencio', 'Bebidas', 'C1', 1050, 1450, 2100, 'unidad', 'AGUA VILLAVICENCIO 1500CC', 1180],
  ['Cerveza Quilmes lata 473 ml', 'Quilmes', 'Bebidas', 'C2', 1150, 1600, 2100, 'unidad', 'QUILMES LATA 473', 1320],
  ['Lavandina Ayudín 1 L', 'Ayudín', 'Limpieza', 'D1', 1050, 1470, 2100, 'unidad', 'LAVANDINA AYUDIN 1L', 1230],
  ['Detergente Magistral 500 ml', 'Magistral', 'Limpieza', 'D1', 1900, 2660, 2100, 'unidad', 'DETERG MAGISTRAL 500ML', 2240],
  ['Papel higiénico Higienol x4', 'Higienol', 'Limpieza', 'D2', 2300, 3220, 2100, 'unidad', 'HIGIENOL PAPEL HIG X4', 2590],
  ['Leche entera La Serenísima 1 L', 'La Serenísima', 'Lácteos', 'E1', 1250, 1750, 2100],
  ['Queso cremoso', 'Litoral', 'Fiambrería', 'E2', 6200, 9600, 2100, 'kg'],
  ['Jamón cocido', 'Litoral', 'Fiambrería', 'E2', 9800, 15200, 2100, 'kg'],
  ['Pan francés', '', 'Panadería', 'E3', 1500, 2400, 1050, 'kg'],
]
const ps: Fila[] = []
for (const [i, [nombre, marca, categoria, gondola, costo, precio, iva_bp, unidad = 'unidad', enLista]] of catalogo.entries())
  ps.push(await pedir('POST', '/productos', { nombre, marca: marca || null, categoria, gondola, unidad, iva_bp, barras: unidad === 'unidad' ? [ean(i + 1)] : [], proveedor_id: enLista ? norte : frescos, costo: costo * 100, precio: precio * 100, stock_minimo: 6000, stock_inicial: (i % 7 === 3 ? 60 : 150) * 1000, rapido: unidad === 'kg' }))

const vecina = (await pedir('POST', '/clientes', { nombre: 'Vecina de la esquina', telefono: '', cuenta_corriente: true, limite: 5000000 })).id
const caja = (await pedir('GET', '/pos/datos')).cajas[0].id
const DIA = 86400_000, hoy = Date.now()
for (let d = 14; d >= 0; d--) {
  const turno = randomUUID()
  const abre = new Date(hoy - d * DIA - 5 * 3600_000)
  await op('turno', { id: turno, caja_id: caja, fecha: abre.toISOString(), monto_inicial: 2000000 })
  for (let v = 0, n = 9 + azar(8); v < n; v++) {
    const items = new Map<Fila, number>()
    for (let k = 0, m = 1 + azar(5); k < m; k++) { const p = ps[azar(ps.length)]!; items.set(p, p.unidad === 'kg' ? 150 + azar(12) * 50 : (1 + azar(3)) * 1000) }
    const total = [...items].reduce((s, [p, c]) => s + Math.round((p.precio * c) / 1000), 0)
    const medio = ['efectivo', 'efectivo', 'debito', 'transferencia', 'credito', 'cuenta_corriente'][azar(6)]!
    const fiado = medio === 'cuenta_corriente' && d > 10 && total < 1500000
    await op('venta', { id: randomUUID(), turno_id: turno, fecha: new Date(abre.getTime() + v * 18 * 60_000).toISOString(), offline: false, comprobante: azar(4) ? 'factura' : 'ticket', cliente_id: fiado ? vecina : null, desc_bp: 0, items: [...items].map(([p, cantidad]) => ({ producto_id: p.id, cantidad, precio: p.precio, desc_bp: 0 })), pagos: [{ medio: medio === 'cuenta_corriente' && !fiado ? 'efectivo' : medio, base: total, ajuste_bp: 0 }] })
  }
  const t = await pedir('GET', `/turnos/${turno}`)
  await pedir('POST', `/turnos/${turno}/cerrar`, { contado: { ...t.esperado, efectivo: t.esperado.efectivo - (d === 6 ? 150000 : 0) }, nota: d === 6 ? 'Faltó cambio' : '' })
}
await pedir('POST', '/precios/etiquetas/impresas', (await pedir('GET', '/precios/etiquetas')).map((e: Fila) => ({ id: e.id, precio: e.precio })))
while (base.uno("SELECT id FROM comprobante WHERE estado = 'pendiente'")) await procesarCola(base)

mkdirSync('ejemplos', { recursive: true })
writeFileSync('ejemplos/lista-distribuidora-norte.xlsx', escribirXlsx([{ nombre: 'Lista', filas: [
  ['DISTRIBUIDORA NORTE (datos de ejemplo)'], ['Código', 'Código de barras', 'Descripción', 'Precio con IVA'],
  ...catalogo.flatMap((p, i) => (p[8] ? [[1001 + i, i % 3 === 0 && !p[10] ? ean(i + 1) : null, p[8], p[9]!]] : [])),
  [1101, null, 'DULCE DE LECHE LA COSTA 400G', 2150], [1102, null, 'MAYONESA HELLMANNS 475G', 2480],
] }]))
writeFileSync('ejemplos/lista-whatsapp.txt', 'Hola! Lista de la semana\nQueso cremoso x kg $7.100\nJamon cocido x kg $10.900\nLeche La Serenisima entera 1L $1.390\nPan frances kg $1.800\nGracias!\n')
base.cerrar()
console.log('Listo. El usuario y la contraseña de prueba están al principio de servidor/demo.ts.')
