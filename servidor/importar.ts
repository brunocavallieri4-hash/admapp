/** Importación de las planillas del comercio: productos, clientes con saldo y proveedores. */
import { aCentavos, aMilis, leerNumero } from '../compartido/dinero.ts'
import { ahora, auditar, ErrorNegocio, nuevoId, type Contexto } from './base.ts'
import { crearProducto, moverStock, cambiarPrecio } from './productos.ts'
import type { Grilla } from './planilla.ts'

export type TipoImportacion = 'productos' | 'clientes' | 'proveedores'
interface Campo { clave: string; nombre: string; obligatorio?: boolean; patron: RegExp }
export const CAMPOS: Record<TipoImportacion, Campo[]> = {
  productos: [
    { clave: 'barras', nombre: 'Código de barras', patron: /barra|\bean\b/ }, { clave: 'codigo', nombre: 'Código interno', patron: /^(cod|sku|id\b|plu)/ },
    { clave: 'nombre', nombre: 'Nombre', obligatorio: true, patron: /nombre|descrip|producto|articulo|detalle/ }, { clave: 'categoria', nombre: 'Categoría', patron: /categ|rubro|familia/ },
    { clave: 'marca', nombre: 'Marca', patron: /marca/ }, { clave: 'proveedor', nombre: 'Proveedor', patron: /proveed/ }, { clave: 'gondola', nombre: 'Góndola', patron: /gondola|ubicac|estante/ },
    { clave: 'costo', nombre: 'Costo', patron: /costo|compra/ }, { clave: 'precio', nombre: 'Precio de venta', patron: /precio|venta|pvp/ },
    { clave: 'stock', nombre: 'Stock', patron: /^(stock|cantidad|existencia)(?!.*min)/ }, { clave: 'minimo', nombre: 'Stock mínimo', patron: /min/ },
    { clave: 'iva', nombre: 'IVA %', patron: /iva|alicuota/ }, { clave: 'unidad', nombre: 'Unidad', patron: /unidad|medida|^um$/ },
  ],
  clientes: [
    { clave: 'nombre', nombre: 'Nombre', obligatorio: true, patron: /nombre|cliente|razon/ }, { clave: 'documento', nombre: 'CUIT o DNI', patron: /cuit|dni|doc/ },
    { clave: 'telefono', nombre: 'Teléfono', patron: /tel|cel|whats/ }, { clave: 'email', nombre: 'Email', patron: /mail|correo/ }, { clave: 'domicilio', nombre: 'Domicilio', patron: /domic|direc/ },
    { clave: 'saldo', nombre: 'Saldo que debe', patron: /saldo|debe|deuda/ }, { clave: 'limite', nombre: 'Límite de crédito', patron: /limite|tope/ },
  ],
  proveedores: [
    { clave: 'nombre', nombre: 'Nombre', obligatorio: true, patron: /nombre|proveed|razon/ }, { clave: 'cuit', nombre: 'CUIT', patron: /cuit/ },
    { clave: 'telefono', nombre: 'Teléfono', patron: /tel|cel|whats/ }, { clave: 'email', nombre: 'Email', patron: /mail|correo/ },
  ],
}
const plano = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

export function analizar(tipo: TipoImportacion, g: Grilla) {
  if (!g.length) throw new ErrorNegocio('La planilla está vacía.')
  let encabezado = 0, mejor = -1
  for (let f = 0; f < Math.min(15, g.length); f++) {
    const n = CAMPOS[tipo].filter((c) => g[f]!.some((x) => c.patron.test(plano(x)))).length
    if (n > mejor) { mejor = n; encabezado = f }
  }
  const usadas = new Set<number>()
  const mapeo: Record<string, number | null> = {}
  for (const c of CAMPOS[tipo]) {
    const i = g[encabezado]!.findIndex((x, k) => !usadas.has(k) && c.patron.test(plano(x)))
    mapeo[c.clave] = i < 0 ? null : i
    if (i >= 0) usadas.add(i)
  }
  return { encabezado, columnas: g[encabezado]!.map((x, i) => String(x ?? `Columna ${i + 1}`)), mapeo, campos: CAMPOS[tipo].map(({ patron: _, ...c }) => c), filas: g.length - encabezado - 1, muestra: g.slice(encabezado + 1, encabezado + 6) }
}

