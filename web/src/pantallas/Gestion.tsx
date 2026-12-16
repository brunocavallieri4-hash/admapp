/** Tablero, productos, compras, clientes, ventas y reportes. */
import { useMemo, useState } from 'react'
import { cantidadTexto, pesos, porcentaje } from '../../../compartido/dinero.ts'
import { CONDICIONES, MEDIOS, type Medio, type Permiso } from '../../../compartido/venta.ts'
import { api, type Fila } from '../api.ts'
import { operarAhora, leerDato } from '../local.ts'
import { enlaceWhatsapp, Ticket } from '../impresos.tsx'
import { Enlace, Solapas } from '../navegar.tsx'
import { aviso, BuscarProducto, CampoNumero, Cargando, coincide, Dialogo, Elegir, fecha, fechaHora, hoy, Numero, Tabla, Texto, Tilde, usarAccion, usarApi, usarImpresion, Vacio } from '../ui.tsx'
import { CorregirPrecio } from './Precios.tsx'

const puede = (yo: Fila, p: Permiso) => (yo.permisos as Permiso[]).includes(p)

export function Tablero({ yo }: { yo: Fila }) {
  const { datos: d, error, recargar } = usarApi('/tablero')
  const [corregir, ponerCorregir] = useState<Fila | null>(null)
  if (!d) return <main><h1>Hoy</h1><Cargando error={error} /></main>
  const dif = d.semana_pasada ? Math.round(((d.hoy.total - d.semana_pasada) / d.semana_pasada) * 100) : null
  return <main>
    <h1>Hoy en {yo.comercio.nombre}</h1>
    {d.productos === 0 && <div className="banda"><span>Tu catálogo está vacío. Subí tu planilla de productos para empezar.</span><Enlace a="/config/importar">Importar productos</Enlace></div>}
    {d.rechazados > 0 && <div className="banda mal"><span>{d.rechazados} comprobantes rechazados necesitan una corrección.</span><Enlace a="/ventas/rechazados">Revisarlos</Enlace></div>}
    {d.pagos_sin_venta > 0 && <div className="banda mal"><span>{d.pagos_sin_venta} pagos de Mercado Pago quedaron sin venta.</span><Enlace a="/ventas/pagos">Revisarlos</Enlace></div>}
    {d.listas_en_revision > 0 && <div className="banda"><span>{d.listas_en_revision} listas de proveedor esperan tu confirmación.</span><Enlace a="/precios">Ir a las listas</Enlace></div>}
    <section className="panel"><div className="cifras">
      <div><b>{pesos(d.hoy.total)}</b><span>{d.hoy.ventas} ventas{dif !== null && <>, {dif >= 0 ? '+' : ''}{dif} % contra el mismo día de la semana pasada</>}</span></div>
      {d.hoy.margen !== null && <div><b>{pesos(d.hoy.margen)}</b><span>margen a costo de reposición</span></div>}
      {d.plata_salvada && <div><b className="verde">{pesos(d.plata_salvada.recuperado)}</b><span>plata salvada en 7 días</span></div>}
      <div><b>{pesos(d.deuda_clientes)}</b><span>te deben los clientes</span></div>
      <div><b>{d.etiquetas}</b><span><Enlace a="/precios/etiquetas">etiquetas por imprimir</Enlace></span></div></div></section>
    {puede(yo, 'ver_costos') && <section className="panel"><header><h2>{d.a_perdida.length ? `${d.a_perdida.length} productos se venden a pérdida` : 'Ningún producto se vende a pérdida'}</h2></header>
      {d.a_perdida.length > 0 && <Tabla tanda={10} filas={d.a_perdida as Fila[]} cabeza={<><th>Producto</th><th className="d">Cuesta reponer</th><th className="d">Lo vendés a</th><th className="d">Perdés por unidad</th><th className="d">Debería costar</th><th /></>} fila={(p) => <tr key={p.id} className="perdida"><td>{p.nombre}</td><td className="d">{pesos(p.costo)}</td><td className="d">{pesos(p.precio)}</td><td className="d rojo"><b>{pesos(p.costo - p.precio)}</b></td><td className="d"><span className="precio">{pesos(p.sugerido)}</span></td><td className="d">{puede(yo, 'precios') && <button type="button" onClick={() => ponerCorregir(p)}>Corregir</button>}</td></tr>} />}</section>}
    <div className="columnas">
      <section className="panel"><h2>Cobrado hoy por medio</h2>{d.hoy.por_medio.length ? <Barras filas={d.hoy.por_medio} /> : <Vacio titulo="Todavía no hubo ventas" />}</section>
      <section className="panel"><h2>Para reponer</h2>{d.stock_minimo.length ? <Tabla tanda={8} filas={d.stock_minimo as Fila[]} cabeza={<><th>Producto</th><th className="d">Quedan</th><th className="d">Mínimo</th></>} fila={(p) => <tr key={p.id}><td>{p.nombre}</td><td className={`d ${p.stock <= 0 ? 'rojo' : ''}`}>{cantidadTexto(p.stock)}</td><td className="d">{cantidadTexto(p.stock_minimo)}</td></tr>} /> : <Vacio titulo="Nada por debajo del mínimo" />}</section>
      {d.alertas.length > 0 && <section className="panel"><h2>Para mirar</h2>{d.alertas.map((a: Fila) => <p key={a.id}>{a.detalle}<br /><small>{fechaHora(a.fecha)}</small></p>)}</section>}
    </div>
    {corregir && <CorregirPrecio p={corregir} cerrar={() => ponerCorregir(null)} listo={recargar} />}
  </main>
}

function Barras({ filas }: { filas: Fila[] }) {
  const max = Math.max(1, ...filas.map((f) => f.total))
  return <div className="barras">{filas.map((f) => <div key={f.clave}><span title={String(f.clave)}>{f.clave}</span><i style={{ width: `${Math.max(0, (f.total / max) * 100)}%` }} /><b>{pesos(Math.round(f.total))}</b></div>)}</div>
}

