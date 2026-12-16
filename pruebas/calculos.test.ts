import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aCentavos, cuitValido, leerNumero, pesos, prorratear } from '../compartido/dinero.ts'
import { calcularPrecio, costoDeLista, elegirRegla, redondear, type Regla } from '../compartido/precios.ts'
import { calcularVenta, letraComprobante } from '../compartido/venta.ts'
import { bultoSugerido, Emparejador, huella, saltoSospechoso, similitud } from '../servidor/emparejar.ts'
import { barrasValidas, deGrilla, deTexto, detectarMapeo } from '../servidor/extraer.ts'
import { desglosar } from '../servidor/fiscal.ts'
import { escribirXlsx, leerCsv, leerXlsx } from '../servidor/planilla.ts'

test('lee números como los escriben los proveedores', () => {
  const casos: [string, number | null][] = [['$ 1.234,56', 1234.56], ['1,234.56', 1234.56], ['1.234', 1234], ['1.234.567', 1234567], ['12,5', 12.5], ['12.50', 12.5], ['0.125', 0.125], ['850', 850], ['$850.-', null], ['abc', null], ['', null], ['-50', -50], ['1.500,', 1500]]
  for (const [t, n] of casos) assert.equal(leerNumero(t), n, t)
  assert.equal(aCentavos('1.005,675'), 100568)
  assert.equal(pesos(123456789), '$ 1.234.567,89')
  assert.equal(pesos(-5000), '-$ 50')
})

test('prorratear nunca pierde centavos', () => {
  assert.deepEqual(prorratear(100, [1, 1, 1]), [34, 33, 33])
  for (const total of [1, 99, 12345]) assert.equal(prorratear(total, [3, 7, 11, 2]).reduce((a, b) => a + b), total)
  assert.deepEqual(prorratear(0, [0, 0]), [0, 0])
})

test('valida CUIT y códigos de barras', () => {
  assert.ok(cuitValido('30-50001091-2'))
  assert.ok(!cuitValido('30-50001091-3'))
  assert.equal(barrasValidas('7790070410122') !== null, true)
  assert.equal(barrasValidas('7790070410123'), null)
})

const regla = (r: Partial<Regla>): Regla => ({ ambito: 'general', valor: '', margen_bp: 4000, redondeo: 'ninguno', tope_bp: null, ...r })

test('calcula el precio con margen, redondeo y tope', () => {
  assert.equal(calcularPrecio(100000, 0, regla({})).precio, 140000)
  assert.equal(calcularPrecio(100100, 0, regla({ redondeo: '10' })).precio, 141000)
  assert.equal(calcularPrecio(100100, 0, regla({ redondeo: '50' })).precio, 145000)
  assert.equal(calcularPrecio(100100, 0, regla({ redondeo: '9' })).precio, 140900)
  const t = calcularPrecio(100000, 100000, regla({ tope_bp: 2000, redondeo: '10' }))
  assert.deepEqual(t, { precio: 120000, objetivo: 140000, topeado: true, bajo_costo: false })
  // El tope puede dejar el producto a pérdida: hay que avisarlo.
  assert.equal(calcularPrecio(100000, 50000, regla({ tope_bp: 2000 })).bajo_costo, true)
  // Un tope con redondeo nunca baja el precio actual.
  assert.equal(calcularPrecio(10000, 9900, regla({ tope_bp: 100, redondeo: '100' })).precio, 9900)
  assert.equal(redondear(90000, '9'), 90900)
})

test('gana la regla más específica y el margen propio del producto', () => {
  const rs = [regla({}), regla({ ambito: 'categoria', valor: 'Bebidas', margen_bp: 3000 }), regla({ ambito: 'marca', valor: 'coca-cola', margen_bp: 2500 })]
  assert.equal(elegirRegla({ categoria: 'bebidas', marca: 'Coca-Cola', proveedor_id: null, margen_bp: null }, rs).margen_bp, 2500)
  assert.equal(elegirRegla({ categoria: 'bebidas', marca: null, proveedor_id: null, margen_bp: null }, rs).margen_bp, 3000)
  assert.equal(elegirRegla({ categoria: 'bebidas', marca: null, proveedor_id: null, margen_bp: 1000 }, rs).margen_bp, 1000)
})

