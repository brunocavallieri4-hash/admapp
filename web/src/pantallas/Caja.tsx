import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { aMilis, cantidadTexto, pesos, prorratear } from '../../../compartido/dinero.ts'
import { calcularVenta, MEDIOS, montoPago, netoItem, type Medio, type Permiso } from '../../../compartido/venta.ts'
import { api, type Fila } from '../api.ts'
import { borrarDato, datosGuardados, descartar, encolar, guardarDato, leerDato, operarAhora, sincronizar, traerDatos, usarCola, usarConexion, type ClienteCaja, type DatosCaja, type ProductoCaja } from '../local.ts'
import { enlaceWhatsapp, Qr, Ticket, textoTicket } from '../impresos.tsx'
import { aviso, Campo, CampoNumero, coincide, Dialogo, Numero, Texto, usarAccion, usarImpresion, Vacio } from '../ui.tsx'

interface Linea { p: ProductoCaja; cantidad: number; desc_bp: number }
interface Pago { medio: Medio; base: number; ajuste_bp: number; recibido?: number; pago_electronico_id?: string }
interface Turno { id: string; caja_id: string }
const nuevo = () => crypto.randomUUID()
const ahora = () => new Date().toISOString()

export function Caja({ yo }: { yo: Fila }) {
  const puede = (p: Permiso) => (yo.permisos as Permiso[]).includes(p)
  const [datos, ponerDatos] = useState<DatosCaja | null>(null)
  const [turno, ponerTurno] = useState<Turno | null | undefined>(undefined)
  const [lineas, ponerLineas] = useState<Linea[]>([])
  const [elegida, elegir] = useState(0)
  const [cliente, ponerCliente] = useState<ClienteCaja | null>(null)
  const [desc, ponerDesc] = useState(0)
  const [t, ponerT] = useState('')
  const [marca, ponerMarca] = useState(0)
  const [dialogo, abrir] = useState<'cobrar' | 'cliente' | 'descuento' | 'movimiento' | 'cuenta' | 'cierre' | 'cola' | null>(null)
  const [hecha, ponerHecha] = useState<Fila | null>(null)
  const [error, ponerError] = useState('')
  const entrada = useRef<HTMLInputElement>(null)
  const cola = usarCola(), enLinea = usarConexion()
  const actual = useRef(datos)
  actual.current = datos

  const refrescar = useCallback(async () => { try { const d = await traerDatos(actual.current); if (d && d !== actual.current) ponerDatos(d) } catch { /* sigue con lo guardado */ } }, [])
  useEffect(() => {
    void (async () => {
      const g = await datosGuardados()
      if (g) { actual.current = g; ponerDatos(g) }
      const local = await leerDato<Turno>(`turno:${yo.id}`)
      if (local) ponerTurno(local)
      await refrescar()
      if (!actual.current) ponerError('La primera vez hace falta internet para bajar el catálogo.')
      if (local) {
        // Pudo cerrarse desde otro equipo, o quedar a medias al cerrar la ventana.
        const s = await api<Fila>('GET', `/turnos/${local.id}`).catch(() => null)
        if (!s?.cerrado) return
        await borrarDato(`turno:${yo.id}`)
      }
      try { const s = await api<Turno | null>('GET', '/turnos/abierto'); ponerTurno(s); if (s) await guardarDato(`turno:${yo.id}`, s) } catch { ponerTurno(null) }
    })()
    const i = setInterval(() => void refrescar(), 30_000)
    return () => clearInterval(i)
  }, [refrescar, yo.id])

  const enfocar = () => setTimeout(() => entrada.current?.focus(), 0)
  useEffect(() => { if (!dialogo && !hecha && turno) enfocar() }, [dialogo, hecha, turno])

  const porCodigo = useMemo(() => {
    const m = new Map<string, ProductoCaja>()
    for (const p of datos?.productos ?? []) { m.set(p.codigo, p); for (const b of p.barras) m.set(b, p) }
    return m
  }, [datos])
  // "3*" adelante suma tres unidades de una.
  const multiplo = t.match(/^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.*)$/)
  const buscado = (multiplo ? multiplo[2]! : t).trim()
  const resultados = useMemo(() => (buscado.length < 2 ? [] : (datos?.productos ?? []).filter((p) => coincide(buscado, p.nombre, p.codigo)).slice(0, 12)), [buscado, datos])

  const agregar = (p: ProductoCaja, cantidad = multiplo ? aMilis(multiplo[1]) ?? 1000 : 1000) => {
    const i = lineas.findIndex((l) => l.p.id === p.id)
    const pesable = p.unidad !== 'unidad' && !multiplo
    if (i >= 0) ponerLineas(lineas.map((l, k) => (k === i ? { ...l, p, cantidad: pesable ? l.cantidad : l.cantidad + cantidad } : l)))
    else ponerLineas([...lineas, { p, cantidad, desc_bp: 0 }])
    const donde = i >= 0 ? i : lineas.length
    elegir(donde); ponerT(''); ponerMarca(0)
    if (pesable) setTimeout(() => document.getElementById(`cant-${donde}`)?.focus(), 0); else enfocar()
  }
  const quitar = (i: number) => { ponerLineas(lineas.filter((_, k) => k !== i)); elegir(Math.max(0, Math.min(i, lineas.length - 2))); enfocar() }
  const cambiar = (i: number, c: Partial<Linea>) => ponerLineas((ls) => ls.map((l, k) => (k === i ? { ...l, ...c } : l)))

  const calculo = calcularVenta(lineas.map((l) => ({ precio: l.p.precio, cantidad: l.cantidad, desc_bp: l.desc_bp })), desc, [])
  const puedeCobrar = lineas.length > 0 && lineas.every((l) => l.cantidad > 0)
  const perdida = lineas.filter((l) => l.p.bajo_costo)

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (!turno || dialogo || hecha) return
      if (e.key === 'F2') { e.preventDefault(); if (puedeCobrar) abrir('cobrar') }
      if (e.key === 'F4') { e.preventDefault(); abrir('cliente') }
      if (e.key === 'F8' && puede('descuentos')) { e.preventDefault(); abrir('descuento') }
      if (e.key === 'Escape') { ponerT(''); entrada.current?.focus() }
    }
    addEventListener('keydown', tecla)
    return () => removeEventListener('keydown', tecla)
  })

  function teclaEntrada(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const d = e.key === 'ArrowDown' ? 1 : -1
      if (resultados.length) ponerMarca((marca + d + resultados.length) % resultados.length)
      else elegir(Math.max(0, Math.min(lineas.length - 1, elegida + d)))
    } else if (e.key === 'Delete' && !t && lineas[elegida]) { e.preventDefault(); quitar(elegida) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (!buscado) return
      const p = porCodigo.get(buscado) ?? (/^\d{8,}$/.test(buscado) ? undefined : resultados[marca])
      if (p) agregar(p)
      else { aviso(`No hay ningún producto con "${buscado}".`, 'error'); entrada.current?.select() }
    }
  }

  function limpiar() { ponerLineas([]); ponerCliente(null); ponerDesc(0); ponerT(''); elegir(0) }

  async function confirmar(pagos: Pago[], comprobante: 'factura' | 'ticket') {
    const id = nuevo()
    const items = lineas.map((l) => ({ producto_id: l.p.id, cantidad: l.cantidad, precio: l.p.precio, desc_bp: l.desc_bp }))
    const total = calcularVenta(items, desc, pagos)
    const op = { id, turno_id: turno!.id, fecha: ahora(), cliente_id: cliente?.id ?? null, offline: !enLinea, comprobante, desc_bp: desc, items, pagos }
    const detalle = `Venta de ${pesos(total.total)}`
    const fiado = pagos.filter((p) => p.medio === 'cuenta_corriente').reduce((s, p) => s + montoPago(p), 0)
    if (fiado && enLinea) {
      // El fiado es lo único que espera al servidor, para controlar el límite con el saldo real.
      const r = await operarAhora('venta', op, detalle)
      if (r && !r.ok) throw new Error(r.error)
      if (!r) await encolar('venta', { ...op, offline: true }, detalle)
    } else { await encolar('venta', op, detalle); void sincronizar() }

    const totales = prorratear(total.total, items.map(netoItem))
    ponerHecha({
      id, fecha: op.fecha, tipo: 'venta', total: total.total, descuento: total.descuento, ajuste: total.ajuste, cliente, comprobante: null, pide_factura: comprobante === 'factura',
      items: lineas.map((l, i) => ({ nombre: l.p.nombre, cantidad: l.cantidad, precio: l.p.precio, desc_bp: l.desc_bp, total: totales[i] })), pagos: pagos.map((p) => ({ ...p, monto: montoPago(p) })),
    })
    if (datos) {
      const vendido = new Map(lineas.map((l) => [l.p.id, l.cantidad]))
      const d = { ...datos, productos: datos.productos.map((p) => (vendido.has(p.id) ? { ...p, stock: p.stock - vendido.get(p.id)! } : p)), clientes: datos.clientes.map((c) => (c.id === cliente?.id ? { ...c, saldo: c.saldo + fiado } : c)) }
      ponerDatos(d); void guardarDato(`caja:${yo.id}`, d)
    }
    abrir(null); limpiar()
  }

  if (!datos || turno === undefined) return <main><h1>Caja</h1>{error ? <Vacio titulo="Todavía no se puede vender">{error}</Vacio> : <p className="cargando">Preparando la caja…</p>}</main>
  if (!turno) return <AbrirTurno yo={yo} datos={datos} listo={async (x) => { await guardarDato(`turno:${yo.id}`, x); ponerTurno(x) }} />

  const conError = cola.filter((o) => o.error).length
  const rapidos = datos.productos.filter((p) => p.rapido)
  return <main className="caja">
    <div className="izq">
      <div className="buscar">
        <input ref={entrada} type="search" aria-label="Escanear o buscar producto" placeholder="Escaneá o escribí el producto (3* para sumar tres)" value={t} autoComplete="off" onChange={(e) => { ponerT(e.target.value); ponerMarca(0) }} onKeyDown={teclaEntrada} />
        {resultados.length > 0 && <ul>{resultados.map((p, i) => <li key={p.id}><button type="button" className={i === marca ? 'activo' : ''} onClick={() => agregar(p)}>
          <span>{p.nombre}<small> {p.codigo} · stock {cantidadTexto(p.stock)}</small></span><b>{pesos(p.precio)}{p.unidad !== 'unidad' && `/${p.unidad}`}</b></button></li>)}</ul>}
      </div>
      <div className="rapidos">{rapidos.map((p) => <button type="button" key={p.id} onClick={() => agregar(p, 1000)}>{p.nombre}</button>)}</div>
      <div className="carrito">{lineas.length === 0 ? <Vacio titulo="Escaneá el primer producto">Con <kbd>F2</kbd> cobrás, <kbd>F4</kbd> elegís cliente y <kbd>Supr</kbd> quita la línea marcada.</Vacio> :
        <table><thead><tr><th>Producto</th><th>Cantidad</th><th className="d">Precio</th><th className="d">Importe</th><th><span className="sr">Quitar</span></th></tr></thead><tbody>
          {lineas.map((l, i) => <tr key={l.p.id} className={`${i === elegida ? 'elegida' : ''} ${l.p.bajo_costo ? 'perdida' : ''}`} onClick={() => elegir(i)}>
            <td>{l.p.nombre}{l.p.bajo_costo && <small className="rojo">Precio por debajo del costo de reposición</small>}{l.desc_bp > 0 && <small>Descuento {l.desc_bp / 100} %</small>}</td>
            <td className="cant"><div>
              {l.p.unidad === 'unidad' && <button type="button" aria-label={`Quitar uno de ${l.p.nombre}`} onClick={() => (l.cantidad > 1000 ? cambiar(i, { cantidad: l.cantidad - 1000 }) : quitar(i))}>−</button>}
              <Numero id={`cant-${i}`} aria-label={`Cantidad de ${l.p.nombre}`} clase="cantidad" valor={l.cantidad} cambiar={(n) => cambiar(i, { cantidad: Math.max(0, n ?? 0) })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enfocar() } }} />
              {l.p.unidad === 'unidad' ? <button type="button" aria-label={`Sumar uno de ${l.p.nombre}`} onClick={() => cambiar(i, { cantidad: l.cantidad + 1000 })}>+</button> : <span>{l.p.unidad}</span>}
            </div></td>
            <td className="d">{pesos(l.p.precio)}</td><td className="d"><b>{pesos(netoItem({ precio: l.p.precio, cantidad: l.cantidad, desc_bp: l.desc_bp }))}</b></td>
            <td><button type="button" className="cerrar" aria-label={`Quitar ${l.p.nombre}`} onClick={() => quitar(i)}>×</button></td>
          </tr>)}
        </tbody></table>}</div>
    </div>
    <div className="der">
      <div className="total" aria-live="polite"><span>Total {calculo.descuento > 0 && <em>−{pesos(calculo.descuento)}</em>}</span><b>{pesos(calculo.base)}</b></div>
      <button type="button" className="principal cobrar" disabled={!puedeCobrar} onClick={() => abrir('cobrar')}>Cobrar <kbd>F2</kbd></button>
      {perdida.length > 0 && <div className="banda mal" role="status">{perdida.length === 1 ? `${perdida[0]!.p.nombre} se vende a pérdida.` : `${perdida.length} productos se venden a pérdida.`} Avisale al dueño.</div>}
      <div className="panel">
        <div className="renglon" style={{ justifyContent: 'space-between' }}><span>{cliente ? <><b>{cliente.nombre}</b>{!!cliente.cuenta_corriente && <small> debe {pesos(cliente.saldo)}</small>}</> : 'Consumidor final'}</span><button type="button" onClick={() => abrir('cliente')}>Cliente <kbd>F4</kbd></button></div>
        {puede('descuentos') && <button type="button" disabled={!lineas.length} onClick={() => abrir('descuento')}>Descuento <kbd>F8</kbd></button>}
        {lineas.length > 0 && <button type="button" className="peligro" onClick={() => { if (confirm('¿Vaciar la venta?')) limpiar() }}>Vaciar venta</button>}
      </div>
      <div className="panel">
        <span><i className={`punto ${enLinea ? '' : 'no'}`} />{enLinea ? 'Conectado' : 'Sin internet: podés seguir vendiendo'}</span>
        {cola.length > 0 && <button type="button" onClick={() => abrir('cola')}>{conError ? <span className="rojo">{conError} con error</span> : `${cola.length} por enviar`}</button>}
        <div className="acciones">
          <button type="button" onClick={() => abrir('cuenta')}>Cobrar deuda</button>
          {puede('abrir_cajon') && <button type="button" onClick={() => abrir('movimiento')}>Retiro o ingreso</button>}
          <button type="button" onClick={() => abrir('cierre')}>Cerrar turno</button>
        </div>
      </div>
    </div>
    {dialogo === 'cobrar' && <Cobrar base={calculo.base} datos={datos} cliente={cliente} enLinea={enLinea} caja_id={turno.caja_id} cerrar={() => abrir(null)} confirmar={confirmar} />}
    {dialogo === 'cliente' && <ElegirCliente datos={datos} cerrar={() => abrir(null)} elegir={(c) => { ponerCliente(c); abrir(null) }} agregado={refrescar} enLinea={enLinea} />}
    {dialogo === 'descuento' && <Descuento linea={lineas[elegida]} general={desc} cerrar={() => abrir(null)} aplicar={(l, g) => { cambiar(elegida, { desc_bp: l }); ponerDesc(g); abrir(null) }} />}
    {dialogo === 'movimiento' && <Movimiento turno={turno} cerrar={() => abrir(null)} />}
    {dialogo === 'cuenta' && <CobrarDeuda turno={turno} datos={datos} cerrar={() => abrir(null)} listo={refrescar} />}
    {dialogo === 'cola' && <Cola cerrar={() => abrir(null)} />}
    {dialogo === 'cierre' && <Cierre turno={turno} cerrar={() => abrir(null)} pendientes={cola.length} cerrado={async () => { await borrarDato(`turno:${yo.id}`); abrir(null); limpiar(); ponerTurno(null) }} />}
    {hecha && <VentaHecha venta={hecha} com={yo.comercio} caja={datos.cajas.find((c) => c.id === turno.caja_id)?.nombre ?? ''} enLinea={enLinea} cerrar={() => ponerHecha(null)} />}
  </main>
}

