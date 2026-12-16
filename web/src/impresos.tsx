import qrcode from 'qrcode-generator'
import { cantidadTexto, pesos } from '../../compartido/dinero.ts'
import { CONDICIONES, MEDIOS, type CondicionIva, type Medio } from '../../compartido/venta.ts'
import type { Fila } from './api.ts'
import { fecha, fechaHora } from './ui.tsx'

export function Qr({ texto }: { texto: string }) {
  const q = qrcode(0, 'M')
  q.addData(texto)
  q.make()
  const n = q.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
  return <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="Código QR" shapeRendering="crispEdges"><path d={`M-2 -2h${n + 4}v${n + 4}h-${n + 4}z`} fill="#fff" /><path d={d} fill="#000" /></svg>
}

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const PARIDAD = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
const R = (d: number) => [...L[d]!].map((b) => (b === '1' ? '0' : '1')).join('')
const G = (d: number) => [...R(d)].reverse().join('')
/** Código de barras EAN-13 (los UPC de 12 dígitos se completan con un cero). */
export function Barras({ codigo }: { codigo: string }) {
  const c = codigo.padStart(13, '0')
  if (!/^\d{13}$/.test(c) || codigo.length < 12) return <span>{codigo}</span>
  const d = [...c].map(Number)
  const p = PARIDAD[d[0]!]!
  const bits = `101${d.slice(1, 7).map((x, i) => (p[i] === 'L' ? L[x] : G(x))).join('')}01010${d.slice(7).map(R).join('')}101`
  return <svg viewBox={`0 0 ${bits.length} 24`} preserveAspectRatio="none" role="img" aria-label={codigo}>{[...bits].map((b, i) => b === '1' && <rect key={i} x={i} width="1" height="24" fill="#000" />)}</svg>
}

const TIPO_ARCA: Record<string, number> = { facturaA: 1, facturaB: 6, facturaC: 11, nota_creditoA: 3, nota_creditoB: 8, nota_creditoC: 13 }
function urlArca(com: Fila, v: Fila): string {
  const c = v.comprobante, doc = (v.cliente?.documento ?? '') as string
  const datos = { ver: 1, fecha: new Date(Date.parse(v.fecha) - 3 * 3600_000).toISOString().slice(0, 10), cuit: Number(com.cuit), ptoVta: c.punto_venta, tipoCmp: TIPO_ARCA[c.clase + c.letra], nroCmp: c.numero, importe: v.total / 100, moneda: 'PES', ctz: 1, tipoDocRec: doc.length === 11 ? 80 : doc ? 96 : 99, nroDocRec: Number(doc || 0), tipoCodAut: 'E', codAut: Number(c.cae) }
  return `https://www.afip.gob.ar/fe/qr/?p=${btoa(JSON.stringify(datos))}`
}

