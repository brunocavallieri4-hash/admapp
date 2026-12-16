import '@fontsource-variable/archivo/wdth.css'
import './estilos.css'
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CONDICIONES, type Permiso } from '../../compartido/venta.ts'
import { api, cuandoVence, SinConexion, type Fila } from './api.ts'
import { borrarDato, guardarDato, iniciarCola, leerDato, sincronizar, usarCola, usarConexion } from './local.ts'
import { Enlace, ir, usarRuta } from './navegar.tsx'
import { aviso, Avisos, Cargando, Elegir, Texto, usarAccion, Vacio } from './ui.tsx'
import { Caja } from './pantallas/Caja.tsx'
import { Config } from './pantallas/Config.tsx'
import { Clientes, Compras, Productos, Reportes, Tablero, Ventas } from './pantallas/Gestion.tsx'
import { Precios } from './pantallas/Precios.tsx'

const MENU: [string, string, Permiso][] = [['/', 'Hoy', 'reportes'], ['/caja', 'Caja', 'vender'], ['/precios', 'Precios', 'precios'], ['/productos', 'Productos', 'stock'], ['/compras', 'Compras', 'compras'], ['/clientes', 'Clientes', 'clientes'], ['/ventas', 'Ventas', 'vender'], ['/reportes', 'Reportes', 'reportes'], ['/config', 'Configuración', 'configurar']]

function App() {
  const [yo, poner] = useState<Fila | null | undefined>(undefined)
  const cargar = useCallback(async () => {
    try { const y = await api('GET', '/yo'); await guardarDato('yo', y); await iniciarCola(y.id); poner(y) } catch (e) {
      // Sin internet se sigue con el último usuario de este equipo.
      const g = e instanceof SinConexion ? await leerDato<Fila>('yo') : undefined
      if (g) await iniciarCola(g.id)
      poner(g ?? null)
    }
  }, [])
  useEffect(() => { cuandoVence(() => poner(null)); void cargar() }, [cargar])
  return <>{yo === undefined ? <Cargando /> : yo === null ? <Entrada listo={cargar} /> : <Marco yo={yo} cargar={cargar} salir={() => poner(null)} />}<Avisos /></>
}

function Marco({ yo, cargar, salir }: { yo: Fila; cargar: () => Promise<void>; salir: () => void }) {
  const ruta = usarRuta(), cola = usarCola(), enLinea = usarConexion()
  const [abierto, abrir] = useState(false)
  const [ocupado, correr] = usarAccion()
  const menu = MENU.filter(([, , p]) => yo.permisos.includes(p))
  const actual = menu.filter(([r]) => (r === '/' ? ruta === '/' : ruta.startsWith(r))).at(-1)
  useEffect(() => { abrir(false); if (!actual && menu[0] && ruta === '/') ir(menu[0][0]) }, [ruta])
  useEffect(() => { document.title = `${actual?.[1] ?? 'Remarca'} · ${yo.comercio.nombre}` }, [actual, yo])
  const cerrarSesion = () => correr(async () => {
    await sincronizar()
    if ((await new Promise<number>((r) => setTimeout(() => r(document.querySelectorAll('[data-pendientes]').length), 50))) > 0) throw new Error('Hay operaciones sin enviar. Esperá a tener internet o resolvelas desde la caja antes de salir.')
    await api('POST', '/salida', {})
    await borrarDato('yo')
    salir()
  })
  const r = actual?.[0]
  return <div className="app">
    <button type="button" className="abrir-menu" aria-expanded={abierto} onClick={() => abrir(!abierto)}>Menú</button>
    <nav className={`menu ${abierto ? 'abierto' : ''}`} aria-label="Principal">
      <span className="marca">Remarca</span><span className="local">{yo.comercio.nombre}</span>
      {menu.map(([a, t]) => <Enlace key={a} a={a} actual={a === r}>{t}{a === '/caja' && cola.length > 0 && <b>{cola.length}</b>}</Enlace>)}
      <div className="pie">{yo.comercio.ambiente_fiscal !== 'produccion' && <span>Modo de prueba: los comprobantes no tienen validez fiscal.</span>}<span><i className={`punto ${enLinea ? '' : 'no'}`} />{enLinea ? 'Conectado' : 'Sin internet'}</span><span>{yo.nombre}</span>{cola.length > 0 && <span data-pendientes>{cola.length} sin enviar</span>}<button type="button" disabled={ocupado} onClick={() => void cerrarSesion()}>Cerrar sesión</button></div>
    </nav>
    {r === '/' ? <Tablero yo={yo} /> : r === '/caja' ? <Caja yo={yo} /> : r === '/precios' ? <Precios yo={yo} ruta={ruta} /> : r === '/productos' ? <Productos yo={yo} /> : r === '/compras' ? <Compras ruta={ruta} /> : r === '/clientes' ? <Clientes yo={yo} /> : r === '/ventas' ? <Ventas yo={yo} ruta={ruta} /> : r === '/reportes' ? <Reportes yo={yo} ruta={ruta} /> : r === '/config' ? <Config yo={yo} ruta={ruta} alCambiar={cargar} /> : <main><Vacio titulo="Esta página no existe o no tenés permiso">{menu[0] && <Enlace a={menu[0][0]}>Ir a {menu[0][1]}</Enlace>}</Vacio></main>}
  </div>
}