// ---------- Productos ----------
export function Productos({ yo }: { yo: Fila }) {
  const { datos, error, recargar } = usarApi<Fila[]>('/productos')
  const [t, poner] = useState(''), [cat, ponerCat] = useState(''), [ver, ponerVer] = useState('activos')
  const [editar, ponerEditar] = useState<Fila | null>(null), [mover, ponerMover] = useState<Fila | null>(null), [historia, ponerHistoria] = useState<Fila | null>(null)
  const costos = puede(yo, 'ver_costos'), edita = puede(yo, 'stock')
  const cats = useMemo(() => [...new Set((datos ?? []).map((p) => p.categoria).filter(Boolean))].sort() as string[], [datos])
  const visibles = (datos ?? []).filter((p) => (!cat || p.categoria === cat) && (ver === 'inactivos' ? !p.activo : p.activo && (ver === 'activos' || (ver === 'perdida' ? p.bajo_costo : p.stock <= p.stock_minimo && p.stock_minimo > 0))) && (!t || coincide(t, p.nombre, p.codigo, p.marca, ...p.barras)))
  return <main>
    <div className="cabeza"><h1>Productos</h1>{edita && <button type="button" className="principal" onClick={() => ponerEditar({})}>Agregar producto</button>}</div>
    <div className="par"><Texto etiqueta="Buscar" tipo="search" valor={t} cambiar={poner} /><Elegir etiqueta="Categoría" valor={cat} cambiar={ponerCat} opciones={[['', 'Todas'], ...cats.map((c) => [c, c] as [string, string])]} /><Elegir etiqueta="Mostrar" valor={ver} cambiar={ponerVer} opciones={[['activos', 'Activos'], ['perdida', 'A pérdida'], ['minimo', 'Bajo el mínimo'], ['inactivos', 'Dados de baja']]} /></div>
    <section className="panel">{!datos ? <Cargando error={error} /> : !visibles.length ? <Vacio titulo={datos.length ? 'Ningún producto coincide' : 'Todavía no hay productos'}>{!datos.length && puede(yo, 'configurar') && <Enlace a="/config/importar">Importar desde Excel</Enlace>}</Vacio> :
      <Tabla key={`${t}${cat}${ver}`} filas={visibles} cabeza={<><th>Producto</th><th>Categoría</th>{costos && <><th className="d">Reposición</th><th className="d">Margen</th></>}<th className="d">Precio</th><th className="d">Stock</th><th /></>} fila={(p) => <tr key={p.id} className={p.bajo_costo && p.activo ? 'perdida' : ''}>
        <td>{edita ? <button type="button" className="enlace" onClick={() => ponerEditar(p)}>{p.nombre}</button> : p.nombre}<small>{p.codigo}{p.barras[0] && ` · ${p.barras[0]}`}</small></td><td>{p.categoria}</td>
        {costos && <><td className="d">{pesos(p.costo_reposicion)}</td><td className={`d ${p.margen_actual_bp < 0 ? 'rojo' : ''}`}>{p.margen_actual_bp === null ? '' : porcentaje(p.margen_actual_bp)}</td></>}
        <td className="d"><b>{pesos(p.precio)}</b>{p.unidad !== 'unidad' && <small>por {p.unidad}</small>}</td><td className={`d ${p.stock < 0 ? 'rojo' : ''}`}>{cantidadTexto(p.stock)}</td>
        <td className="d">{edita && <button type="button" className="enlace" onClick={() => ponerMover(p)}>Ajustar stock</button>}{costos && <>{' · '}<button type="button" className="enlace" onClick={() => ponerHistoria(p)}>Historial</button></>}</td></tr>} />}</section>
    {editar && <FormProducto yo={yo} p={editar} cats={cats} cerrar={() => ponerEditar(null)} listo={async () => { ponerEditar(null); await recargar() }} />}
    {mover && <AjusteStock p={mover} cerrar={() => ponerMover(null)} listo={async () => { ponerMover(null); await recargar() }} />}
    {historia && <Historial p={historia} cerrar={() => ponerHistoria(null)} />}
  </main>
}