/** Todo o nada por fila: las que tienen problemas se informan con su número y no frenan al resto. */
export function importar(ctx: Contexto, tipo: TipoImportacion, g: Grilla, encabezado: number, mapeo: Record<string, number | null>) {
  for (const c of CAMPOS[tipo]) if (c.obligatorio && mapeo[c.clave] == null) throw new ErrorNegocio(`Falta indicar la columna "${c.nombre}".`)
  const r = { creados: 0, actualizados: 0, errores: [] as { fila: number; error: string }[] }
  const { base, comercio_id } = ctx
  const proveedor = (nombre: string): string => {
    const p = base.uno('SELECT id FROM proveedor WHERE comercio_id = ? AND lower(nombre) = lower(?)', comercio_id, nombre)
    if (p) return p.id
    const id = nuevoId()
    base.insertar('proveedor', { id, comercio_id, nombre })
    return id
  }
  base.tx(() => {
    g.slice(encabezado + 1).forEach((fila, n) => {
      const v = (k: string) => { const i = mapeo[k]; const x = i == null ? null : fila[i]; return x === null || x === undefined ? '' : String(x).trim() }
      const crudo = (k: string) => { const i = mapeo[k]; return i == null ? null : fila[i] ?? null }
      const numero = (k: string, f: (x: unknown) => number | null, nombre: string) => {
        if (v(k) === '') return undefined
        const x = f(crudo(k))
        if (x === null) throw new ErrorNegocio(`${nombre} no es un número: "${v(k)}"`)
        return x
      }
      try {
        base.tx(() => {
          const nombre = v('nombre')
          if (!nombre) throw new ErrorNegocio('Falta el nombre.')
          if (tipo === 'productos') {
            const costo = numero('costo', aCentavos, 'El costo'), precio = numero('precio', aCentavos, 'El precio'), stock = numero('stock', aMilis, 'El stock'), minimo = numero('minimo', aMilis, 'El stock mínimo')
            if ((costo ?? 0) < 0 || (precio ?? 0) < 0) throw new ErrorNegocio('El costo y el precio no pueden ser negativos.')
            let iva = numero('iva', leerNumero, 'El IVA')
            if (iva !== undefined && iva > 0 && iva < 1) iva *= 100
            const iva_bp = iva === undefined ? undefined : Math.round(iva * 100)
            if (iva_bp !== undefined && ![0, 250, 500, 1050, 2100, 2700].includes(iva_bp)) throw new ErrorNegocio(`Alícuota de IVA desconocida: ${v('iva')}`)
            const barras = v('barras').split(/[\s,;/]+/).filter(Boolean)
            const u = plano(v('unidad'))
            const unidad = /^(kg|kilo)/.test(u) ? 'kg' as const : /^(l|lt|litro)/.test(u) ? 'litro' as const : 'unidad' as const
            const existe = (barras.length && base.uno('SELECT p.* FROM producto_barras b JOIN producto p ON p.id = b.producto_id WHERE b.comercio_id = ? AND b.barras = ?', comercio_id, barras[0]!))
              || (v('codigo') && base.uno('SELECT * FROM producto WHERE comercio_id = ? AND codigo = ?', comercio_id, v('codigo')))
            if (existe) {
              // Volver a subir la planilla actualiza en lugar de duplicar.
              if (costo !== undefined) { base.correr('UPDATE producto SET costo_reposicion = ? WHERE id = ?', costo, existe.id); existe.costo_reposicion = costo }
              if (precio !== undefined) cambiarPrecio(ctx, existe, precio, 'importación')
              if (stock !== undefined) moverStock(ctx, existe.id, 'conteo', stock - existe.stock, { nota: 'Importación' })
              r.actualizados++
            } else {
              crearProducto(ctx, { nombre, codigo: v('codigo') || undefined, barras, categoria: v('categoria'), marca: v('marca'), gondola: v('gondola'), proveedor_id: v('proveedor') ? proveedor(v('proveedor')) : null, costo, precio, iva_bp, unidad, stock_inicial: stock, stock_minimo: minimo }, 'importación')
              r.creados++
            }
          } else if (tipo === 'clientes') {
            const saldo = numero('saldo', aCentavos, 'El saldo') ?? 0, limite = numero('limite', aCentavos, 'El límite') ?? 0
            const documento = v('documento').replace(/\D/g, '')
            if (base.uno(`SELECT 1 FROM cliente WHERE comercio_id = ? AND ((? <> '' AND documento = ?) OR (? = '' AND lower(nombre) = lower(?)))`, comercio_id, documento, documento, documento, nombre)) throw new ErrorNegocio('El cliente ya existe.')
            const id = nuevoId()
            base.insertar('cliente', { id, comercio_id, nombre, documento, telefono: v('telefono'), email: v('email'), domicilio: v('domicilio'), cuenta_corriente: saldo !== 0 || limite > 0, limite: Math.max(limite, saldo, 0) })
            if (saldo) base.insertar('cuenta_mov', { comercio_id, cliente_id: id, tipo: 'saldo_inicial', monto: saldo, nota: 'Saldo importado', usuario_id: ctx.usuario_id, fecha: ahora() })
            r.creados++
          } else {
            if (base.uno('SELECT 1 FROM proveedor WHERE comercio_id = ? AND lower(nombre) = lower(?)', comercio_id, nombre)) throw new ErrorNegocio('El proveedor ya existe.')
            base.insertar('proveedor', { id: nuevoId(), comercio_id, nombre, cuit: v('cuit').replace(/\D/g, '') || null, telefono: v('telefono'), email: v('email') })
            r.creados++
          }
        })
      } catch (e) {
        if (!(e instanceof ErrorNegocio)) throw e
        r.errores.push({ fila: encabezado + n + 2, error: e.message })
      }
    })
    auditar(ctx, 'importacion', `Importación de ${tipo}: ${r.creados} nuevos, ${r.actualizados} actualizados, ${r.errores.length} con error`)
  })
  return r
}
