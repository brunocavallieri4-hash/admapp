import { useEffect, useState } from 'react'
import { pesos, porcentaje } from '../../../compartido/dinero.ts'
import type { Redondeo } from '../../../compartido/precios.ts'
import { api, archivoBase64, type Fila } from '../api.ts'
import { Etiquetas, ordenar } from '../impresos.tsx'
import { Enlace, ir, Solapas } from '../navegar.tsx'
import { aviso, BuscarProducto, Campo, CampoNumero, Cargando, Dialogo, Elegir, fecha, fechaHora, Numero, Tabla, Texto, Tilde, usarAccion, usarApi, usarImpresion, Vacio } from '../ui.tsx'

export function Precios({ yo, ruta }: { yo: Fila; ruta: string }) {
  const [, , sub, id] = ruta.split('/')
  if (sub === 'lista' && id) return <Revisar id={id} />
  return <main>
    <h1>Precios</h1>
    <Solapas base="/precios" opciones={[['', 'Listas de proveedor'], ['masiva', 'Actualización masiva'], ['reglas', 'Reglas'], ['etiquetas', 'Etiquetas'], ['salvada', 'Plata salvada']]} actual={sub ?? ''} />
    {sub === 'reglas' ? <Reglas /> : sub === 'masiva' ? <Masiva /> : sub === 'etiquetas' ? <ColaEtiquetas /> : sub === 'salvada' ? <Salvada /> : <Listas ia={yo.ia} />}
  </main>
}

function Listas({ ia }: { ia: boolean }) {
  const { datos: provs, recargar: recargarProvs } = usarApi<Fila[]>('/proveedores')
  const { datos: listas, error } = usarApi<Fila[]>('/precios/listas')
  const [prov, ponerProv] = useState(''), [nuevoProv, ponerNuevo] = useState('')
  const [texto, ponerTexto] = useState(''), [sinIva, ponerSinIva] = useState(false), [bonif, ponerBonif] = useState(0)
  const [encima, ponerEncima] = useState(false)
  const [ocupado, correr] = usarAccion()
  const elegir = (id: string, lista = provs) => { ponerProv(id); const p = lista?.find((x) => x.id === id); ponerSinIva(!!p?.costos_sin_iva); ponerBonif(p?.bonificacion_bp ?? 0) }
  const subir = (archivo?: File) => correr(async () => {
    let proveedor_id = prov
    if (prov === 'nuevo') {
      if (!nuevoProv.trim()) throw new Error('Poné el nombre del proveedor.')
      proveedor_id = (await api('POST', '/proveedores', { nombre: nuevoProv })).id
      await recargarProvs(); ponerProv(proveedor_id)
    }
    if (!proveedor_id) throw new Error('Primero elegí de qué proveedor es la lista.')
    if (archivo && archivo.size > 28 * 1024 * 1024) throw new Error('El archivo supera los 28 MB.')
    const { id } = await api('POST', '/precios/listas', { proveedor_id, costos_sin_iva: sinIva, bonificacion_bp: bonif, ...(archivo ? { archivo: { nombre: archivo.name, datos: await archivoBase64(archivo) } } : { texto }) }, 120_000)
    ir(`/precios/lista/${id}`)
  })
  return <div className="columnas">
    <section className="panel formulario">
      <h2>Subir una lista nueva</h2>
      <Elegir etiqueta="Proveedor" valor={prov} cambiar={(v) => elegir(v)} opciones={[['', 'Elegir…'], ...(provs ?? []).map((p) => [p.id, p.nombre] as [string, string]), ['nuevo', '+ Proveedor nuevo']]} />
      {prov === 'nuevo' && <Texto etiqueta="Nombre del proveedor" valor={nuevoProv} cambiar={ponerNuevo} foco />}
      <div className="par"><Tilde etiqueta="Los precios vienen sin IVA" valor={sinIva} cambiar={ponerSinIva} /><CampoNumero etiqueta="Bonificación (%)" clase="porcentaje" valor={bonif} cambiar={(n) => ponerBonif(Math.max(0, Math.min(9900, n ?? 0)))} /></div>
      <div className={`zona ${encima ? 'encima' : ''}`} onDragOver={(e) => { e.preventDefault(); ponerEncima(true) }} onDragLeave={() => ponerEncima(false)} onDrop={(e) => { e.preventDefault(); ponerEncima(false); const f = e.dataTransfer.files[0]; if (f) void subir(f) }}>
        <b>Arrastrá el archivo acá</b>
        <label className="boton">Elegir archivo<input type="file" hidden disabled={ocupado} accept=".xlsx,.xls,.csv,.tsv,.txt,.pdf,image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void subir(f) }} /></label>
        <small>Excel, CSV, PDF o foto.{!ia && ' Para fotos y PDF escaneados falta configurar la IA en el servidor.'}</small>
      </div>
      <Campo etiqueta="O pegá el mensaje de WhatsApp">{(i) => <textarea id={i} value={texto} onChange={(e) => ponerTexto(e.target.value)} placeholder={'Yerba Playadito 1kg $3.500\nAzúcar Ledesma 1kg $1.200'} />}</Campo>
      <button type="button" className="principal" disabled={ocupado || !texto.trim()} onClick={() => void subir()}>Leer el mensaje</button>
    </section>
    <section className="panel">
      <h2>Últimas listas</h2>
      {!listas ? <Cargando error={error} /> : !listas.length ? <Vacio titulo="Todavía no subiste ninguna lista">Elegí el proveedor y subí la última que te mandó.</Vacio> :
        <Tabla filas={listas} cabeza={<><th>Proveedor</th><th>Estado</th><th className="d">Fecha</th></>} fila={(l) => <tr key={l.id}><td><Enlace a={`/precios/lista/${l.id}`}>{l.proveedor}</Enlace><small>{l.archivo} · {l.items} artículos</small></td>
          <td>{l.estado === 'aplicada' ? <span className="marca-estado bien">{l.resumen.precios} precios nuevos</span> : l.estado === 'error' ? <span className="marca-estado mal">No se pudo leer</span> : l.estado === 'procesando' ? <span className="marca-estado">Leyendo</span> : <span className="marca-estado duda">{l.dudosos ? `${l.dudosos} por confirmar` : 'Lista para aplicar'}</span>}</td><td className="d">{fechaHora(l.creada)}</td></tr>} />}
    </section>
  </div>
}