function FormProducto({ yo, p, cats, cerrar, listo }: { yo: Fila; p: Fila; cats: string[]; cerrar: () => void; listo: () => Promise<void> }) {
  const alta = !p.id
  const { datos: provs } = usarApi<Fila[]>(puede(yo, 'compras') || puede(yo, 'precios') ? '/proveedores' : null)
  const [f, poner] = useState<Fila>({ nombre: p.nombre ?? '', codigo: p.codigo ?? '', barras: (p.barras ?? []).join(' '), categoria: p.categoria ?? '', marca: p.marca ?? '', gondola: p.gondola ?? '', proveedor_id: p.proveedor_id ?? '', unidad: p.unidad ?? 'unidad', costo: p.costo_reposicion ?? 0, margen_bp: p.margen_bp ?? null, precio: alta ? null : p.precio, iva_bp: p.iva_bp ?? 2100, internos_bp: p.internos_bp ?? 0, stock_minimo: p.stock_minimo ?? 0, rapido: p.rapido ?? false, activo: p.activo ?? true, stock_inicial: 0 })
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: unknown) => poner((x) => ({ ...x, [k]: v }))
  const conPrecio = puede(yo, 'precios'), costos = puede(yo, 'ver_costos')
  const completar = async () => {
    const b = f.barras.trim().split(/\s+/)[0]
    if (!alta || !b || f.nombre) return
    const s = await api('GET', `/compartido/${encodeURIComponent(b)}`).catch(() => null)
    if (s) { poner((x) => ({ ...x, nombre: s.nombre, marca: s.marca ?? '', categoria: s.categoria ?? '', unidad: s.unidad })); aviso('Completado con el catálogo compartido.') }
  }
  const guardar = () => correr(async () => {
    const d: Fila = { nombre: f.nombre, codigo: f.codigo || undefined, barras: f.barras.split(/[\s,;]+/).filter(Boolean), categoria: f.categoria || null, marca: f.marca || null, gondola: f.gondola || null, proveedor_id: f.proveedor_id || null, unidad: f.unidad, iva_bp: Number(f.iva_bp), internos_bp: f.internos_bp, stock_minimo: f.stock_minimo, rapido: f.rapido, activo: f.activo }
    if (costos) { d.margen_bp = f.margen_bp; d.costo = f.costo }
    if (f.precio !== null && (conPrecio || alta)) d.precio = f.precio
    if (alta) { if (f.stock_inicial) d.stock_inicial = f.stock_inicial; await api('POST', '/productos', d) } else await api('PATCH', `/productos/${p.id}`, d)
    aviso('Producto guardado.'); await listo()
  })
  return <Dialogo titulo={alta ? 'Producto nuevo' : p.nombre} cerrar={cerrar} ancho={720}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void guardar() }}>
    <Texto etiqueta="Códigos de barras" valor={f.barras} cambiar={c('barras')} foco={alta} ayuda="Podés cargar varios, separados por un espacio." />
    <div onFocus={() => void completar()}><Texto etiqueta="Nombre" valor={f.nombre} cambiar={c('nombre')} requerido /></div>
    <div className="par"><Texto etiqueta="Código interno" valor={f.codigo} cambiar={c('codigo')} ayuda={alta ? 'Vacío: se asigna solo.' : undefined} /><Texto etiqueta="Categoría" valor={f.categoria} cambiar={c('categoria')} lista={cats} /><Texto etiqueta="Marca" valor={f.marca} cambiar={c('marca')} /></div>
    <div className="par"><Elegir etiqueta="Proveedor" valor={f.proveedor_id} cambiar={c('proveedor_id')} opciones={[['', 'Ninguno'], ...(provs ?? []).map((x) => [x.id, x.nombre] as [string, string])]} /><Texto etiqueta="Góndola" valor={f.gondola} cambiar={c('gondola')} /><Elegir etiqueta="Se vende por" valor={f.unidad} cambiar={c('unidad')} opciones={[['unidad', 'Unidad'], ['kg', 'Kilo'], ['litro', 'Litro']]} /></div>
    <div className="par">{costos && <><CampoNumero etiqueta="Costo de reposición (con IVA)" valor={f.costo} cambiar={(n) => c('costo')(n ?? 0)} /><CampoNumero etiqueta="Margen propio (%)" ayuda="Vacío: usa tus reglas." vacio clase="porcentaje" valor={f.margen_bp} cambiar={c('margen_bp')} /></>}<CampoNumero etiqueta="Precio de venta" vacio valor={f.precio} cambiar={c('precio')} disabled={!alta && !conPrecio} ayuda={alta ? 'Vacío: se calcula con el margen.' : undefined} /></div>
    <div className="par"><Elegir etiqueta="IVA" valor={String(f.iva_bp)} cambiar={c('iva_bp')} opciones={[['2100', '21 %'], ['1050', '10,5 %'], ['2700', '27 %'], ['500', '5 %'], ['250', '2,5 %'], ['0', '0 % o exento']]} /><CampoNumero etiqueta="Impuestos internos (%)" clase="porcentaje" valor={f.internos_bp} cambiar={(n) => c('internos_bp')(n ?? 0)} /><CampoNumero etiqueta="Stock mínimo" clase="cantidad" valor={f.stock_minimo} cambiar={(n) => c('stock_minimo')(n ?? 0)} />{alta && <CampoNumero etiqueta="Stock inicial" clase="cantidad" valor={f.stock_inicial} cambiar={(n) => c('stock_inicial')(n ?? 0)} />}</div>
    <div className="renglon"><Tilde etiqueta="Botón rápido en la caja" valor={f.rapido} cambiar={c('rapido')} />{!alta && <Tilde etiqueta="Activo" valor={f.activo} cambiar={c('activo')} />}</div>
    <button className="principal" disabled={ocupado}>Guardar producto</button></form></Dialogo>
}

function AjusteStock({ p, cerrar, listo }: { p: Fila; cerrar: () => void; listo: () => Promise<void> }) {
  const [tipo, ponerTipo] = useState('conteo'), [n, poner] = useState<number | null>(null), [nota, ponerNota] = useState('')
  const [ocupado, correr] = usarAccion()
  return <Dialogo titulo={`Stock de ${p.nombre}`} cerrar={cerrar}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { await api('POST', '/stock', { producto_id: p.id, tipo, cantidad: n, nota }); aviso('Stock actualizado.'); await listo() }) }}>
    <p>El sistema tiene <b>{cantidadTexto(p.stock)}</b>.</p>
    <Elegir etiqueta="Qué pasó" valor={tipo} cambiar={ponerTipo} opciones={[['conteo', 'Conté y hay otra cantidad'], ['merma', 'Se rompió, venció o faltó'], ['ajuste', 'Sumar o restar']]} />
    <CampoNumero etiqueta={tipo === 'conteo' ? 'Cantidad contada' : tipo === 'merma' ? 'Cantidad perdida' : 'Cantidad (negativa para restar)'} clase="cantidad" vacio valor={n} cambiar={poner} autoFocus />
    <Texto etiqueta="Motivo" valor={nota} cambiar={ponerNota} requerido /><button className="principal" disabled={ocupado || n === null}>Guardar ajuste</button></form></Dialogo>
}
const MOVIMIENTOS: Record<string, string> = { venta: 'Venta', compra: 'Compra', ajuste: 'Ajuste', conteo: 'Conteo', merma: 'Merma', devolucion: 'Devolución' }
function Historial({ p, cerrar }: { p: Fila; cerrar: () => void }) {
  const { datos, error } = usarApi(`/productos/${p.id}/historial`)
  return <Dialogo titulo={p.nombre} cerrar={cerrar} ancho={760}>{!datos ? <Cargando error={error} /> : <div className="formulario">
    <h3>Precios</h3><Tabla filas={datos.precios as Fila[]} cabeza={<><th>Desde</th><th className="d">Precio</th><th className="d">Costo</th><th>Motivo</th></>} fila={(h) => <tr key={h.desde}><td>{fechaHora(h.desde)}</td><td className="d"><b>{pesos(h.precio)}</b></td><td className="d">{pesos(h.costo_reposicion)}</td><td>{h.motivo}<small>{h.usuario}</small></td></tr>} />
    <h3>Movimientos de stock</h3>{datos.stock.length ? <Tabla filas={datos.stock as Fila[]} cabeza={<><th>Fecha</th><th>Tipo</th><th className="d">Cantidad</th><th>Detalle</th></>} fila={(m, i) => <tr key={i}><td>{fechaHora(m.fecha)}</td><td>{MOVIMIENTOS[m.tipo]}</td><td className={`d ${m.cantidad < 0 ? 'rojo' : 'verde'}`}>{m.cantidad > 0 && '+'}{cantidadTexto(m.cantidad)}</td><td>{m.nota}<small>{m.usuario}</small></td></tr>} /> : <Vacio titulo="Sin movimientos" />}</div>}</Dialogo>
}