function AbrirTurno({ yo, datos, listo }: { yo: Fila; datos: DatosCaja; listo: (t: Turno) => Promise<void> }) {
  const [caja, ponerCaja] = useState(localStorage.getItem('caja') ?? '')
  const [monto, poner] = useState<number | null>(0)
  const [ocupado, correr] = usarAccion()
  const id = datos.cajas.some((c) => c.id === caja) ? caja : datos.cajas[0]?.id ?? ''
  return <main><h1>Abrir turno</h1><form className="panel formulario" style={{ maxWidth: '26rem' }} onSubmit={(e) => {
    e.preventDefault()
    void correr(async () => {
      const t = { id: nuevo(), caja_id: id }
      const r = await operarAhora('turno', { id: t.id, caja_id: id, fecha: ahora(), monto_inicial: monto ?? 0 }, 'Apertura de turno')
      if (r && !r.ok) throw new Error(r.error)
      localStorage.setItem('caja', id)
      await listo(t)
    })
  }}>
    <p>{yo.nombre}, contá el efectivo con el que arranca la caja.</p>
    {datos.cajas.length > 1 && <Campo etiqueta="Caja">{(i) => <select id={i} value={id} onChange={(e) => ponerCaja(e.target.value)}>{datos.cajas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>}</Campo>}
    <CampoNumero etiqueta="Efectivo inicial" valor={monto} cambiar={poner} autoFocus />
    <button className="principal" disabled={ocupado || !id}>Abrir turno</button>
  </form></main>
}

function Cobrar({ base, datos, cliente, enLinea, caja_id, cerrar, confirmar }: { base: number; datos: DatosCaja; cliente: ClienteCaja | null; enLinea: boolean; caja_id: string; cerrar: () => void; confirmar: (p: Pago[], c: 'factura' | 'ticket') => Promise<void> }) {
  const [previos, ponerPrevios] = useState<Pago[]>([])
  const resta = base - previos.reduce((s, p) => s + p.base, 0)
  const [medio, ponerMedio] = useState<Medio>('efectivo')
  const [importe, ponerImporte] = useState(resta)
  const [recibido, ponerRecibido] = useState<number | null>(null)
  const [comprobante, ponerComprobante] = useState<'factura' | 'ticket'>('factura')
  const [cobro, ponerCobro] = useState<{ fila: Fila; pago: Pago } | null>(null)
  const [ocupado, correr] = usarAccion()
  const ajuste = datos.medios.find((m) => m.clave === medio)?.ajuste_bp ?? 0
  const pago: Pago = { medio, base: Math.min(importe, resta), ajuste_bp: ajuste }
  const aPagar = montoPago(pago)
  const electronico = medio === 'mercadopago_qr' || medio === 'mercadopago_point'
  const impedido = (m: Medio) => (m === 'cuenta_corriente' ? (!cliente?.cuenta_corriente ? 'elegí un cliente con cuenta' : '') : (m === 'mercadopago_qr' || m === 'mercadopago_point') && !enLinea ? 'necesita internet' : '')
  const falta = medio === 'efectivo' && recibido !== null && recibido < aPagar

  const seguir = async (p: Pago) => {
    if (p.base >= resta) return confirmar([...previos, p], comprobante)
    ponerPrevios([...previos, p]); ponerImporte(resta - p.base); ponerRecibido(null); ponerMedio('efectivo'); ponerCobro(null)
  }
  const enviar = () => correr(async () => {
    if (pago.base <= 0 && resta > 0) throw new Error('Poné cuánto paga con este medio.')
    if (electronico) {
      const fila = await api('POST', '/cobros', { caja_id, monto: aPagar, tipo: medio === 'mercadopago_qr' ? 'qr' : 'point' })
      ponerCobro({ fila, pago: { ...pago, pago_electronico_id: fila.id } })
    } else await seguir(medio === 'efectivo' && recibido !== null ? { ...pago, recibido } : pago)
  })
  if (cobro) return <Esperar cobro={cobro.fila} aprobado={() => correr(() => seguir(cobro.pago))} volver={() => ponerCobro(null)} ocupado={ocupado} />

  return <Dialogo titulo={previos.length ? `Faltan ${pesos(resta)}` : `Cobrar ${pesos(base)}`} cerrar={() => { if (!previos.some((p) => p.pago_electronico_id) || confirm('Ya se cobró una parte con Mercado Pago. Si salís, ese pago queda sin venta. ¿Salir igual?')) cerrar() }} ancho={620}>
    <form className="formulario" onSubmit={(e) => { e.preventDefault(); void enviar() }}>
      {previos.map((p, i) => <p key={i}>{MEDIOS[p.medio]}: <b>{pesos(montoPago(p))}</b></p>)}
      <div className="medios" role="radiogroup" aria-label="Medio de pago">{datos.medios.map((m) => { const no = impedido(m.clave); return <label key={m.clave} title={no}>
        <input type="radio" name="medio" checked={medio === m.clave} disabled={!!no} autoFocus={m.clave === 'efectivo'} onChange={() => ponerMedio(m.clave)} />
        <span>{MEDIOS[m.clave]}{m.ajuste_bp !== 0 && <small> {m.ajuste_bp > 0 ? '+' : '−'}{Math.abs(m.ajuste_bp) / 100} %</small>}{no && <small> ({no})</small>}</span></label> })}</div>
      <div className="par">
        <CampoNumero etiqueta="Paga con este medio" ayuda="Bajalo para combinar dos medios." valor={importe} cambiar={(n) => ponerImporte(n ?? 0)} />
        {medio === 'efectivo' && <CampoNumero etiqueta="Entrega" ayuda="Opcional, para calcular el vuelto." vacio valor={recibido} cambiar={ponerRecibido} />}
      </div>
      {ajuste !== 0 && <p>Con {ajuste > 0 ? 'recargo' : 'descuento'}: <b>{pesos(aPagar)}</b></p>}
      {medio === 'efectivo' && recibido !== null && (falta ? <p className="rojo">Faltan {pesos(aPagar - recibido)}</p> : <p>Vuelto <span className="vuelto">{pesos(recibido - aPagar)}</span></p>)}
      <div className="renglon">
        <label className="tilde"><input type="radio" name="comp" checked={comprobante === 'factura'} onChange={() => ponerComprobante('factura')} />Factura</label>
        <label className="tilde"><input type="radio" name="comp" checked={comprobante === 'ticket'} onChange={() => ponerComprobante('ticket')} />Ticket interno</label>
      </div>
      <button className="principal cobrar" disabled={ocupado || falta || !!impedido(medio)}>{pago.base < resta ? `Agregar ${pesos(aPagar)} y seguir` : electronico ? `Pedir ${pesos(aPagar)}` : `Confirmar ${pesos(previos.reduce((s, p) => s + montoPago(p), 0) + aPagar)}`}</button>
    </form>
  </Dialogo>
}

function Esperar({ cobro, aprobado, volver, ocupado }: { cobro: Fila; aprobado: () => void; volver: () => void; ocupado: boolean }) {
  const [estado, poner] = useState<string>('pendiente')
  const hecho = useRef(false)
  const aprobar = useRef(aprobado)
  aprobar.current = aprobado
  const [cancelando, correr] = usarAccion()
  const ver = (e: string) => { poner(e); if (e === 'aprobado' && !hecho.current) { hecho.current = true; aprobar.current() } }
  useEffect(() => {
    if (estado !== 'pendiente') return
    const i = setInterval(() => void api('GET', `/cobros/${cobro.id}`).then((c) => ver(c.estado)).catch(() => {}), 2000)
    return () => clearInterval(i)
  }, [estado, cobro.id])
  const cancelar = () => correr(async () => { const c = await api('POST', `/cobros/${cobro.id}/cancelar`, {}); if (c.estado === 'aprobado') ver('aprobado'); else volver() })
  return <Dialogo titulo={`Esperando ${pesos(cobro.monto)}`} cerrar={() => void cancelar()}>
    <div className="formulario" style={{ textAlign: 'center' }}>
      {estado === 'pendiente' && <>{cobro.tipo === 'qr' ? <div className="qr"><Qr texto={cobro.qr ?? ''} /><p>Pedile al cliente que escanee el código.</p></div> : <p>La terminal Point ya tiene el importe. Pedile al cliente que pague ahí.</p>}
        {!!cobro.simulado && <div className="banda"><span>Mercado Pago no está conectado: es un cobro de prueba.</span><button type="button" onClick={() => void correr(async () => { await api('POST', `/cobros/${cobro.id}/simular`, { estado: 'aprobado' }); ver('aprobado') })}>Simular pago</button></div>}
        <button type="button" disabled={cancelando} onClick={() => void cancelar()}>Cancelar el cobro</button></>}
      {estado === 'aprobado' && <><p className="verde"><b>Pago aprobado.</b></p>{!ocupado && <button type="button" className="principal" onClick={aprobado}>Registrar la venta</button>}</>}
      {(estado === 'rechazado' || estado === 'reembolsado') && <><p className="rojo"><b>El pago no se completó.</b></p><button type="button" className="principal" onClick={volver}>Elegir otro medio</button></>}
    </div>
  </Dialogo>
}

function VentaHecha({ venta, com, caja, enLinea, cerrar }: { venta: Fila; com: Fila; caja: string; enLinea: boolean; cerrar: () => void }) {
  const [v, poner] = useState<Fila>({ ...venta, caja })
  const [auto, ponerAuto] = useState(localStorage.getItem('imprimir') === '1')
  const [imprimir, hoja] = usarImpresion()
  const impreso = useRef(false)
  const vuelto = venta.pagos.reduce((s: number, p: Fila) => s + (p.recibido ? p.recibido - p.monto : 0), 0)
  const hoja_ = `${com.ancho_ticket === 58 ? 58 : 80}mm auto`
  const completo = !venta.pide_factura || ['autorizado', 'rechazado'].includes(v.comprobante?.estado)
  useEffect(() => {
    if (completo || !enLinea) return
    let n = 0
    const i = setInterval(() => { if (++n > 10) clearInterval(i); void api('GET', `/ventas/${venta.id}`).then(poner).catch(() => {}) }, 700)
    return () => clearInterval(i)
  }, [completo, enLinea, venta.id])
  useEffect(() => { if (auto && !impreso.current && (completo || !enLinea)) { impreso.current = true; imprimir(<Ticket v={v} com={com} />, hoja_) } }, [auto, completo, enLinea, v, com, hoja_, imprimir])
  const tel = venta.cliente?.telefono ?? '', texto = textoTicket(v, com)
  return <Dialogo titulo="Venta registrada" cerrar={cerrar}>
    <div className="formulario">
      <div className="cifras"><div><b>{pesos(venta.total)}</b><span>Total</span></div>{vuelto > 0 && <div><b className="vuelto">{pesos(vuelto)}</b><span>Vuelto</span></div>}</div>
      {venta.pide_factura && <p>{v.comprobante?.estado === 'autorizado' ? <span className="verde">Factura {v.comprobante.letra} {com.ambiente_fiscal !== 'produccion' && 'de prueba '}autorizada.</span> : v.comprobante?.estado === 'rechazado' ? <span className="rojo">Factura rechazada: {v.comprobante.error}</span> : enLinea ? 'Pidiendo la factura. Podés seguir vendiendo.' : 'Sin internet: la factura se pide sola cuando vuelva la conexión.'}</p>}
      <button type="button" className="principal cobrar" autoFocus onClick={cerrar}>Nueva venta</button>
      <div className="acciones">
        <button type="button" onClick={() => imprimir(<Ticket v={v} com={com} />, hoja_)}>Imprimir ticket</button>
        <a className="boton" href={enlaceWhatsapp(tel, texto)} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
        <a className="boton" href={`mailto:${encodeURIComponent(venta.cliente?.email ?? '')}?subject=${encodeURIComponent(`Tu compra en ${com.nombre}`)}&body=${encodeURIComponent(texto.replace(/\*/g, ''))}`}>Enviar por email</a>
      </div>
      <label className="tilde"><input type="checkbox" checked={auto} onChange={(e) => { impreso.current = true; ponerAuto(e.target.checked); localStorage.setItem('imprimir', e.target.checked ? '1' : '0') }} />Imprimir siempre al terminar una venta</label>
    </div>{hoja}
  </Dialogo>
}

function ElegirCliente({ datos, cerrar, elegir, agregado, enLinea }: { datos: DatosCaja; cerrar: () => void; elegir: (c: ClienteCaja | null) => void; agregado: () => Promise<void>; enLinea: boolean }) {
  const [t, poner] = useState('')
  const [alta, ponerAlta] = useState(false)
  const r = datos.clientes.filter((c) => !t || coincide(t, c.nombre, c.documento)).slice(0, 30)
  if (alta) return <Dialogo titulo="Cliente nuevo" cerrar={cerrar}><FormCliente nombre={t} listo={async (c) => { await agregado(); elegir({ ...c, cuenta_corriente: 0, limite: 0, saldo: 0 } as ClienteCaja) }} /></Dialogo>
  return <Dialogo titulo="Elegir cliente" cerrar={cerrar}><div className="formulario">
    <input type="search" aria-label="Buscar cliente" placeholder="Nombre, CUIT o DNI" value={t} autoFocus onChange={(e) => poner(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && r[0] && t) { e.preventDefault(); elegir(r[0]) } }} />
    <div className="opciones"><button type="button" onClick={() => elegir(null)}>Consumidor final</button>{r.map((c) => <button type="button" key={c.id} onClick={() => elegir(c)}><span>{c.nombre} <small>{c.documento}</small></span>{!!c.cuenta_corriente && <small>debe {pesos(c.saldo)} de {pesos(c.limite)}</small>}</button>)}</div>
    <button type="button" disabled={!enLinea} onClick={() => ponerAlta(true)}>Agregar cliente</button>
  </div></Dialogo>
}
function FormCliente({ nombre, listo }: { nombre: string; listo: (c: Fila) => Promise<void> }) {
  const [c, poner] = useState<Fila>({ nombre, documento: '', condicion_iva: 'consumidor_final', telefono: '', email: '', domicilio: '' })
  const [ocupado, correr] = usarAccion()
  const p = (k: string) => (v: string) => poner({ ...c, [k]: v })
  return <form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { const { id } = await api('POST', '/clientes', c); await listo({ ...c, id, documento: c.documento.replace(/\D/g, '') }) }) }}>
    <Texto etiqueta="Nombre o razón social" valor={c.nombre} cambiar={p('nombre')} requerido foco />
    <div className="par"><Texto etiqueta="CUIT o DNI" valor={c.documento} cambiar={p('documento')} /><Campo etiqueta="Condición frente al IVA">{(i) => <select id={i} value={c.condicion_iva} onChange={(e) => p('condicion_iva')(e.target.value)}><option value="consumidor_final">Consumidor final</option><option value="responsable_inscripto">Responsable inscripto</option><option value="monotributo">Monotributo</option><option value="exento">Exento</option></select>}</Campo></div>
    <div className="par"><Texto etiqueta="WhatsApp" valor={c.telefono} cambiar={p('telefono')} /><Texto etiqueta="Email" valor={c.email} cambiar={p('email')} /></div>
    <button className="principal" disabled={ocupado}>Guardar cliente</button>
  </form>
}