function Revisar({ id }: { id: string }) {
  const { datos: l, error, recargar } = usarApi(`/precios/listas/${id}`)
  const { datos: productos } = usarApi<Fila[]>('/productos')
  const [mapear, ponerMapear] = useState(false), [solo, ponerSolo] = useState<'todos' | 'perdida' | 'cambian'>('todos')
  const [ocupado, correr] = usarAccion()
  useEffect(() => {
    if (l?.estado !== 'procesando') return
    const i = setInterval(() => void recargar(), 1200)
    return () => clearInterval(i)
  }, [l?.estado, recargar])
  if (!l) return <main><Cargando error={error} /></main>
  const volver = <Enlace a="/precios">← Todas las listas</Enlace>
  if (l.estado === 'procesando') return <main>{volver}<section className="panel"><Vacio titulo={`Leyendo la lista de ${l.proveedor.nombre}…`}>{l.origen === 'foto' || l.origen === 'pdf' ? 'Las fotos y los PDF pueden tardar un par de minutos.' : 'Tarda unos segundos.'}</Vacio></section></main>
  if (l.estado === 'error') return <main>{volver}<section className="panel"><Vacio titulo="No se pudo leer la lista">{l.error}</Vacio></section>{l.muestra && <Mapeo l={l} listo={recargar} />}</main>
  if (l.estado === 'aplicada') return <Aplicada l={l} volver={volver} />

  const cambiar = (i: Fila, c: Fila) => correr(async () => { await api('PATCH', `/precios/listas/${id}/items/${i.id}`, c); await recargar() })
  const dudosos = l.items.filter((i: Fila) => i.estado === 'dudoso')
  const firmes = l.items.filter((i: Fila) => i.estado === 'auto' || i.estado === 'confirmado')
  const nuevos = l.items.filter((i: Fila) => i.estado === 'nuevo' || i.estado === 'crear')
  const aCrear = nuevos.filter((i: Fila) => i.estado === 'crear').length
  const ignorados = l.items.filter((i: Fila) => i.estado === 'ignorado')
  const aPerdida = firmes.filter((i: Fila) => i.producto.bajo_costo_hoy)
  const cambian = firmes.filter((i: Fila) => i.aplicar && i.precio !== i.producto.precio)
  const visibles = solo === 'perdida' ? aPerdida : solo === 'cambian' ? cambian : firmes

  return <main>
    {volver}
    <div className="cabeza"><div><h1>Lista de {l.proveedor.nombre}</h1><small>{l.archivo} · {l.costos_sin_iva ? 'se le suma el IVA' : 'con IVA incluido'}{l.bonificacion_bp ? ` · bonificación ${porcentaje(l.bonificacion_bp)}` : ''}{l.omitidas ? ` · ${l.omitidas} renglones sin artículo` : ''}</small></div>
      {l.muestra && <button type="button" onClick={() => ponerMapear(!mapear)}>{mapear ? 'Ocultar columnas' : 'Corregir columnas'}</button>}</div>
    {mapear && <Mapeo l={l} listo={async () => { ponerMapear(false); await recargar() }} />}
    <section className="panel"><div className="cifras">
      <div><b>{l.items.length}</b><span>artículos leídos</span></div><div><b>{firmes.length}</b><span>emparejados</span></div><div><b>{dudosos.length}</b><span>por confirmar</span></div><div><b>{nuevos.length}</b><span>no están en tu catálogo</span></div>
      <div><b className={aPerdida.length ? 'rojo' : ''}>{aPerdida.length}</b><span>hoy se venden a pérdida</span></div></div></section>

    {dudosos.length > 0 && <section className="panel"><header><h2>Confirmá {dudosos.length === 1 ? 'este artículo' : `estos ${dudosos.length}`}</h2><small>Lo que elijas se recuerda para la próxima lista.</small></header>
      {dudosos.slice(0, 40).map((i: Fila) => <Dudoso key={i.id} i={i} productos={productos ?? []} cambiar={(c) => cambiar(i, c)} ocupado={ocupado} />)}
      {dudosos.length > 40 && <p>Y {dudosos.length - 40} más: aparecen a medida que resolvés estos.</p>}</section>}

    <section className="panel"><header><h2>Antes y después</h2><div className="acciones">{([['todos', `Todos (${firmes.length})`], ['cambian', `Cambian (${cambian.length})`], ['perdida', `A pérdida (${aPerdida.length})`]] as const).map(([k, t]) => <button type="button" key={k} aria-pressed={solo === k} className={solo === k ? 'principal' : ''} onClick={() => ponerSolo(k)}>{t}</button>)}</div></header>
      {!visibles.length ? <Vacio titulo="No hay productos para mostrar" /> : <Tabla key={solo} filas={visibles} cabeza={<><th>Producto</th><th className="d">Costo</th><th className="d">Precio hoy</th><th className="d">Precio nuevo</th><th className="d">Margen</th><th>Aplicar</th></>} fila={(i: Fila) => {
        const p = i.producto
        return <tr key={i.id} className={p.bajo_costo_hoy ? 'perdida' : ''}>
          <td>{p.nombre}<small>{i.nombre}{i.unidades_bulto > 1 && ` · bulto de ${i.unidades_bulto}`} {i.metodo !== 'barras' && <button type="button" className="enlace" onClick={() => void cambiar(i, { estado: 'dudoso' })}>Cambiar</button>}</small>
            {i.aviso && <span className="marca-estado duda">{i.aviso}</span>} {p.bajo_costo_hoy && <span className="marca-estado mal">Hoy a pérdida</span>} {i.topeado && i.aplicar && <span className="marca-estado duda">Frenado por el tope: debería ser {pesos(i.objetivo)}</span>} {i.sigue_bajo_costo && <span className="marca-estado mal">Sigue debajo del costo</span>}</td>
          <td className="d">{p.costo !== i.costo && <small className="antes">{pesos(p.costo)}</small>}{pesos(i.costo)}</td>
          <td className="d">{pesos(p.precio)}</td>
          <td className="d">{i.aplicar ? <PrecioManual key={i.precio} valor={i.precio} guardar={(n) => cambiar(i, { precio_manual: n })} /> : <small>Queda igual</small>}</td>
          <td className="d">{i.margen_nuevo_bp === null ? '' : <span className={i.margen_nuevo_bp < 0 ? 'rojo' : ''}>{porcentaje(i.margen_nuevo_bp)}</span>}{p.margen_bp !== null && <small>antes {porcentaje(p.margen_bp)}</small>}</td>
          <td><input type="checkbox" aria-label={`Aplicar precio a ${p.nombre}`} checked={i.aplicar} disabled={ocupado} onChange={(e) => void cambiar(i, { aplicar_precio: e.target.checked, precio_manual: null })} /></td></tr>
      }} />}</section>

    {nuevos.length > 0 && <section className="panel"><header><h2>No están en tu catálogo</h2><button type="button" disabled={ocupado} onClick={() => void correr(async () => { await api('POST', `/precios/listas/${id}/nuevos`, { estado: aCrear === nuevos.length ? 'nuevo' : 'crear' }); await recargar() })}>{aCrear === nuevos.length ? 'No crear ninguno' : 'Crear todos'}</button></header>
      <Tabla filas={nuevos} tanda={30} cabeza={<><th>Artículo</th><th className="d">Costo</th><th className="d">Precio</th><th /></>} fila={(i: Fila) => <tr key={i.id}><td>{i.nombre}<small>{i.barras ?? i.codigo}</small></td><td className="d">{pesos(i.costo)}</td><td className="d">{i.estado === 'crear' ? <span className="precio">{pesos(i.precio)}</span> : pesos(i.precio)}</td>
        <td className="d"><button type="button" className="enlace" onClick={() => void cambiar(i, { estado: 'dudoso' })}>Ya lo tengo</button>{' · '}<button type="button" className="enlace" onClick={() => void cambiar(i, { estado: i.estado === 'crear' ? 'ignorado' : 'crear' })}>{i.estado === 'crear' ? 'No crear' : 'Crear'}</button></td></tr>} /></section>}
    {ignorados.length > 0 && <p><small>{ignorados.length} artículos ignorados. {ignorados.slice(0, 20).map((i: Fila) => <span key={i.id}><button type="button" className="enlace" onClick={() => void cambiar(i, { estado: 'dudoso' })}>{i.nombre}</button>; </span>)}</small></p>}

    <div className="fija"><span><b>{cambian.length}</b> precios cambian{aCrear > 0 && <>, <b>{aCrear}</b> productos nuevos</>}{dudosos.length > 0 && <>. <b>{dudosos.length}</b> sin confirmar quedan como están</>}.</span>
      <button type="button" className="principal" disabled={ocupado || (!firmes.length && !aCrear)} onClick={() => void correr(async () => { await api('POST', `/precios/listas/${id}/aplicar`, {}, 120_000); aviso('Precios actualizados.'); await recargar(); scrollTo(0, 0) })}>Aplicar la lista</button></div>
  </main>
}

