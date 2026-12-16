import { useEffect, useState } from 'react'
import { CONDICIONES, MEDIOS, PERMISOS, PERMISOS_POR_ROL, type Medio, type Permiso, type Rol } from '../../../compartido/venta.ts'
import { api, archivoBase64, type Fila } from '../api.ts'
import { Solapas } from '../navegar.tsx'
import { aviso, CampoNumero, Cargando, Dialogo, Elegir, Numero, Tabla, Texto, Tilde, usarAccion, usarApi } from '../ui.tsx'

const condiciones = Object.entries(CONDICIONES).filter(([k]) => k !== 'consumidor_final')
const ROLES: Record<Rol, string> = { dueno: 'Dueño', encargado: 'Encargado', cajero: 'Cajero' }

export function Config({ yo, ruta, alCambiar }: { yo: Fila; ruta: string; alCambiar: () => Promise<void> }) {
  const sub = ruta.split('/')[2] ?? ''
  const { datos, error, recargar } = usarApi('/config')
  return <main><h1>Configuración</h1>
    <Solapas base="/config" actual={sub} opciones={[['', 'Comercio y facturación'], ['cajas', 'Cajas'], ['cobros', 'Medios de pago'], ['usuarios', 'Usuarios'], ['importar', 'Importar planillas']]} />
    {sub === 'usuarios' ? <Usuarios yo={yo} /> : sub === 'importar' ? <Importar /> : !datos ? <Cargando error={error} /> : sub === 'cajas' ? <Cajas d={datos} recargar={recargar} /> : sub === 'cobros' ? <Cobros d={datos} recargar={recargar} comercio_id={yo.comercio.id} /> : <Comercio d={datos} listo={async () => { await recargar(); await alCambiar() }} />}</main>
}

const CLAVES = ['nombre', 'razon_social', 'cuit', 'condicion_iva', 'domicilio', 'ingresos_brutos', 'telefono', 'ancho_ticket', 'comparte_catalogo', 'ambiente_fiscal', 'proveedor_fiscal', 'tope_consumidor_final']
function Comercio({ d, listo }: { d: Fila; listo: () => Promise<void> }) {
  const [f, poner] = useState<Fila>(() => ({ ...Object.fromEntries(CLAVES.map((k) => [k, d.comercio[k]])), comparte_catalogo: !!d.comercio.comparte_catalogo }))
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: unknown) => poner({ ...f, [k]: v })
  return <form className="columnas" onSubmit={(e) => { e.preventDefault(); void correr(async () => { await api('PUT', '/config/comercio', f); aviso('Datos guardados.'); await listo() }) }}>
    <section className="panel formulario"><h2>Datos del comercio</h2><Texto etiqueta="Nombre de fantasía" valor={f.nombre} cambiar={c('nombre')} requerido /><Texto etiqueta="Razón social" valor={f.razon_social} cambiar={c('razon_social')} requerido />
      <div className="par"><Texto etiqueta="CUIT" valor={f.cuit} cambiar={c('cuit')} requerido /><Elegir etiqueta="Condición frente al IVA" valor={f.condicion_iva} cambiar={c('condicion_iva')} opciones={condiciones} /></div>
      <Texto etiqueta="Domicilio comercial" valor={f.domicilio} cambiar={c('domicilio')} /><div className="par"><Texto etiqueta="Ingresos brutos" valor={f.ingresos_brutos} cambiar={c('ingresos_brutos')} /><Texto etiqueta="Teléfono" valor={f.telefono} cambiar={c('telefono')} /></div>
      <Elegir etiqueta="Ancho del ticket" valor={String(f.ancho_ticket)} cambiar={(v) => c('ancho_ticket')(Number(v))} opciones={[['80', '80 mm'], ['58', '58 mm']]} /></section>
    <section className="panel formulario"><h2>Facturación electrónica</h2>
      <Elegir etiqueta="Proveedor de facturación" valor={f.proveedor_fiscal} cambiar={c('proveedor_fiscal')} opciones={d.proveedores_fiscales.map((p: Fila) => [p.nombre, p.nombre === 'simulado' ? 'Simulado (solo pruebas)' : p.nombre])} />
      <Elegir etiqueta="Ambiente" valor={f.ambiente_fiscal} cambiar={c('ambiente_fiscal')} opciones={[['homologacion', 'Homologación (pruebas)'], ['produccion', 'Producción']]} ayuda="En homologación los comprobantes no tienen validez fiscal." />
      <CampoNumero etiqueta="Pedir DNI o CUIT desde" valor={f.tope_consumidor_final} cambiar={(n) => c('tope_consumidor_final')(n ?? 0)} ayuda="Confirmá el monto vigente con tu contador." />
      <h2>Catálogo compartido</h2><Tilde etiqueta="Participar" valor={f.comparte_catalogo} cambiar={c('comparte_catalogo')} ayuda="Otros comercios ven el nombre, la marca y la categoría de tus productos con código de barras, y cómo se emparejan las listas de tus proveedores. Nunca se comparten costos, precios, stock ni ventas. A cambio, los tuyos se completan solos." />
      <button className="principal" disabled={ocupado}>Guardar cambios</button></section></form>
}