// ---------- Compras y proveedores ----------
export function Compras({ ruta }: { ruta: string }) {
  const sub = ruta.split('/')[2] ?? ''
  return <main><h1>Compras</h1><Solapas base="/compras" actual={sub} opciones={[['', 'Ingresar mercadería'], ['historial', 'Compras cargadas'], ['proveedores', 'Proveedores']]} />{sub === 'proveedores' ? <Proveedores /> : sub === 'historial' ? <Cargadas /> : <Ingreso />}</main>
}
function Ingreso() {
  const { datos: productos, recargar } = usarApi<Fila[]>('/productos'), { datos: provs } = usarApi<Fila[]>('/proveedores')
  const [cab, ponerCab] = useState<Fila>({ proveedor_id: '', fecha: hoy(), comprobante_tipo: '', comprobante_numero: '' }), [items, poner] = useState<Fila[]>([])
  const [sug, ponerSug] = useState<Fila[] | null>(null)
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: string) => ponerCab({ ...cab, [k]: v })
  const total = items.reduce((s, i) => s + Math.round((i.costo * i.cantidad) / 1000), 0)
  const cambiar = (i: number, x: Fila) => poner(items.map((y, k) => (k === i ? { ...y, ...x } : y)))
  if (sug) return <section className="panel"><h2>Mercadería ingresada</h2>{sug.length ? <><p>Cambió el costo de estos productos. Marcá a cuáles querés actualizarles el precio.</p>
    <Tabla filas={sug} cabeza={<><th /><th>Producto</th><th className="d">Costo</th><th className="d">Precio hoy</th><th className="d">Precio sugerido</th></>} fila={(s, i) => <tr key={s.id} className={s.bajo_costo ? 'perdida' : ''}><td><input type="checkbox" aria-label={`Actualizar ${s.nombre}`} checked={s.si} onChange={(e) => ponerSug(sug.map((x, k) => (k === i ? { ...x, si: e.target.checked } : x)))} /></td><td>{s.nombre}{s.bajo_costo && <span className="marca-estado mal">Queda a pérdida</span>}</td><td className="d"><small className="antes">{pesos(s.costo_anterior)}</small>{pesos(s.costo)}</td><td className="d">{pesos(s.precio)}</td><td className="d"><span className="precio">{pesos(s.sugerido)}</span></td></tr>} />
    <div className="acciones"><button type="button" className="principal" disabled={ocupado || !sug.some((s) => s.si)} onClick={() => void correr(async () => { await api('POST', '/precios/aplicar', sug.filter((s) => s.si).map((s) => ({ id: s.id, precio: s.sugerido }))); aviso('Precios actualizados. Las etiquetas quedaron en la cola.'); ponerSug(null) })}>Actualizar {sug.filter((s) => s.si).length} precios</button><button type="button" onClick={() => ponerSug(null)}>Dejar los precios como están</button></div></> : <><p>El stock se actualizó y ningún costo cambió.</p><div><button type="button" className="principal" onClick={() => ponerSug(null)}>Cargar otra compra</button></div></>}</section>
  return <section className="panel formulario">
    <div className="par"><Elegir etiqueta="Proveedor" valor={cab.proveedor_id} cambiar={c('proveedor_id')} opciones={[['', 'Elegir…'], ...(provs ?? []).map((p) => [p.id, p.nombre] as [string, string])]} /><Texto etiqueta="Fecha" tipo="date" valor={cab.fecha} cambiar={c('fecha')} /><Elegir etiqueta="Comprobante" valor={cab.comprobante_tipo} cambiar={c('comprobante_tipo')} opciones={['', 'Factura A', 'Factura B', 'Factura C', 'Remito'].map((x) => [x, x || 'Sin comprobante'])} /><Texto etiqueta="Número" valor={cab.comprobante_numero} cambiar={c('comprobante_numero')} /></div>
    <BuscarProducto productos={productos ?? []} etiqueta="Escaneá o buscá el producto que llegó" elegir={(p) => { const i = items.findIndex((x) => x.p.id === p.id); if (i >= 0) cambiar(i, { cantidad: items[i]!.cantidad + 1000 }); else poner([...items, { p, cantidad: 1000, costo: p.costo_reposicion ?? 0 }]) }} />
    {items.length > 0 && <Tabla filas={items} cabeza={<><th>Producto</th><th className="d">Cantidad</th><th className="d">Costo con IVA</th><th className="d">Importe</th><th /></>} fila={(i, k) => <tr key={i.p.id}><td>{i.p.nombre}</td><td className="d"><Numero aria-label="Cantidad" clase="cantidad" valor={i.cantidad} cambiar={(n) => cambiar(k, { cantidad: n ?? 0 })} /></td><td className="d"><Numero aria-label="Costo" valor={i.costo} cambiar={(n) => cambiar(k, { costo: n ?? 0 })} /></td><td className="d">{pesos(Math.round((i.costo * i.cantidad) / 1000))}</td><td><button type="button" className="cerrar" aria-label={`Quitar ${i.p.nombre}`} onClick={() => poner(items.filter((_, x) => x !== k))}>×</button></td></tr>} />}
    <div className="cabeza"><span>Total <b>{pesos(total)}</b></span><button type="button" className="principal" disabled={ocupado || !items.length || !cab.proveedor_id || items.some((i) => i.cantidad <= 0)} onClick={() => void correr(async () => { const r = await api('POST', '/compras', { ...cab, items: items.map((i) => ({ producto_id: i.p.id, cantidad: i.cantidad, costo: i.costo })) }); poner([]); ponerSug(r.sugerencias.map((s: Fila) => ({ ...s, si: s.sugerido > s.precio }))); await recargar() })}>Ingresar mercadería</button></div>
  </section>
}
function Cargadas() {
  const { datos, error } = usarApi<Fila[]>('/compras')
  return <section className="panel">{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="Todavía no cargaste compras" /> : <Tabla filas={datos} cabeza={<><th>Fecha</th><th>Proveedor</th><th>Comprobante</th><th className="d">Productos</th><th className="d">Total</th></>} fila={(c) => <tr key={c.id}><td>{fecha(c.fecha)}</td><td>{c.proveedor}</td><td>{c.comprobante_tipo} {c.comprobante_numero}</td><td className="d">{c.items}</td><td className="d">{pesos(c.total)}</td></tr>} />}</section>
}
function Proveedores() {
  const { datos, error, recargar } = usarApi<Fila[]>('/proveedores')
  const [f, poner] = useState<Fila | null>(null)
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: unknown) => poner({ ...f, [k]: v })
  return <section className="panel"><header><h2>Proveedores</h2><button type="button" className="principal" onClick={() => poner({ nombre: '', cuit: '', telefono: '', email: '', costos_sin_iva: false, bonificacion_bp: 0 })}>Agregar proveedor</button></header>
    {!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="Todavía no hay proveedores" /> : <Tabla filas={datos} cabeza={<><th>Nombre</th><th>Contacto</th><th>Listas</th><th className="d">Productos</th></>} fila={(p) => <tr key={p.id}><td><button type="button" className="enlace" onClick={() => poner({ ...p, cuit: p.cuit ?? '' })}>{p.nombre}</button><small>{p.cuit}</small></td><td>{p.telefono}<small>{p.email}</small></td><td>{p.costos_sin_iva ? 'Sin IVA' : 'Con IVA'}{p.bonificacion_bp > 0 && `, −${porcentaje(p.bonificacion_bp)}`}</td><td className="d">{p.productos}</td></tr>} />}
    {f && <Dialogo titulo={f.id ? f.nombre : 'Proveedor nuevo'} cerrar={() => poner(null)}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { const { id, productos: _, ...d } = f; await api(id ? 'PUT' : 'POST', `/proveedores${id ? `/${id}` : ''}`, d); poner(null); await recargar() }) }}>
      <Texto etiqueta="Nombre" valor={f.nombre} cambiar={c('nombre')} requerido foco /><div className="par"><Texto etiqueta="CUIT" valor={f.cuit} cambiar={c('cuit')} /><Texto etiqueta="Teléfono" valor={f.telefono} cambiar={c('telefono')} /></div><Texto etiqueta="Email" valor={f.email} cambiar={c('email')} />
      <Tilde etiqueta="Sus listas vienen sin IVA" valor={f.costos_sin_iva} cambiar={c('costos_sin_iva')} /><CampoNumero etiqueta="Bonificación sobre la lista (%)" clase="porcentaje" valor={f.bonificacion_bp} cambiar={(n) => c('bonificacion_bp')(n ?? 0)} /><button className="principal" disabled={ocupado}>Guardar proveedor</button></form></Dialogo>}
  </section>
}