function PrecioManual({ valor, guardar }: { valor: number; guardar: (n: number) => void }) {
  const [n, poner] = useState(valor)
  return <Numero aria-label="Precio nuevo" valor={n} cambiar={(x) => poner(x ?? 0)} onBlur={() => { if (n !== valor && n > 0) guardar(n) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function Dudoso({ i, productos, cambiar, ocupado }: { i: Fila; productos: Fila[]; cambiar: (c: Fila) => void; ocupado: boolean }) {
  const [bulto, ponerBulto] = useState<number>(i.unidades_bulto)
  const opciones = i.candidatos.length ? i.candidatos : i.producto ? [i.producto] : []
  return <div className="duda">
    <div className="cabecita"><div><b>{i.nombre}</b><small> {i.barras ?? i.codigo}</small></div><span>Costo de lista <b>{pesos(i.costo_lista)}</b>{bulto > 1 && <> · por unidad {pesos(Math.round(i.costo_lista / bulto))}</>}</span></div>
    {i.aviso && <span className="marca-estado duda">{i.aviso}</span>}
    {opciones.length > 0 && <div className="opciones">{opciones.map((c: Fila) => <button type="button" key={c.id} disabled={ocupado} onClick={() => cambiar({ producto_id: c.id, estado: 'confirmado', unidades_bulto: bulto })}><span>Es <b>{c.nombre}</b></span><small>costo actual {pesos(c.costo)} · precio {pesos(c.precio)}</small></button>)}</div>}
    <div className="renglon"><span style={{ flex: '1 1 14rem' }}><BuscarProducto productos={productos} etiqueta="Es otro producto" elegir={(p) => cambiar({ producto_id: p.id, estado: 'confirmado', unidades_bulto: bulto })} /></span>
      <label className="renglon">Unidades por bulto <input type="number" className="numero" min={1} max={10000} value={bulto} onChange={(e) => ponerBulto(Math.max(1, Math.round(Number(e.target.value)) || 1))} /></label>
      <button type="button" disabled={ocupado} onClick={() => cambiar({ estado: 'crear', unidades_bulto: bulto })}>Crear producto</button><button type="button" disabled={ocupado} onClick={() => cambiar({ estado: 'ignorado' })}>Ignorar</button></div>
  </div>
}

function Mapeo({ l, listo }: { l: Fila; listo: () => Promise<void> }) {
  const [m, poner] = useState<Fila>(l.mapeo ?? { encabezado: 0, nombre: 0, costo: 1, codigo: null, barras: null })
  const [ocupado, correr] = usarAccion()
  const ancho = Math.max(...l.muestra.map((f: unknown[]) => f.length))
  const titulos = l.muestra[m.encabezado] ?? []
  const cols = Array.from({ length: ancho }, (_, i) => [String(i), `${String.fromCharCode(65 + (i % 26))}: ${titulos[i] ?? 'sin título'}`] as [string, string])
  const elegir = (k: string, t: string, opcional = false) => <Elegir etiqueta={t} valor={m[k] === null ? '' : String(m[k])} cambiar={(v) => poner({ ...m, [k]: v === '' ? null : Number(v) })} opciones={opcional ? [['', 'No tiene'], ...cols] : cols} />
  return <section className="panel"><h2>¿Qué hay en cada columna?</h2>
    <div className="tabla"><table><tbody>{l.muestra.map((f: unknown[], k: number) => <tr key={k} className={k < m.encabezado ? 'apagada' : ''}><td><label className="tilde"><input type="radio" name="enc" checked={m.encabezado === k} onChange={() => poner({ ...m, encabezado: k })} /><small>títulos</small></label></td>{Array.from({ length: ancho }, (_, c) => <td key={c}>{String(f[c] ?? '')}</td>)}</tr>)}</tbody></table></div>
    <div className="par">{elegir('nombre', 'Artículo')}{elegir('costo', 'Costo')}{elegir('codigo', 'Código del proveedor', true)}{elegir('barras', 'Código de barras', true)}</div>
    <div><button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => { await api('POST', `/precios/listas/${l.id}/mapeo`, m); await listo() })}>Volver a leer con estas columnas</button></div></section>
}

function Aplicada({ l, volver }: { l: Fila; volver: React.ReactNode }) {
  const r = l.resumen
  return <main>{volver}<h1>Lista de {l.proveedor.nombre} aplicada</h1><section className="panel">
    <div className="cifras"><div><b>{r.precios}</b><span>precios actualizados</span></div><div><b>{r.costos}</b><span>costos actualizados</span></div><div><b>{r.creados}</b><span>productos nuevos</span></div><div><b className="verde">{r.perdida_corregida}</b><span>dejaron de venderse a pérdida</span></div><div><b>{Math.round((r.automaticos / r.total) * 100)} %</b><span>emparejado solo</span></div></div>
    {r.siguen_a_perdida > 0 && <div className="banda mal">{r.siguen_a_perdida} productos siguen debajo del costo, por el tope de suba o porque no aplicaste su precio.<Enlace a="/">Verlos en el tablero</Enlace></div>}
    {r.sin_resolver > 0 && <p>{r.sin_resolver} artículos quedaron sin confirmar y no cambiaron.</p>}
    <p>Aplicada el {fechaHora(l.aplicada)}.</p>
    <div className="acciones"><button type="button" className="principal" onClick={() => ir('/precios/etiquetas')}>Imprimir las etiquetas que cambiaron</button></div></section></main>
}

function ColaEtiquetas() {
  const { datos, error, recargar } = usarApi<Fila[]>('/precios/etiquetas')
  const [orden, ponerOrden] = useState<'gondola' | 'categoria'>('gondola'), [fuera, ponerFuera] = useState<Set<string>>(new Set())
  const [impresas, ponerImpresas] = useState<Fila[] | null>(null)
  const [imprimir, hoja] = usarImpresion()
  const [ocupado, correr] = usarAccion()
  if (!datos) return <Cargando error={error} />
  const elegidas = datos.filter((e) => !fuera.has(e.id))
  if (!datos.length) return <section className="panel"><Vacio titulo="No hay etiquetas pendientes">Cuando cambie un precio, su etiqueta aparece acá.</Vacio></section>
  return <section className="panel">
    <header><h2>{datos.length} etiquetas para cambiar</h2><div className="acciones">
      <Elegir etiqueta="Ordenar por" valor={orden} cambiar={(v) => ponerOrden(v as typeof orden)} opciones={[['gondola', 'Góndola'], ['categoria', 'Categoría']]} />
      <button type="button" className="principal" disabled={!elegidas.length} onClick={() => { imprimir(<Etiquetas etiquetas={elegidas} orden={orden} />, 'A4'); ponerImpresas(elegidas) }}>Imprimir {elegidas.length}</button></div></header>
    {impresas && <div className="banda"><span>¿Salieron bien las {impresas.length} etiquetas?</span><div className="acciones"><button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => { await api('POST', '/precios/etiquetas/impresas', impresas.map((e) => ({ id: e.id, precio: e.precio }))); ponerImpresas(null); await recargar() })}>Sí, sacarlas de la lista</button><button type="button" onClick={() => ponerImpresas(null)}>No, volver a imprimir</button></div></div>}
    <Tabla filas={ordenar(datos, orden)} cabeza={<><th /><th>Producto</th><th>{orden === 'gondola' ? 'Góndola' : 'Categoría'}</th><th className="d">Antes</th><th className="d">Ahora</th></>} fila={(e) => <tr key={e.id}>
      <td><input type="checkbox" aria-label={`Imprimir ${e.nombre}`} checked={!fuera.has(e.id)} onChange={() => { const s = new Set(fuera); if (!s.delete(e.id)) s.add(e.id); ponerFuera(s) }} /></td>
      <td>{e.nombre}</td><td>{e[orden] ?? ''}</td><td className="d antes">{e.precio_anterior ? pesos(e.precio_anterior) : ''}</td><td className="d"><span className="precio">{pesos(e.precio)}</span></td></tr>} />{hoja}
  </section>
}