function Cajas({ d, recargar }: { d: Fila; recargar: () => Promise<void> }) {
  const [f, poner] = useState<Fila | null>(null), [terms, ponerTerms] = useState<Fila[] | null>(null)
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: unknown) => poner({ ...f, [k]: v })
  return <section className="panel"><header><h2>Cajas</h2><button type="button" className="principal" onClick={() => poner({ nombre: `Caja ${d.cajas.length + 1}`, punto_venta: Math.max(0, ...d.cajas.map((x: Fila) => x.punto_venta)) + 1, terminal_point: '', pos_qr: '', activa: true })}>Agregar caja</button></header>
    <Tabla filas={d.cajas as Fila[]} cabeza={<><th>Caja</th><th className="d">Punto de venta</th><th>Terminal Point</th><th>QR</th></>} fila={(x) => <tr key={x.id} className={x.activa ? '' : 'apagada'}><td><button type="button" className="enlace" onClick={() => poner({ ...x, activa: !!x.activa, terminal_point: x.terminal_point ?? '', pos_qr: x.pos_qr ?? '' })}>{x.nombre}</button></td><td className="d">{x.punto_venta}</td><td>{x.terminal_point ?? 'Sin asignar'}</td><td>{x.pos_qr ?? 'Sin asignar'}</td></tr>} />
    {f && <Dialogo titulo={f.id ? f.nombre : 'Caja nueva'} cerrar={() => poner(null)}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { const { nombre, terminal_point, pos_qr, activa } = f; await api(f.id ? 'PUT' : 'POST', `/config/cajas${f.id ? `/${f.id}` : ''}`, { nombre, punto_venta: Number(f.punto_venta), terminal_point, pos_qr, activa }); poner(null); await recargar() }) }}>
      <Texto etiqueta="Nombre" valor={f.nombre} cambiar={c('nombre')} requerido foco /><Texto etiqueta="Punto de venta habilitado en ARCA" tipo="number" valor={String(f.punto_venta)} cambiar={c('punto_venta')} requerido />
      <Texto etiqueta="Terminal Point" valor={f.terminal_point} cambiar={c('terminal_point')} lista={terms?.map((t) => t.id)} ayuda="Ejemplo: NEWLAND_N950__N950NCB801293324" /><Texto etiqueta="Código de caja para el QR (external_pos_id)" valor={f.pos_qr} cambiar={c('pos_qr')} lista={terms?.map((t) => t.pos_qr).filter(Boolean)} />
      {d.mercadopago && <button type="button" onClick={() => void correr(async () => { const t = await api<Fila[]>('GET', '/config/mercadopago/terminales'); ponerTerms(t); aviso(t.length ? `${t.length} terminales encontradas. Elegilas en los campos.` : 'Tu cuenta no tiene terminales Point.') })}>Buscar mis terminales</button>}
      <Tilde etiqueta="Activa" valor={f.activa} cambiar={c('activa')} /><button className="principal" disabled={ocupado}>Guardar caja</button></form></Dialogo>}</section>
}