function Descuento({ linea, general, cerrar, aplicar }: { linea: Linea | undefined; general: number; cerrar: () => void; aplicar: (l: number, g: number) => void }) {
  const [l, ponerL] = useState(linea?.desc_bp ?? 0), [g, ponerG] = useState(general)
  const tope = (n: number | null) => Math.max(0, Math.min(10000, n ?? 0))
  return <Dialogo titulo="Descuento" cerrar={cerrar}><form className="formulario" onSubmit={(e) => { e.preventDefault(); aplicar(l, g) }}>
    {linea && <CampoNumero etiqueta={`En ${linea.p.nombre} (%)`} clase="porcentaje" valor={l} cambiar={(n) => ponerL(tope(n))} autoFocus />}
    <CampoNumero etiqueta="En toda la venta (%)" clase="porcentaje" valor={g} cambiar={(n) => ponerG(tope(n))} />
    <button className="principal">Aplicar descuento</button>
  </form></Dialogo>
}

function Movimiento({ turno, cerrar }: { turno: Turno; cerrar: () => void }) {
  const [tipo, ponerTipo] = useState<'retiro' | 'ingreso'>('retiro')
  const [monto, poner] = useState(0), [motivo, ponerMotivo] = useState('')
  const [ocupado, correr] = usarAccion()
  return <Dialogo titulo="Retiro o ingreso de efectivo" cerrar={cerrar}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => {
    const r = await operarAhora('movimiento', { id: nuevo(), turno_id: turno.id, fecha: ahora(), tipo, monto, motivo }, `${tipo} de ${pesos(monto)}`)
    if (r && !r.ok) throw new Error(r.error)
    aviso(tipo === 'retiro' ? 'Retiro registrado.' : 'Ingreso registrado.'); cerrar()
  }) }}>
    <div className="renglon">{(['retiro', 'ingreso'] as const).map((x) => <label className="tilde" key={x}><input type="radio" checked={tipo === x} onChange={() => ponerTipo(x)} />{x === 'retiro' ? 'Retiro' : 'Ingreso'}</label>)}</div>
    <CampoNumero etiqueta="Importe" valor={monto} cambiar={(n) => poner(n ?? 0)} autoFocus />
    <Texto etiqueta="Motivo" valor={motivo} cambiar={ponerMotivo} requerido />
    <button className="principal" disabled={ocupado || monto <= 0}>Registrar {tipo}</button>
  </form></Dialogo>
}