test('convierte el costo de lista: bonificación, IVA y bulto', () => {
  assert.equal(costoDeLista(120000, { sin_iva: true, iva_bp: 2100, bonificacion_bp: 1000, unidades_bulto: 12 }), 10890)
})

test('calcula la venta con descuentos y varios medios', () => {
  const v = calcularVenta([{ precio: 10000, cantidad: 2000, desc_bp: 1000 }, { precio: 50000, cantidad: 350, desc_bp: 0 }], 500, [{ medio: 'efectivo', base: 10000, ajuste_bp: -1000 }, { medio: 'credito', base: 23725, ajuste_bp: 1000 }])
  assert.deepEqual(v, { subtotal: 35500, descuento: 1775, base: 33725, ajuste: 1373, total: 35098, falta: 0 })
})

test('elige la letra y desglosa el IVA sin perder centavos', () => {
  assert.equal(letraComprobante('responsable_inscripto', 'consumidor_final'), 'B')
  assert.equal(letraComprobante('responsable_inscripto', 'monotributo'), 'A')
  assert.equal(letraComprobante('monotributo', 'responsable_inscripto'), 'C')
  const a = desglosar([{ total: 12100, iva_bp: 2100, internos_bp: 0 }, { total: 9999, iva_bp: 1050, internos_bp: 0 }, { total: 501, iva_bp: 0, internos_bp: 0 }], true)
  assert.deepEqual(a[0], { iva_bp: 2100, neto: 10000, iva: 2100, internos: 0 })
  assert.equal(a.reduce((s, x) => s + x.neto + x.iva + x.internos, 0), 22600)
})

test('escribe y lee xlsx, y no interpreta fórmulas en el texto', () => {
  const g = [['Código', 'Descripción', 'Precio'], ['A1', 'Café & "té" <x>', 1234.5], ['=1+1', null, 0]]
  assert.deepEqual(leerXlsx(escribirXlsx([{ nombre: 'Hoja', filas: g }])), g)
  assert.throws(() => leerXlsx(new Uint8Array([0xd0, 0xcf, 1, 2])), /xls/)
  assert.throws(() => leerXlsx(new Uint8Array([0x50, 0x4b, 1, 2])), /dañado/)
})

test('lee CSV con punto y coma, comillas y saltos adentro', () => {
  assert.deepEqual(leerCsv('cod;desc;precio\r\n1;"Aceite; 900ml";"1.200,50"\r\n2;"dos ""x""\nlineas";3'), [['cod', 'desc', 'precio'], ['1', 'Aceite; 900ml', '1.200,50'], ['2', 'dos "x"\nlineas', '3']])
})

test('detecta las columnas aunque haya carátula y precio sugerido', () => {
  const g = leerCsv('DISTRIBUIDORA NORTE;;;;\nLista vigente 12/2026;;;;\nCód. Art.;EAN;Descripción;Precio sugerido público;Precio unitario\nALMACEN;;;;\n100;7790070410122;Arroz Gallo 1kg;3.000;2.100,50\n101;;Fideos Matarazzo 500g;1500;1.050')
  const m = detectarMapeo(g)!
  assert.deepEqual(m, { encabezado: 2, nombre: 2, costo: 4, codigo: 0, barras: 1 })
  const r = deGrilla(g, m)
  assert.equal(r.omitidas, 1)
  assert.deepEqual(r.articulos[0], { codigo: '100', barras: '7790070410122', nombre: 'Arroz Gallo 1kg', costo: 210050 })
})