function Cobros({ d, recargar, comercio_id }: { d: Fila; recargar: () => Promise<void>; comercio_id: string }) {
  const [ms, poner] = useState<Fila[]>(d.medios.map((m: Fila) => ({ ...m, activo: !!m.activo })))
  const [token, ponerToken] = useState(''), [web, ponerWeb] = useState('')
  const [ocupado, correr] = usarAccion()
  const cambiar = (i: number, c: Fila) => poner(ms.map((m, k) => (k === i ? { ...m, ...c } : m)))
  return <div className="columnas"><section className="panel"><h2>Medios y recargos</h2><p>Un número positivo es recargo; uno negativo, descuento.</p>
    <Tabla filas={ms} cabeza={<><th>Medio</th><th>Activo</th><th className="d">Ajuste %</th></>} fila={(m, i) => <tr key={m.clave}><td>{MEDIOS[m.clave as Medio]}</td><td><input type="checkbox" aria-label={`Activar ${MEDIOS[m.clave as Medio]}`} checked={m.activo} disabled={m.clave === 'efectivo'} onChange={(e) => cambiar(i, { activo: e.target.checked })} /></td><td className="d">{m.clave !== 'cuenta_corriente' && <Numero aria-label="Ajuste" clase="porcentaje" valor={m.ajuste_bp} cambiar={(n) => cambiar(i, { ajuste_bp: n ?? 0 })} />}</td></tr>} />
    <div><button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => { await api('PUT', '/config/medios', ms); aviso('Medios de pago guardados.') })}>Guardar medios</button></div></section>
    <form className="panel formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { await api('PUT', '/config/mercadopago', { ...(token && { token }), ...(web && { webhook: web }) }); ponerToken(''); ponerWeb(''); aviso('Credenciales guardadas y cifradas.'); await recargar() }) }}>
      <h2>Mercado Pago</h2><p>{d.mercadopago ? <span className="marca-estado bien">Conectado</span> : 'Sin conectar: en homologación los cobros se simulan.'}</p>
      <Texto etiqueta="Access Token" tipo="password" valor={token} cambiar={ponerToken} completar="new-password" ayuda={d.mercadopago ? 'Dejalo vacío para no cambiarlo.' : 'Lo encontrás en Tus integraciones, en las credenciales de tu aplicación.'} />
      <Texto etiqueta="Clave secreta de notificaciones" tipo="password" valor={web} cambiar={ponerWeb} completar="new-password" ayuda={d.mercadopago_webhook ? 'Ya está cargada.' : 'Opcional: sin ella la caja igual consulta el pago cada 2 segundos.'} />
      <p><small>URL para configurar las notificaciones (evento Order):<br /><code style={{ overflowWrap: 'anywhere' }}>{location.origin}/api/webhooks/mercadopago/{comercio_id}</code></small></p>
      <button className="principal" disabled={ocupado || (!token && !web)}>Guardar credenciales</button></form></div>
}

function Usuarios({ yo }: { yo: Fila }) {
  const { datos, error, recargar } = usarApi<Fila[]>('/usuarios')
  const [f, poner] = useState<Fila | null>(null)
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: unknown) => poner({ ...f, [k]: v })
  return <section className="panel"><header><h2>Usuarios</h2><button type="button" className="principal" onClick={() => poner({ nombre: '', email: '', clave: '', rol: 'cajero', permisos: PERMISOS_POR_ROL.cajero, activo: true })}>Agregar usuario</button></header>
    {!datos ? <Cargando error={error} /> : <Tabla filas={datos} cabeza={<><th>Nombre</th><th>Rol</th><th>Estado</th></>} fila={(u) => <tr key={u.id} className={u.activo ? '' : 'apagada'}><td><button type="button" className="enlace" onClick={() => poner({ ...u, clave: '' })}>{u.nombre}</button><small>{u.email}</small></td><td>{ROLES[u.rol as Rol]}</td><td>{u.activo ? 'Activo' : 'Dado de baja'}</td></tr>} />}
    {f && <Dialogo titulo={f.id ? f.nombre : 'Usuario nuevo'} cerrar={() => poner(null)}><form className="formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => { const { id, email, clave, nombre, rol, permisos, activo } = f; await (id ? api('PATCH', `/usuarios/${id}`, { nombre, rol, permisos, activo, ...(clave && { clave }) }) : api('POST', '/usuarios', { nombre, email, clave, rol, permisos })); poner(null); await recargar() }) }}>
      <Texto etiqueta="Nombre" valor={f.nombre} cambiar={c('nombre')} requerido foco />{!f.id && <Texto etiqueta="Email" tipo="email" valor={f.email} cambiar={c('email')} requerido />}<Texto etiqueta={f.id ? 'Contraseña nueva (opcional)' : 'Contraseña'} tipo="password" valor={f.clave} cambiar={c('clave')} requerido={!f.id} completar="new-password" ayuda="Al menos 8 caracteres." />
      <Elegir etiqueta="Rol" valor={f.rol} cambiar={(v) => poner({ ...f, rol: v, permisos: PERMISOS_POR_ROL[v as Rol] })} opciones={Object.entries(ROLES)} />
      {f.rol !== 'dueno' && <fieldset className="formulario" style={{ border: 0, padding: 0, margin: 0 }}><legend><b>Permisos</b></legend>{(Object.entries(PERMISOS) as [Permiso, string][]).map(([k, t]) => <Tilde key={k} etiqueta={t} valor={f.permisos.includes(k)} cambiar={(v) => c('permisos')(v ? [...f.permisos, k] : f.permisos.filter((x: string) => x !== k))} />)}</fieldset>}
      {f.id && f.id !== yo.id && <Tilde etiqueta="Activo" valor={f.activo} cambiar={c('activo')} />}<button className="principal" disabled={ocupado}>Guardar usuario</button></form></Dialogo>}</section>
}