function CobrarDeuda({ turno, datos, cerrar, listo }: { turno: Turno; datos: DatosCaja; cerrar: () => void; listo: () => Promise<void> }) {
  const [c, elegir] = useState<ClienteCaja | null>(null)
  const [t, ponerT] = useState(''), [monto, poner] = useState(0), [medio, ponerMedio] = useState<Medio>('efectivo')
  const [ocupado, correr] = usarAccion()
  const deudores = datos.clientes.filter((x) => x.saldo > 0 && (!t || coincide(t, x.nombre, x.documento)))
  return <Dialogo titulo={c ? `Cobrar a ${c.nombre}` : 'Cobrar una deuda'} cerrar={cerrar}>{!c ? <div className="formulario">
    <input type="search" aria-label="Buscar cliente" placeholder="Buscar cliente" autoFocus value={t} onChange={(e) => ponerT(e.target.value)} />
    {deudores.length ? <div className="opciones">{deudores.slice(0, 40).map((x) => <button type="button" key={x.id} onClick={() => { elegir(x); poner(x.saldo) }}><span>{x.nombre}</span><b>{pesos(x.saldo)}</b></button>)}</div> : <Vacio titulo="Nadie debe nada" />}
  </div> : <form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => {
    const r = await operarAhora('cobro_cuenta', { id: nuevo(), turno_id: turno.id, fecha: ahora(), cliente_id: c.id, monto, medio }, `Pago de ${c.nombre}: ${pesos(monto)}`)
    if (r && !r.ok) throw new Error(r.error)
    aviso(`Pago de ${pesos(monto)} registrado.`); await listo(); cerrar()
  }) }}>
    <p>Debe <b>{pesos(c.saldo)}</b></p>
    <CampoNumero etiqueta="Paga" valor={monto} cambiar={(n) => poner(n ?? 0)} autoFocus />
    <Campo etiqueta="Medio de pago">{(i) => <select id={i} value={medio} onChange={(e) => ponerMedio(e.target.value as Medio)}>{(['efectivo', 'transferencia', 'debito', 'credito'] as Medio[]).map((m) => <option key={m} value={m}>{MEDIOS[m]}</option>)}</select>}</Campo>
    <button className="principal" disabled={ocupado || monto <= 0}>Registrar pago</button>
  </form>}</Dialogo>
}

