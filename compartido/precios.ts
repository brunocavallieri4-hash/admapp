import { aplicarBp } from './dinero.ts'

export type Redondeo = 'ninguno' | '10' | '50' | '100' | '9'
export type Ambito = 'general' | 'categoria' | 'marca' | 'proveedor'

export interface Regla {
  ambito: Ambito
  valor: string
  margen_bp: number
  redondeo: Redondeo
  /** Suba máxima por remarcación. null = sin tope. */
  tope_bp: number | null
}

export interface ProductoParaRegla {
  categoria: string | null
  marca: string | null
  proveedor_id: string | null
  /** Margen propio del producto; si existe, gana sobre el de la regla. */
  margen_bp: number | null
}

export const REGLA_POR_DEFECTO: Regla = { ambito: 'general', valor: '', margen_bp: 4000, redondeo: '10', tope_bp: null }

/** La regla más específica gana: marca, después categoría, después proveedor, después la general. */
export function elegirRegla(p: ProductoParaRegla, reglas: Regla[]): Regla {
  const igual = (a: string | null, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase()
  const regla =
    reglas.find((r) => r.ambito === 'marca' && igual(p.marca, r.valor)) ??
    reglas.find((r) => r.ambito === 'categoria' && igual(p.categoria, r.valor)) ??
    reglas.find((r) => r.ambito === 'proveedor' && igual(p.proveedor_id, r.valor)) ??
    reglas.find((r) => r.ambito === 'general') ??
    REGLA_POR_DEFECTO
  return p.margen_bp === null ? regla : { ...regla, margen_bp: p.margen_bp }
}

/** Redondea siempre hacia arriba, para no comerse el margen. `abajo` se usa solo para respetar el tope. */
export function redondear(centavos: number, modo: Redondeo, abajo = false): number {
  if (modo === 'ninguno') return Math.round(centavos)
  const f = abajo ? Math.floor : Math.ceil
  if (modo === '9') {
    // Pesos enteros terminados en 9: 1.239, 1.249…
    const r = f((centavos - 900) / 1000) * 1000 + 900
    return abajo ? Math.max(r, 0) : Math.max(r, 900)
  }
  const paso = Number(modo) * 100
  const r = f(centavos / paso) * paso
  return r
}

export interface ResultadoPrecio {
  precio: number
  /** Precio al que se llegaría sin el tope de suba. */
  objetivo: number
  topeado: boolean
  /** Aun con el precio nuevo queda debajo del costo de reposición. */
  bajo_costo: boolean
}

export function calcularPrecio(costo: number, precioActual: number, regla: Regla): ResultadoPrecio {
  const objetivo = redondear(costo + aplicarBp(costo, regla.margen_bp), regla.redondeo)
  let precio = objetivo
  let topeado = false
  if (regla.tope_bp !== null && precioActual > 0) {
    const maximo = precioActual + aplicarBp(precioActual, regla.tope_bp)
    if (objetivo > maximo) {
      topeado = true
      precio = Math.max(precioActual, redondear(maximo, regla.redondeo, true))
    }
  }
  return { precio, objetivo, topeado, bajo_costo: precio < costo }
}

/** Margen sobre el costo, en puntos básicos. null si no hay costo cargado. */
export function margenBp(precio: number, costo: number): number | null {
  return costo > 0 ? Math.round(((precio - costo) * 10000) / costo) : null
}

/** Pasa el costo como viene en la lista al costo final de una unidad de venta, con IVA. */
export function costoDeLista(
  costo: number,
  o: { sin_iva: boolean; iva_bp: number; bonificacion_bp: number; unidades_bulto: number },
): number {
  const bonificado = costo * (1 - o.bonificacion_bp / 10000)
  const conIva = o.sin_iva ? bonificado * (1 + o.iva_bp / 10000) : bonificado
  return Math.round(conIva / Math.max(1, o.unidades_bulto))
}
