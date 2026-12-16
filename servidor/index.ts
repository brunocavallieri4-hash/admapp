import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { crearApp } from './app.ts'
import { Base, prepararCifrado } from './base.ts'
import { procesarCola } from './fiscal.ts'
import { recuperarListas } from './listas.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const datos = resolve(process.env.CARPETA_DATOS ?? 'datos')
mkdirSync(datos, { recursive: true })
prepararCifrado(datos)
const base = new Base(join(datos, 'comercios.db'))
recuperarListas(base)

const app = crearApp(base, (c) => (process.env.DETRAS_DE_PROXY === '1' && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || getConnInfo(c).remote.address || 'desconocida')
const web = resolve('web/dist')
if (existsSync(web)) {
  app.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable') })
  app.use('*', serveStatic({ root: './web/dist' }))
  const html = readFileSync(join(web, 'index.html'), 'utf8')
  app.get('*', (c) => (/\.\w+$/.test(c.req.path) ? c.notFound() : c.html(html)))
}

const puerto = Number(process.env.PORT ?? 3000)
const servidor = serve({ fetch: app.fetch, port: puerto }, () => console.log(`Remarca funcionando en http://localhost:${puerto}`))

const cola = setInterval(() => void procesarCola(base).catch((e) => console.error('Cola fiscal:', e)), 5000)
const respaldar = () => base.respaldar(join(datos, 'respaldos')).catch((e) => console.error('No se pudo hacer el respaldo:', e))
void respaldar()
const respaldo = setInterval(() => void respaldar(), 6 * 3600_000)

for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => {
  clearInterval(cola); clearInterval(respaldo)
  servidor.close(() => { base.cerrar(); process.exit(0) })
})