function Entrada({ listo }: { listo: () => Promise<void> }) {
  const [alta, ponerAlta] = useState(location.pathname === '/registro')
  const [f, poner] = useState<Fila>({ nombre: '', razon_social: '', cuit: '', condicion_iva: 'responsable_inscripto', domicilio: '', ingresos_brutos: '', usuario: '', email: '', clave: '' })
  const [ocupado, correr] = usarAccion()
  const c = (k: string) => (v: string) => poner({ ...f, [k]: v })
  return <div className="entrada"><form className="panel formulario" onSubmit={(e) => { e.preventDefault(); void correr(async () => {
    await api('POST', alta ? '/registro' : '/ingreso', alta ? f : { email: f.email, clave: f.clave })
    if (alta) { ir('/config/importar'); aviso('Comercio creado. Empezá por importar tus productos.') } else if (location.pathname === '/registro') ir('/')
    await listo()
  }) }}>
    <span className="marca" style={{ justifySelf: 'start' }}>Remarca</span>
    <h1>{alta ? 'Creá tu comercio' : 'Ingresá a tu comercio'}</h1>
    {alta && <><Texto etiqueta="Nombre del comercio" valor={f.nombre} cambiar={c('nombre')} requerido foco /><Texto etiqueta="Razón social" valor={f.razon_social} cambiar={c('razon_social')} requerido />
      <div className="par"><Texto etiqueta="CUIT" valor={f.cuit} cambiar={c('cuit')} requerido /><Elegir etiqueta="Condición frente al IVA" valor={f.condicion_iva} cambiar={c('condicion_iva')} opciones={Object.entries(CONDICIONES).filter(([k]) => k !== 'consumidor_final')} /></div>
      <Texto etiqueta="Domicilio comercial" valor={f.domicilio} cambiar={c('domicilio')} /><Texto etiqueta="Ingresos brutos" valor={f.ingresos_brutos} cambiar={c('ingresos_brutos')} /><Texto etiqueta="Tu nombre" valor={f.usuario} cambiar={c('usuario')} requerido completar="name" /></>}
    <Texto etiqueta="Email" tipo="email" valor={f.email} cambiar={c('email')} requerido completar="username" /><Texto etiqueta="Contraseña" tipo="password" valor={f.clave} cambiar={c('clave')} requerido completar={alta ? 'new-password' : 'current-password'} ayuda={alta ? 'Al menos 8 caracteres.' : undefined} />
    <button className="principal" disabled={ocupado}>{alta ? 'Crear comercio' : 'Ingresar'}</button>
    <button type="button" className="enlace" onClick={() => ponerAlta(!alta)}>{alta ? 'Ya tengo cuenta' : 'Crear un comercio nuevo'}</button>
  </form></div>
}

if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