const REDONDEOS: [Redondeo, string][] = [['ninguno', 'Sin redondeo'], ['10', 'A $ 10'], ['50', 'A $ 50'], ['100', 'A $ 100'], ['9', 'Terminado en 9']]
function Reglas() {
  const { datos, error } = usarApi<Fila[]>('/precios/reglas')
  const { datos: productos } = usarApi<Fila[]>('/productos')
  const { datos: provs } = usarApi<Fila[]>('/proveedores')
  const [rs, poner] = useState<Fila[] | null>(null)
  const [ocupado, correr] = usarAccion()
  useEffect(() => { if (datos) poner([...datos].sort((a, b) => Number(b.ambito === 'general') - Number(a.ambito === 'general'))) }, [datos])
  if (!rs) return <Cargando error={error} />
  const cambiar = (i: number, c: Fila) => poner(rs.map((r, k) => (k === i ? { ...r, ...c } : r)))
  const unicos = (k: string) => [...new Set((productos ?? []).map((p) => p[k]).filter(Boolean))].sort() as string[]
  const valores = (a: string): [string, string][] => [['', 'Elegir…'], ...(a === 'proveedor' ? (provs ?? []).map((p) => [p.id, p.nombre] as [string, string]) : unicos(a).map((x) => [x, x] as [string, string]))]
  return <section className="panel">
    <p>El precio sale de costo de reposición × (1 + margen), redondeado hacia arriba. Si un producto entra en varias reglas, gana la de marca, después categoría, después proveedor y por último la general.</p>
    <div className="tabla"><table><thead><tr><th>Se aplica a</th><th>Cuál</th><th className="d">Margen %</th><th>Redondeo</th><th className="d">Suba máxima %</th><th /></tr></thead><tbody>{rs.map((r, i) => <tr key={i}>
      <td>{r.ambito === 'general' ? <b>Todo lo demás</b> : <select aria-label="Se aplica a" value={r.ambito} onChange={(e) => cambiar(i, { ambito: e.target.value, valor: '' })}><option value="categoria">Categoría</option><option value="marca">Marca</option><option value="proveedor">Proveedor</option></select>}</td>
      <td>{r.ambito !== 'general' && <select aria-label="Cuál" value={r.valor} onChange={(e) => cambiar(i, { valor: e.target.value })}>{valores(r.ambito).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</td>
      <td className="d"><Numero aria-label="Margen" clase="porcentaje" valor={r.margen_bp} cambiar={(n) => cambiar(i, { margen_bp: Math.max(0, n ?? 0) })} /></td>
      <td><select aria-label="Redondeo" value={r.redondeo} onChange={(e) => cambiar(i, { redondeo: e.target.value })}>{REDONDEOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></td>
      <td className="d"><Numero aria-label="Suba máxima por vez" placeholder="sin tope" vacio clase="porcentaje" valor={r.tope_bp} cambiar={(n) => cambiar(i, { tope_bp: n === null ? null : Math.max(0, n) })} /></td>
      <td>{r.ambito !== 'general' && <button type="button" className="peligro" onClick={() => poner(rs.filter((_, k) => k !== i))}>Quitar</button>}</td></tr>)}</tbody></table></div>
    <div className="acciones"><button type="button" onClick={() => poner([...rs, { ambito: 'categoria', valor: '', margen_bp: 4000, redondeo: '10', tope_bp: null }])}>Agregar regla</button>
      <button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => { await api('PUT', '/precios/reglas', rs.map(({ ambito, valor, margen_bp, redondeo, tope_bp }) => ({ ambito, valor, margen_bp, redondeo, tope_bp }))); aviso('Reglas guardadas. Se usan en la próxima remarcación.') })}>Guardar reglas</button></div>
  </section>
}

function Masiva() {
  const { datos: productos, recargar } = usarApi<Fila[]>('/productos')
  const { datos: provs } = usarApi<Fila[]>('/proveedores')
  const [f, ponerF] = useState<Fila>({}), [modo, ponerModo] = useState('porcentaje'), [bp, ponerBp] = useState(1000)
  const [previa, ponerPrevia] = useState<Fila[] | null>(null)
  const [ocupado, correr] = usarAccion()
  const unicos = (k: string): [string, string][] => [['', 'Todas'], ...[...new Set((productos ?? []).map((p) => p[k]).filter(Boolean))].sort().map((x) => [x, x] as [string, string])]
  const filtro = Object.fromEntries(Object.entries(f).filter(([, v]) => v))
  const poner = (k: string) => (v: string) => { ponerF({ ...f, [k]: v }); ponerPrevia(null) }
  const cuerpo = { filtro, modo, bp: modo === 'porcentaje' ? bp : 0 }
  return <><section className="panel formulario">
    <div className="par"><Elegir etiqueta="Proveedor" valor={f.proveedor_id ?? ''} cambiar={poner('proveedor_id')} opciones={[['', 'Todos'], ...(provs ?? []).map((p) => [p.id, p.nombre] as [string, string])]} /><Elegir etiqueta="Categoría" valor={f.categoria ?? ''} cambiar={poner('categoria')} opciones={unicos('categoria')} /><Elegir etiqueta="Marca" valor={f.marca ?? ''} cambiar={poner('marca')} opciones={unicos('marca')} /></div>
    <div className="par"><Elegir etiqueta="Cómo" valor={modo} cambiar={(v) => { ponerModo(v); ponerPrevia(null) }} opciones={[['porcentaje', 'Subir o bajar un porcentaje'], ['reglas', 'Llevar al margen de mis reglas']]} />{modo === 'porcentaje' && <CampoNumero etiqueta="Porcentaje (negativo para bajar)" clase="porcentaje" valor={bp} cambiar={(n) => { ponerBp(n ?? 0); ponerPrevia(null) }} />}</div>
    <div><button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => ponerPrevia(await api('POST', '/precios/simular', cuerpo)))}>Ver cómo quedaría</button></div>
  </section>
    {previa && <section className="panel"><header><h2>{previa.length} precios cambian</h2><button type="button" className="principal" disabled={ocupado || !previa.length} onClick={() => void correr(async () => { const r = await api('POST', '/precios/masiva', cuerpo); aviso(`${r.cambiados} precios actualizados. Las etiquetas quedaron listas para imprimir.`); ponerPrevia(null); await recargar() })}>Aplicar a {previa.length}</button></header>
      <Tabla filas={previa} cabeza={<><th>Producto</th><th className="d">Costo</th><th className="d">Antes</th><th className="d">Después</th></>} fila={(p) => <tr key={p.id} className={p.nuevo < p.costo ? 'perdida' : ''}><td>{p.nombre}<small>{p.categoria}</small></td><td className="d">{pesos(p.costo)}</td><td className="d">{pesos(p.precio)}</td><td className="d"><span className="precio">{pesos(p.nuevo)}</span></td></tr>} /></section>}</>
}