// ---------- Clientes ----------
export function Clientes({ yo }: { yo: Fila }) {
  const { datos, error, recargar } = usarApi<Fila[]>('/clientes')
  const [t, poner] = useState(''), [f, ponerF] = useState<Fila | null>(null), [ver, ponerVer] = useState<string | null>(null)
  const [ocupado, correr] = usarAccion()
  const edita = puede(yo, 'clientes')
  const c = (k: string) => (v: unknown) => ponerF({ ...f, [k]: v })
  const visibles = (datos ?? []).filter((x) => !t || coincide(t, x.nombre, x.documento)).sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre))
  return <main><div className="cabeza"><h1>Clientes</h1><button type="button" className="principal" onClick={() => ponerF({ nombre: '', documento: '', condicion_iva: 'consumidor_final', telefono: '', email: '', domicilio: '', cuenta_corriente: false, limite: 0 })}>Agregar cliente</button></div>
    <Texto etiqueta="Buscar" tipo="search" valor={t} cambiar={poner} />
    <section className="panel">{!datos ? <Cargando error={error} /> : !visibles.length ? <Vacio titulo={datos.length ? 'Ningún cliente coincide' : 'Todavía no hay clientes'} /> : <Tabla filas={visibles} cabeza={<><th>Cliente</th><th>Condición</th><th className="d">Debe</th><th className="d">Límite</th><th /></>} fila={(x) => <tr key={x.id}><td><button type="button" className="enlace" onClick={() => ponerVer(x.id)}>{x.nombre}</button><small>{x.documento}</small></td><td>{CONDICIONES[x.condicion_iva as keyof typeof CONDICIONES]}</td><td className={`d ${x.saldo > x.limite && x.saldo > 0 ? 'rojo' : ''}`}><b>{x.saldo ? pesos(x.saldo) : ''}</b></td><td className="d">{x.cuenta_corriente ? pesos(x.limite) : 'Sin cuenta'}</td><td className="d">{edita && <button type="button" className="enlace" onClick={() => ponerF(x)}>Editar</button>}</td></tr>} />}</section>
    {f && <Dialogo titulo={f.id ? f.nombre : 'Cliente nuevo'} cerrar={() => ponerF(null)}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { const d = Object.fromEntries(['nombre', 'documento', 'condicion_iva', 'telefono', 'email', 'domicilio', 'cuenta_corriente', 'limite'].map((k) => [k, f[k]])); await api(f.id ? 'PUT' : 'POST', `/clientes${f.id ? `/${f.id}` : ''}`, d); ponerF(null); await recargar() }) }}>
      <Texto etiqueta="Nombre o razón social" valor={f.nombre} cambiar={c('nombre')} requerido foco /><div className="par"><Texto etiqueta="CUIT o DNI" valor={f.documento} cambiar={c('documento')} /><Elegir etiqueta="Condición frente al IVA" valor={f.condicion_iva} cambiar={c('condicion_iva')} opciones={Object.entries(CONDICIONES)} /></div>
      <div className="par"><Texto etiqueta="WhatsApp" valor={f.telefono} cambiar={c('telefono')} /><Texto etiqueta="Email" valor={f.email} cambiar={c('email')} /></div><Texto etiqueta="Domicilio" valor={f.domicilio} cambiar={c('domicilio')} />
      {edita && <><Tilde etiqueta="Puede comprar en cuenta corriente" valor={f.cuenta_corriente} cambiar={c('cuenta_corriente')} />{f.cuenta_corriente && <CampoNumero etiqueta="Límite de crédito" valor={f.limite} cambiar={(n) => c('limite')(n ?? 0)} />}</>}<button className="principal" disabled={ocupado}>Guardar cliente</button></form></Dialogo>}
    {ver && <Cuenta id={ver} com={yo.comercio} cerrar={() => ponerVer(null)} />}</main>
}
const CUENTA: Record<string, string> = { saldo_inicial: 'Saldo inicial', venta: 'Compra', pago: 'Pago', devolucion: 'Devolución' }
function Cuenta({ id, com, cerrar }: { id: string; com: Fila; cerrar: () => void }) {
  const { datos: c, error } = usarApi(`/clientes/${id}`)
  if (!c) return <Dialogo titulo="Cuenta corriente" cerrar={cerrar}><Cargando error={error} /></Dialogo>
  const texto = `Hola ${c.nombre}, te paso el resumen de tu cuenta en ${com.nombre}.\n\n${c.movimientos.slice(0, 15).reverse().map((m: Fila) => `${fecha(m.fecha)} ${CUENTA[m.tipo]}: ${pesos(m.monto)}`).join('\n')}\n\nSaldo: ${pesos(c.saldo)}`
  return <Dialogo titulo={c.nombre} cerrar={cerrar} ancho={680}><div className="formulario"><div className="cabeza"><div className="cifras"><div><b>{pesos(c.saldo)}</b><span>{c.saldo < 0 ? 'a favor del cliente' : 'debe'}</span></div></div>{c.movimientos.length > 0 && <a className="boton" href={enlaceWhatsapp(c.telefono, texto)} target="_blank" rel="noreferrer">Enviar resumen por WhatsApp</a>}</div>
    {c.movimientos.length ? <Tabla filas={c.movimientos as Fila[]} cabeza={<><th>Fecha</th><th>Movimiento</th><th className="d">Importe</th><th className="d">Saldo</th></>} fila={(m) => <tr key={m.id}><td>{fechaHora(m.fecha)}</td><td>{CUENTA[m.tipo]}<small>{m.nota}{m.medio && ` · ${MEDIOS[m.medio as Medio]}`}</small></td><td className={`d ${m.monto < 0 ? 'verde' : ''}`}>{pesos(m.monto)}</td><td className="d">{pesos(m.saldo)}</td></tr>} /> : <Vacio titulo="Sin movimientos" />}<p><small>Los pagos se registran desde la caja, con “Cobrar deuda”.</small></p></div></Dialogo>
}