export function Ticket({ v, com }: { v: Fila; com: Fila }) {
  const c = v.comprobante as Fila | null
  const numero = c?.numero ? `${String(c.punto_venta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}` : ''
  const prueba = com.ambiente_fiscal !== 'produccion'
  return <div className="ticket" style={{ width: com.ancho_ticket === 58 ? '48mm' : '72mm' }}>
    <h1>{com.nombre}</h1>
    <div className="centro">{com.razon_social}<br />CUIT {com.cuit} · {CONDICIONES[com.condicion_iva as CondicionIva]}<br />{com.domicilio}{com.ingresos_brutos && <><br />Ingresos brutos {com.ingresos_brutos}</>}</div>
    <hr />
    <div className="centro"><b>{c ? `${c.clase === 'factura' ? 'FACTURA' : 'NOTA DE CRÉDITO'} ${c.letra} ${numero}` : v.tipo === 'devolucion' ? 'DEVOLUCIÓN' : 'COMPROBANTE INTERNO'}</b>{!c && <><br />No válido como factura</>}</div>
    <div>{fechaHora(v.fecha)} · Venta {v.numero ?? 'pendiente de enviar'}{v.caja && <> · {v.caja}</>}</div>
    {v.cliente && <div>{v.cliente.nombre} {v.cliente.documento}<br />{CONDICIONES[v.cliente.condicion_iva as CondicionIva]}</div>}
    <hr />
    <table><tbody>{v.items.map((i: Fila, k: number) => <tr key={k}><td>{i.nombre}<br />{cantidadTexto(i.cantidad)} × {pesos(i.precio)}{i.desc_bp ? ` −${i.desc_bp / 100} %` : ''}</td><td className="d">{pesos(i.total)}</td></tr>)}</tbody></table>
    <hr />
    {v.descuento > 0 && <div>Incluye descuento de {pesos(v.descuento)}</div>}
    {v.ajuste !== 0 && <div>Incluye {v.ajuste > 0 ? 'recargo' : 'descuento'} por medio de pago de {pesos(Math.abs(v.ajuste))}</div>}
    <div className="grande">TOTAL {pesos(v.total)}</div>
    {v.pagos.map((p: Fila, k: number) => <div key={k}>{MEDIOS[p.medio as Medio]}: {pesos(p.monto)}{p.recibido > p.monto && <> · Recibido {pesos(p.recibido)} · Vuelto {pesos(p.recibido - p.monto)}</>}</div>)}
    {c && c.iva > 0 && <div>{c.letra === 'A' ? `Neto ${pesos(c.neto)} · IVA ${pesos(c.iva)}` : `IVA contenido (Ley 27.743): ${pesos(c.iva)}`}</div>}
    {c && <><hr /><div className="centro">
      {c.estado === 'autorizado' ? <>CAE {c.cae} · Vence {fecha(c.cae_vence)}</> : 'Comprobante en trámite'}
      {prueba ? <><br /><b>PRUEBA: SIN VALIDEZ FISCAL</b></> : c.estado === 'autorizado' && <><br /><Qr texto={urlArca(com, v)} /></>}
    </div></>}
    <div className="centro">¡Gracias por su compra!</div>
  </div>
}

export function textoTicket(v: Fila, com: Fila): string {
  const c = v.comprobante
  return [
    `*${com.nombre}*`, `${fechaHora(v.fecha)}${v.numero ? ` · Venta ${v.numero}` : ''}`, '',
    ...v.items.map((i: Fila) => `${cantidadTexto(i.cantidad)} × ${i.nombre}: ${pesos(i.total)}`), '', `*Total: ${pesos(v.total)}*`,
    ...(c?.estado === 'autorizado' && com.ambiente_fiscal === 'produccion' ? [`Factura ${c.letra} ${String(c.punto_venta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')} · CAE ${c.cae}`] : []),
  ].join('\n')
}
/** WhatsApp pide 549 + característica sin 0 ni 15. */
export function enlaceWhatsapp(telefono: string, texto: string): string {
  let d = telefono.replace(/\D/g, '').replace(/^0+/, '')
  if (d && !d.startsWith('54')) d = `549${d}`
  return `https://wa.me/${d}?text=${encodeURIComponent(texto)}`
}

export function Etiquetas({ etiquetas, orden }: { etiquetas: Fila[]; orden: 'gondola' | 'categoria' }) {
  const grupos = new Map<string, Fila[]>()
  for (const e of ordenar(etiquetas, orden)) { const g = e[orden] ?? ''; grupos.set(g, [...(grupos.get(g) ?? []), e]) }
  return <div className="etiquetas">{[...grupos].map(([g, es]) => [
    <h2 key={`g${g}`}>{g || (orden === 'gondola' ? 'Sin góndola' : 'Sin categoría')}</h2>,
    ...es.map((e) => <div className="etiqueta" key={e.id}>
      <div className="n">{e.nombre}</div>
      <div className="p">{pesos(e.precio)}{e.unidad !== 'unidad' && <small> /{e.unidad}</small>}</div>
      <div className="b">{e.barras ? <Barras codigo={e.barras} /> : <span />}<span>{e.codigo}<br />{fecha(new Date().toISOString())}</span></div>
    </div>),
  ])}</div>
}
export const ordenar = (es: Fila[], orden: 'gondola' | 'categoria') =>
  [...es].sort((a, b) => (a[orden] ?? '￿').localeCompare(b[orden] ?? '￿', 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es'))