function Importar() {
  const [tipo, ponerTipo] = useState('productos'), [a, ponerA] = useState<Fila | null>(null), [mapeo, ponerMapeo] = useState<Record<string, number | null>>({}), [r, ponerR] = useState<Fila | null>(null)
  const [ocupado, correr] = usarAccion()
  useEffect(() => { ponerA(null); ponerR(null) }, [tipo])
  const leer = (f: File) => correr(async () => { ponerR(null); const x = await api('POST', '/config/importar/analizar', { tipo, nombre: f.name, datos: await archivoBase64(f) }, 120_000); ponerA(x); ponerMapeo(x.mapeo) })
  return <><section className="panel formulario"><h2>Traé tus planillas</h2><p>Subí tu Excel (.xlsx) o CSV. Si lo volvés a subir, los productos que ya existen se actualizan.</p>
    <div className="par"><Elegir etiqueta="Qué vas a importar" valor={tipo} cambiar={ponerTipo} opciones={[['productos', 'Productos'], ['clientes', 'Clientes con saldo'], ['proveedores', 'Proveedores']]} /></div>
    <div><label className="boton">Elegir archivo<input type="file" hidden accept=".xlsx,.xls,.csv,.tsv" disabled={ocupado} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void leer(f) }} /></label></div></section>
    {a && <section className="panel formulario"><h2>Revisá las columnas ({a.filas} filas)</h2>
      <div className="par">{a.campos.map((k: Fila) => <Elegir key={k.clave} etiqueta={`${k.nombre}${k.obligatorio ? ' (obligatorio)' : ''}`} valor={mapeo[k.clave] == null ? '' : String(mapeo[k.clave])} cambiar={(v) => ponerMapeo({ ...mapeo, [k.clave]: v === '' ? null : Number(v) })} opciones={[['', 'No está'], ...a.columnas.map((t: string, i: number) => [String(i), t] as [string, string])]} />)}</div>
      <div className="tabla"><table><thead><tr>{a.columnas.map((t: string, i: number) => <th key={i}>{t}</th>)}</tr></thead><tbody>{a.muestra.map((f: unknown[], i: number) => <tr key={i}>{a.columnas.map((_: string, k: number) => <td key={k}>{String(f[k] ?? '')}</td>)}</tr>)}</tbody></table></div>
      <div><button type="button" className="principal" disabled={ocupado} onClick={() => void correr(async () => { ponerR(await api('POST', '/config/importar', { tipo, grilla: a.grilla, encabezado: a.encabezado, mapeo }, 180_000)); ponerA(null) })}>Importar {a.filas} filas</button></div></section>}
    {r && <section className="panel"><h2>Importación terminada</h2><div className="cifras"><div><b>{r.creados}</b><span>nuevos</span></div><div><b>{r.actualizados}</b><span>actualizados</span></div><div><b className={r.errores.length ? 'rojo' : ''}>{r.errores.length}</b><span>con error</span></div></div>{r.errores.length > 0 && <Tabla filas={r.errores as Fila[]} tanda={30} cabeza={<><th>Fila</th><th>Problema</th></>} fila={(e) => <tr key={e.fila}><td>{e.fila}</td><td>{e.error}</td></tr>} />}</section>}</>
}