// ---------- Ventas ----------
export function Ventas({ yo, ruta }: { yo: Fila; ruta: string }) {
  const sub = ruta.split('/')[2] ?? ''
  return <main><h1>Ventas</h1>{puede(yo, 'reportes') && <Solapas base="/ventas" actual={sub} opciones={[['', 'Todas'], ['rechazados', 'Comprobantes rechazados'], ['pagos', 'Pagos sin venta']]} />}{sub === 'rechazados' ? <Rechazados /> : sub === 'pagos' ? <PagosSinVenta /> : <ListaVentas yo={yo} />}</main>
}
const numeroComp = (v: Fila) => (v.letra ? `${v.clase === 'factura' ? 'Factura' : 'NC'} ${v.letra}${v.comprobante ? ` ${String(v.punto_venta).padStart(5, '0')}-${String(v.comprobante).padStart(8, '0')}` : ''}` : 'Ticket interno')
function ListaVentas({ yo }: { yo: Fila }) {
  const [desde, ponerDesde] = useState(hoy()), [hasta, ponerHasta] = useState(hoy()), [num, ponerNum] = useState(''), [ver, ponerVer] = useState<string | null>(null)
  const { datos, error, recargar } = usarApi<Fila[]>(`/ventas?${/^\d+$/.test(num) ? `numero=${num}` : `desde=${desde}&hasta=${hasta}`}`)
  return <><div className="par"><Texto etiqueta="Desde" tipo="date" valor={desde} cambiar={ponerDesde} /><Texto etiqueta="Hasta" tipo="date" valor={hasta} cambiar={ponerHasta} /><Texto etiqueta="Número de venta" valor={num} cambiar={ponerNum} /></div>
    <section className="panel">{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="No hay ventas en ese período" /> : <Tabla filas={datos} cabeza={<><th>Venta</th><th>Fecha</th><th>Comprobante</th><th>Medio</th><th className="d">Total</th></>} fila={(v) => <tr key={v.id}><td><button type="button" className="enlace" onClick={() => ponerVer(v.id)}>{v.tipo === 'venta' ? 'Venta' : 'Devolución'} {v.numero}</button><small>{v.vendedor}{v.cliente && ` · ${v.cliente}`}{!!v.offline && ' · sin internet'}</small></td><td>{fechaHora(v.fecha)}</td><td>{numeroComp(v)} {v.estado && v.estado !== 'autorizado' && <span className={`marca-estado ${v.estado === 'rechazado' ? 'mal' : 'duda'}`}>{v.estado}</span>}</td><td>{[...new Set((v.medios ?? '').split(','))].map((m) => MEDIOS[m as Medio]).join(', ')}</td><td className={`d ${v.tipo === 'devolucion' ? 'rojo' : ''}`}><b>{v.tipo === 'devolucion' && '−'}{pesos(v.total)}</b></td></tr>} />}</section>
    {ver && <DetalleVenta id={ver} yo={yo} cerrar={() => ponerVer(null)} cambio={recargar} />}</>
}
function DetalleVenta({ id, yo, cerrar, cambio }: { id: string; yo: Fila; cerrar: () => void; cambio: () => Promise<void> }) {
  const { datos: v, error } = usarApi(`/ventas/${id}`)
  const [imprimir, hoja] = usarImpresion()
  const [devolver, ponerDevolver] = useState(false), [cant, ponerCant] = useState<Record<string, number>>({}), [motivo, ponerMotivo] = useState(''), [medio, ponerMedio] = useState<Medio>('efectivo')
  const [ocupado, correr] = usarAccion()
  if (!v) return <Dialogo titulo="Venta" cerrar={cerrar}><Cargando error={error} /></Dialogo>
  const quedan = v.items.some((i: Fila) => i.devuelto < i.cantidad)
  const electronico = v.pagos.some((p: Fila) => p.pago_electronico_id)
  const enviar = () => correr(async () => {
    const turno = await leerDato<Fila>(`turno:${yo.id}`)
    if (!turno) throw new Error('Para devolver dinero primero abrí un turno en la caja.')
    const items = Object.entries(cant).filter(([, n]) => n > 0).map(([i, n]) => ({ item_id: Number(i), cantidad: n }))
    if (!items.length) throw new Error('Poné cuánto se devuelve.')
    const r = await operarAhora('devolucion', { id: crypto.randomUUID(), turno_id: turno.id, fecha: new Date().toISOString(), venta_id: id, motivo, medio, items }, `Devolución de la venta ${v.numero}`)
    if (r && !r.ok) throw new Error(r.error)
    aviso('Devolución registrada.'); await cambio(); cerrar()
  })
  return <Dialogo titulo={`${v.tipo === 'venta' ? 'Venta' : 'Devolución'} ${v.numero}`} cerrar={cerrar} ancho={720}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void enviar() }}>
    <p>{fechaHora(v.fecha)} · {v.caja} · {v.vendedor}{v.cliente && ` · ${v.cliente.nombre}`}{v.motivo && ` · ${v.motivo}`}</p>
    <div className="tabla"><table><thead><tr><th>Producto</th><th className="d">Cantidad</th><th className="d">Precio</th><th className="d">Importe</th>{devolver && <th className="d">Devuelve</th>}</tr></thead><tbody>{v.items.map((i: Fila) => <tr key={i.id}><td>{i.nombre}{i.devuelto > 0 && <small>Ya se devolvieron {cantidadTexto(i.devuelto)}</small>}</td><td className="d">{cantidadTexto(i.cantidad)}</td><td className="d">{pesos(i.precio)}</td><td className="d">{pesos(i.total)}</td>{devolver && <td className="d"><Numero aria-label={`Cantidad a devolver de ${i.nombre}`} clase="cantidad" valor={cant[i.id] ?? 0} cambiar={(n) => ponerCant({ ...cant, [i.id]: Math.max(0, Math.min(i.cantidad - i.devuelto, n ?? 0)) })} /></td>}</tr>)}</tbody></table></div>
    <p><b>Total {pesos(v.total)}</b> · {v.pagos.map((p: Fila) => `${MEDIOS[p.medio as Medio]} ${pesos(p.monto)}`).join(' · ')}</p>
    {v.comprobante && <p>{v.comprobante.clase === 'factura' ? 'Factura' : 'Nota de crédito'} {v.comprobante.letra}: {v.comprobante.estado}{v.comprobante.cae && ` · CAE ${v.comprobante.cae}`}{v.comprobante.estado !== 'autorizado' && v.comprobante.error && ` · ${v.comprobante.error}`}</p>}
    {devolver ? <><div className="par"><Elegir etiqueta="Devolver por" valor={medio} cambiar={(x) => ponerMedio(x as Medio)} opciones={(['efectivo', 'transferencia', 'debito', 'credito', ...(electronico ? ['mercadopago_qr', 'mercadopago_point'] : []), ...(v.cliente_id ? ['cuenta_corriente'] : [])] as Medio[]).map((m) => [m, MEDIOS[m]])} /><Texto etiqueta="Motivo" valor={motivo} cambiar={ponerMotivo} requerido /></div>
      {medio.startsWith('mercadopago') && <div className="banda">La devolución queda registrada acá, pero el reintegro del dinero hacelo desde tu cuenta de Mercado Pago.</div>}
      <div className="acciones"><button className="principal" disabled={ocupado}>Registrar devolución</button><button type="button" onClick={() => ponerCant(Object.fromEntries(v.items.map((i: Fila) => [i.id, i.cantidad - i.devuelto])))}>Devolver todo</button></div></> :
      <div className="acciones"><button type="button" onClick={() => imprimir(<Ticket v={v} com={yo.comercio} />, `${yo.comercio.ancho_ticket}mm auto`)}>Imprimir</button>{v.tipo === 'venta' && quedan && puede(yo, 'anular') && <button type="button" onClick={() => ponerDevolver(true)}>Devolver o anular</button>}</div>}</form>{hoja}</Dialogo>
}
function Rechazados() {
  const { datos, error, recargar } = usarApi<Fila[]>('/comprobantes/rechazados')
  const [ocupado, correr] = usarAccion()
  return <section className="panel">{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="No hay comprobantes rechazados" /> : <><p>Corregí los datos del cliente y volvé a pedir el comprobante. La venta ya está registrada.</p><Tabla filas={datos} cabeza={<><th>Venta</th><th>Motivo</th><th className="d">Total</th><th /></>} fila={(c) => <tr key={c.id}><td>Venta {c.numero}<small>{fechaHora(c.creado)}</small></td><td>{c.error}</td><td className="d">{pesos(c.total)}</td><td className="d"><button type="button" disabled={ocupado} onClick={() => void correr(async () => { await api('POST', `/comprobantes/${c.id}/reintentar`, {}); aviso('Comprobante pedido otra vez.'); await recargar() })}>Volver a pedir</button></td></tr>} /></>}</section>
}
function PagosSinVenta() {
  const { datos, error } = usarApi<Fila[]>('/cobros/sin-venta')
  return <section className="panel">{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="Todos los pagos tienen su venta" /> : <><p>El cliente pagó, pero la venta no llegó a registrarse. Cargala o devolvé el pago desde Mercado Pago.</p><Tabla filas={datos} cabeza={<><th>Fecha</th><th>Caja</th><th>Referencia</th><th className="d">Importe</th></>} fila={(p) => <tr key={p.id}><td>{fechaHora(p.creado)}</td><td>{p.caja}</td><td>{p.externo_id ?? 'Cobro de prueba'}</td><td className="d">{pesos(p.monto)}</td></tr>} /></>}</section>
}