function Salvada() {
  const { datos, error } = usarApi<Fila[]>('/reportes/plata-salvada')
  if (!datos) return <Cargando error={error} />
  return <section className="panel"><h2>Plata salvada por semana</h2>
    <p>Lo que cobraste de más gracias a haber remarcado: unidades vendidas por la diferencia entre el precio nuevo y el que tenías antes. Cuenta las subas de los últimos 30 días.</p>
    <Tabla filas={datos} cabeza={<><th>Semana</th><th className="d">Margen recuperado</th><th className="d">Productos</th><th className="d">Dejaron de estar a pérdida</th></>} fila={(s) => <tr key={s.hasta}><td>{fecha(s.desde)} al {fecha(s.hasta)}</td><td className="d"><b>{pesos(s.recuperado)}</b></td><td className="d">{s.productos}</td><td className="d">{s.corregidos}</td></tr>} /></section>
}

export function CorregirPrecio({ p, cerrar, listo }: { p: Fila; cerrar: () => void; listo: () => Promise<void> }) {
  const [n, poner] = useState<number>(p.sugerido ?? p.precio)
  const [ocupado, correr] = usarAccion()
  return <Dialogo titulo={p.nombre} cerrar={cerrar}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { await api('POST', '/precios/aplicar', [{ id: p.id, precio: n }]); aviso('Precio actualizado.'); await listo(); cerrar() }) }}>
    <p>Reponerlo cuesta <b>{pesos(p.costo)}</b> y lo vendés a <b>{pesos(p.precio)}</b>.</p>
    <CampoNumero etiqueta="Precio nuevo" valor={n} cambiar={(x) => poner(x ?? 0)} autoFocus ayuda={n < p.costo ? 'Todavía está debajo del costo.' : undefined} /><button className="principal" disabled={ocupado}>Cambiar precio</button></form></Dialogo>
}