function Cola({ cerrar }: { cerrar: () => void }) {
  const cola = usarCola()
  const [ocupado, correr] = usarAccion()
  return <Dialogo titulo="Operaciones por enviar" cerrar={cerrar}><div className="formulario">
    <p>Están guardadas en este equipo y se envían solas cuando hay conexión.</p>
    {cola.map((o) => <div className="duda" key={o.id}><div className="cabecita"><b>{o.detalle}</b>{o.error && <button type="button" className="peligro" onClick={() => { if (confirm(`¿Descartar "${o.detalle}"? No va a quedar registrada en ningún lado.`)) void descartar(o.id) }}>Descartar</button>}</div>{o.error ? <span className="rojo">{o.error}</span> : <small>En espera</small>}</div>)}
    {!cola.length && <Vacio titulo="Todo enviado" />}
    <button type="button" className="principal" disabled={ocupado || !cola.length} onClick={() => void correr(() => sincronizar(true))}>Reintentar ahora</button>
  </div></Dialogo>
}

function Cierre({ turno, cerrar, cerrado, pendientes }: { turno: Turno; cerrar: () => void; cerrado: () => Promise<void>; pendientes: number }) {
  const [t, poner] = useState<Fila | null>(null), [error, ponerError] = useState('')
  const [contado, ponerContado] = useState<Record<string, number>>({}), [efectivo, ponerEfectivo] = useState<number | null>(null)
  const [nota, ponerNota] = useState(''), [fin, ponerFin] = useState<Fila | null>(null)
  const [ocupado, correr] = usarAccion()
  useEffect(() => { void (async () => { await sincronizar(); try { poner(await api('GET', `/turnos/${turno.id}`)) } catch (e) { ponerError((e as Error).message) } })() }, [turno.id])
  if (fin) return <Dialogo titulo="Turno cerrado" cerrar={() => void cerrado()}><div className="formulario">
    <table><thead><tr><th>Medio</th><th className="d">Esperado</th><th className="d">Contado</th><th className="d">Diferencia</th></tr></thead><tbody>{Object.keys(fin.contado).map((m) => <tr key={m}><td>{MEDIOS[m as Medio]}</td><td className="d">{pesos(fin.esperado[m])}</td><td className="d">{pesos(fin.contado[m])}</td><td className={`d ${fin.contado[m] !== fin.esperado[m] ? 'rojo' : ''}`}>{pesos(fin.contado[m] - fin.esperado[m])}</td></tr>)}</tbody></table>
    <p>{fin.diferencia === 0 ? <b className="verde">La caja cerró justa.</b> : <b className="rojo">{fin.diferencia < 0 ? 'Faltan' : 'Sobran'} {pesos(Math.abs(fin.diferencia))}</b>}</p>
    <button type="button" className="principal" onClick={() => void cerrado()}>Listo</button>
  </div></Dialogo>
  return <Dialogo titulo="Cerrar turno" cerrar={cerrar}>{error || pendientes > 0 ? <Vacio titulo="Todavía no se puede cerrar">{pendientes > 0 ? `Quedan ${pendientes} operaciones sin enviar. Hace falta internet para cerrar el turno.` : error}</Vacio> : !t ? <p className="cargando">Calculando…</p> :
    <form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => ponerFin(await api('POST', `/turnos/${turno.id}/cerrar`, { contado: { ...contado, efectivo: efectivo ?? 0 }, nota }))) }}>
      <p>{t.ventas} ventas en el turno. Contá el efectivo antes de ver lo esperado.</p>
      <CampoNumero etiqueta="Efectivo contado" vacio valor={efectivo} cambiar={ponerEfectivo} autoFocus />
      {Object.keys(t.esperado).filter((m) => m !== 'efectivo' && m !== 'cuenta_corriente').map((m) => <CampoNumero key={m} etiqueta={MEDIOS[m as Medio]} ayuda={`Según el sistema: ${pesos(t.esperado[m])}`} valor={contado[m] ?? t.esperado[m]} cambiar={(n) => ponerContado({ ...contado, [m]: Math.max(0, n ?? 0) })} />)}
      <Texto etiqueta="Nota (opcional)" valor={nota} cambiar={ponerNota} />
      <button className="principal" disabled={ocupado || efectivo === null}>Cerrar turno</button>
    </form>}</Dialogo>
}