// ---------- Reportes ----------
export function Reportes({ yo, ruta }: { yo: Fila; ruta: string }) {
  const sub = ruta.split('/')[2] ?? '', costos = puede(yo, 'ver_costos')
  return <main><h1>Reportes</h1><Solapas base="/reportes" actual={sub} opciones={[['', 'Ventas'], ...(costos ? [['stock', 'Stock'], ['quietos', 'Sin movimiento']] as [string, string][] : []), ['turnos', 'Turnos de caja'], ['contador', 'Contador'], ['auditoria', 'Auditoría']]} />
    {sub === 'stock' ? <RepStock /> : sub === 'quietos' ? <Quietos /> : sub === 'turnos' ? <Turnos /> : sub === 'contador' ? <Contador /> : sub === 'auditoria' ? <Auditoria /> : <RepVentas costos={costos} />}</main>
}
function usarRango(inicial = `${hoy().slice(0, 8)}01`) {
  const [desde, a] = useState(inicial), [hasta, b] = useState(hoy())
  return { q: `desde=${desde}&hasta=${hasta}`, campos: <div className="par" style={{ maxWidth: '30rem' }}><Texto etiqueta="Desde" tipo="date" valor={desde} cambiar={a} /><Texto etiqueta="Hasta" tipo="date" valor={hasta} cambiar={b} /></div> }
}
function RepVentas({ costos }: { costos: boolean }) {
  const r = usarRango()
  const { datos: d, error } = usarApi(`/reportes/ventas?${r.q}`)
  return <><div className="cabeza">{r.campos}{costos && <a className="boton" href={`/api/reportes/ventas.xlsx?${r.q}`}>Descargar Excel</a>}</div>{!d ? <Cargando error={error} /> : <>
    <section className="panel"><div className="cifras"><div><b>{pesos(d.total)}</b><span>vendido</span></div><div><b>{d.ventas}</b><span>ventas</span></div><div><b>{pesos(d.ventas ? Math.round(d.total / d.ventas) : 0)}</b><span>por venta</span></div>{costos && <div><b>{pesos(Math.round(d.margen))}</b><span>margen a costo de reposición</span></div>}</div></section>
    {d.ventas > 0 && <><div className="columnas">{([['Por día', d.por_dia.map((x: Fila) => ({ ...x, clave: fecha(x.clave).slice(0, 5) }))], ['Por hora', d.por_hora.map((x: Fila) => ({ ...x, clave: `${x.clave} h` }))], ['Por medio de pago', d.por_medio], ['Por vendedor', d.por_vendedor], ['Por caja', d.por_caja], ['Por categoría', d.por_categoria]] as [string, Fila[]][]).map(([t, f]) => <section className="panel" key={t}><h2>{t}</h2><Barras filas={f} /></section>)}</div>
      <section className="panel"><h2>Productos más vendidos</h2><Tabla tanda={30} filas={d.productos as Fila[]} cabeza={<><th>Producto</th><th className="d">Cantidad</th><th className="d">Vendido</th>{costos && <th className="d">Margen</th>}</>} fila={(p) => <tr key={p.id}><td>{p.nombre}<small>{p.categoria}</small></td><td className="d">{cantidadTexto(p.cantidad)}</td><td className="d">{pesos(p.total)}</td>{costos && <td className={`d ${p.margen < 0 ? 'rojo' : ''}`}>{p.sin_costo ? 'Falta el costo' : pesos(Math.round(p.margen))}</td>}</tr>} /></section></>}</>}</>
}
function RepStock() {
  const { datos: d, error } = usarApi('/reportes/stock')
  if (!d) return <Cargando error={error} />
  return <><section className="panel"><div className="cifras"><div><b>{pesos(Math.round(d.costo))}</b><span>a costo de reposición</span></div><div><b>{pesos(Math.round(d.venta))}</b><span>a precio de venta</span></div><div><b>{d.bajo_minimo}</b><span>bajo el mínimo</span></div><div><b className={d.negativos ? 'rojo' : ''}>{d.negativos}</b><span>con stock negativo</span></div></div></section><section className="panel"><Tabla filas={d.por_categoria as Fila[]} cabeza={<><th>Categoría</th><th className="d">A costo</th><th className="d">A venta</th></>} fila={(c) => <tr key={c.clave}><td>{c.clave}</td><td className="d">{pesos(Math.round(c.costo))}</td><td className="d">{pesos(Math.round(c.venta))}</td></tr>} /></section></>
}
function Quietos() {
  const [dias, poner] = useState('30')
  const { datos, error } = usarApi<Fila[]>(`/reportes/sin-movimiento?dias=${dias}`)
  return <section className="panel"><Elegir etiqueta="Sin ventas hace" valor={dias} cambiar={poner} opciones={[['15', '15 días'], ['30', '30 días'], ['60', '60 días'], ['90', '90 días']]} />{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="Todo lo que tiene stock se vendió en ese plazo" /> : <Tabla filas={datos} cabeza={<><th>Producto</th><th className="d">Stock</th><th className="d">Plata parada</th><th>Última venta</th></>} fila={(p) => <tr key={p.id}><td>{p.nombre}</td><td className="d">{cantidadTexto(p.stock)}</td><td className="d">{pesos(Math.round(p.inmovilizado))}</td><td>{p.ultima ? fecha(p.ultima) : 'Nunca'}</td></tr>} />}</section>
}
function Turnos() {
  const { datos, error } = usarApi<Fila[]>('/turnos')
  return <section className="panel">{!datos ? <Cargando error={error} /> : !datos.length ? <Vacio titulo="Todavía no hubo turnos" /> : <Tabla filas={datos} cabeza={<><th>Caja</th><th>Abierto</th><th>Cerrado</th><th className="d">Efectivo esperado</th><th className="d">Contado</th><th className="d">Diferencia</th></>} fila={(t) => <tr key={t.id}><td>{t.caja}<small>{t.usuario}</small></td><td>{fechaHora(t.abierto)}</td><td>{t.cerrado ? fechaHora(t.cerrado) : <span className="marca-estado bien">Abierto</span>}{t.nota && <small>{t.nota}</small>}</td><td className="d">{t.esperado && pesos(t.esperado.efectivo)}</td><td className="d">{t.contado && pesos(t.contado.efectivo)}</td><td className={`d ${t.diferencia ? 'rojo' : ''}`}>{t.diferencia !== null && <b>{pesos(t.diferencia)}</b>}</td></tr>} />}</section>
}
function Contador() {
  const r = usarRango()
  return <section className="panel"><h2>Para el contador</h2><p>Un Excel con el libro IVA ventas, el libro IVA compras y el listado de comprobantes del período.</p>{r.campos}<div><a className="boton" href={`/api/reportes/contador.xlsx?${r.q}`}>Descargar Excel</a></div></section>
}
function Auditoria() {
  const { datos, error } = usarApi<Fila[]>('/reportes/auditoria')
  const [t, poner] = useState('')
  return <section className="panel"><Texto etiqueta="Buscar" tipo="search" valor={t} cambiar={poner} />{!datos ? <Cargando error={error} /> : <Tabla filas={datos.filter((a) => !t || coincide(t, a.detalle, a.usuario, a.accion))} cabeza={<><th>Fecha</th><th>Quién</th><th>Qué</th></>} fila={(a) => <tr key={a.id}><td>{fechaHora(a.fecha)}</td><td>{a.usuario ?? 'Sistema'}</td><td>{a.detalle} {!!a.alerta && <span className="marca-estado mal">Para mirar</span>}</td></tr>} />}</section>
}