test('deduce columnas sin títulos', () => {
  const g = leerCsv('A100;Yerba Playadito 1kg;3500,00\nA101;Azúcar Ledesma 1kg;1200,00\nA102;Harina Cañuelas 000;980,50')
  assert.deepEqual(detectarMapeo(g), { encabezado: -1, nombre: 1, costo: 2, codigo: 0, barras: null })
})

test('lee un mensaje de WhatsApp', () => {
  const r = deTexto('[12/12/26, 10:31:02] Distri Norte: Buen día! lista nueva\n*Yerba Playadito 1kg* $3.500\n• Coca Cola 2.25 L ..... $ 2.890,50\n1045 - Azúcar Ledesma x 1kg: 1200\nLeche La Serenísima 1L $1.450 c/u\n7790070410122 Arroz Gallo 1kg 2100\nPedidos hasta el jueves')
  assert.deepEqual(r.articulos.map((a) => [a.codigo, a.nombre, a.costo]), [
    [null, 'Yerba Playadito 1kg', 350000], [null, 'Coca Cola 2.25 L', 289050], ['1045', 'Azúcar Ledesma x 1kg', 120000], [null, 'Leche La Serenísima 1L', 145000], ['7790070410122', 'Arroz Gallo 1kg', 210000],
  ])
  assert.equal(r.omitidas, 2)
})

test('compara nombres con abreviaturas y medidas', () => {
  const s = (a: string, b: string) => similitud(huella(a), huella(b))
  assert.deepEqual(huella('Yerba Playadito x 1 Kg.').medidas, ['1000g'])
  assert.equal(s('YERBA PLAYADITO X 1 KG', 'Yerba Playadito 1000g'), 1)
  assert.ok(s('Yerba Playadito 500g', 'Yerba Playadito 1kg') <= 0.6)
  assert.ok(s('Coca Cola 2,25 L', 'Coca Cola 1,5 L') <= 0.6)
  assert.ok(s('Gall. Oreo 118g', 'Galletitas Oreo 118 g') > 0.9)
  assert.ok(s('Arroz Gallo 1kg', 'Harina Cañuelas 1kg') < 0.5)
})

test('empareja por código, deja dudosos los ambiguos y avisa saltos de bulto', () => {
  const e = new Emparejador([
    { id: 'a', nombre: 'Yerba Playadito 1kg', barras: ['7790070410122'], costo_reposicion: 1 }, { id: 'b', nombre: 'Yerba Playadito Suave 1kg', barras: [], costo_reposicion: 1 },
    { id: 'c', nombre: 'Fernet Branca 750ml', barras: [], costo_reposicion: 1 },
  ], new Map([['c:x9', { producto_id: 'c', unidades_bulto: 6 }]]))
  const b = (nombre: string, codigo: string | null = null, barras: string | null = null) => e.buscar({ nombre, codigo, barras, costo: 1 })
  assert.equal(b('cualquier cosa', null, '7790070410122').producto_id, 'a')
  assert.deepEqual([b('otro nombre', 'X9').producto_id, b('otro nombre', 'X9').unidades_bulto], ['c', 6])
  assert.equal(b('FERNET BRANCA 750 ML').estado, 'auto')
  assert.equal(b('Yerba Playadito 500g').estado, 'dudoso')
  assert.equal(b('Lavandina Ayudín 1L').estado, 'nuevo')
  assert.match(saltoSospechoso(1200, 100)!, /bulto de 12/)
  assert.equal(saltoSospechoso(130, 100), null)
})

test('el bulto sugerido sale del nombre y no confunde gramos con unidades', () => {
  assert.equal(bultoSugerido('ALFAJOR TRIPLE X 24', 2160000, 78000), 24)
  assert.equal(bultoSugerido('COCA COLA 2.25 LT X 6', 1920000, 285000), 6)
  assert.equal(bultoSugerido('FIDEOS X 500 GR', 2160000, 78000), 1)
  assert.equal(bultoSugerido('ALFAJOR TRIPLE X 24', 90000, 78000), 1)
})
