/** Emparejamiento de artículos de una lista con el catálogo del comercio. */
import type { Articulo } from './extraer.ts'

export interface ProductoIndice { id: string; nombre: string; barras: string[]; costo_reposicion: number }
export interface Recordado { producto_id: string; unidades_bulto: number }
export type EstadoItem = 'auto' | 'dudoso' | 'nuevo' | 'confirmado' | 'crear' | 'ignorado'
export interface Resultado {
  producto_id: string | null
  confianza: number
  metodo: 'barras' | 'recordado' | 'compartido' | 'nombre' | ''
  estado: EstadoItem
  candidatos: { id: string; confianza: number }[]
  unidades_bulto: number
}

const UNIDADES: [RegExp, string, number][] = [
  [/^(kgs?|kilos?|k)$/, 'g', 1000], [/^(grs?|g|gramos?)$/, 'g', 1],
  [/^(lts?|l|litros?)$/, 'ml', 1000], [/^(ml|cc|cm3)$/, 'ml', 1],
  [/^(mts?|metros?)$/, 'mm', 1000], [/^cms?$/, 'mm', 10], [/^mm$/, 'mm', 1],
  [/^(un?|uni|unid|unidades|u)$/, 'u', 1],
]
const VACIAS = new Set(['de', 'la', 'el', 'con', 'en', 'para', 'x', 'por', 'y', 'a', 'los', 'las', 'del', 'un'])

export interface Huella { palabras: string[]; medidas: string[] }

/** "Yerba Playadito x 1 Kg." → palabras [yerba, playadito], medidas [1000g] */
export function huella(nombre: string): Huella {
  const t = nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/(\d)[.,](\d)/g, '$1_$2').replace(/[^a-z0-9_]+/g, ' ')
    .replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').trim()
  const partes = t.split(/\s+/)
  const palabras: string[] = []
  const medidas: string[] = []
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i]!
    if (/^[\d_]+$/.test(p)) {
      const n = Number(p.replace('_', '.'))
      const u = UNIDADES.find(([r]) => r.test(partes[i + 1] ?? ''))
      if (u) i++
      if (Number.isFinite(n)) medidas.push(`${Math.round(n * (u?.[2] ?? 1) * 1000) / 1000}${u?.[1] ?? ''}`)
    } else if (p.length > 1 && !VACIAS.has(p)) palabras.push(p.length > 4 ? p.replace(/(es|s)$/, '') : p)
  }
  return { palabras: [...new Set(palabras)], medidas: [...new Set(medidas)].sort() }
}

function parecidas(a: string, b: string): number {
  if (a === b) return 1
  const [c, l] = a.length < b.length ? [a, b] : [b, a]
  // Abreviaturas típicas de listas: "gall" por "galletitas", "choc" por "chocolate".
  if (c.length >= 3 && l.startsWith(c)) return 0.85
  if (c.length < 5 || l.length - c.length > 1) return 0
  let i = 0
  while (i < c.length && c[i] === l[i]) i++
  const resto = c.length === l.length ? c.slice(i + 1) === l.slice(i + 1) : c.slice(i) === l.slice(i + 1)
  return resto ? 0.85 : 0
}

/** Similitud 0..1. Si las medidas no coinciden (500 g contra 1 kg) nunca llega a ser automática. */
export function similitud(a: Huella, b: Huella): number {
  if (!a.palabras.length || !b.palabras.length) return 0
  const lado = (x: string[], y: string[]) => x.reduce((s, p) => s + Math.max(0, ...y.map((q) => parecidas(p, q))), 0)
  const s = (lado(a.palabras, b.palabras) + lado(b.palabras, a.palabras)) / (a.palabras.length + b.palabras.length)
  const iguales = a.medidas.length === b.medidas.length && a.medidas.every((m) => b.medidas.includes(m))
  if (iguales) return s
  const compatibles = !a.medidas.length || !b.medidas.length || a.medidas.some((m) => b.medidas.includes(m))
  return Math.min(s * (compatibles ? 0.9 : 0.65), compatibles ? 0.88 : 0.6)
}

export const AUTOMATICO = 0.92
const DUDOSO = 0.5
const VENTAJA = 0.06

export function clavesDe(a: { codigo: string | null; nombre: string }): string[] {
  const h = huella(a.nombre)
  const porNombre = `n:${[...h.palabras].sort().join(' ')}|${h.medidas.join(' ')}`
  return a.codigo ? [`c:${a.codigo.trim().toLowerCase()}`, porNombre] : [porNombre]
}

export class Emparejador {
  private porBarras = new Map<string, string>()
  private huellas = new Map<string, Huella>()
  private porPrefijo = new Map<string, Set<string>>()
  private recordados: Map<string, Recordado>
  private compartidos: Map<string, string[]>

  constructor(productos: ProductoIndice[], recordados: Map<string, Recordado>, compartidos: Map<string, string[]> = new Map()) {
    this.recordados = recordados
    this.compartidos = compartidos
    for (const p of productos) {
      for (const b of p.barras) this.porBarras.set(b, p.id)
      const h = huella(p.nombre)
      this.huellas.set(p.id, h)
      for (const w of h.palabras) {
        const k = w.slice(0, 3)
        if (!this.porPrefijo.has(k)) this.porPrefijo.set(k, new Set())
        this.porPrefijo.get(k)!.add(p.id)
      }
    }
  }

  buscar(a: Articulo): Resultado {
    const cierto = (id: string, metodo: Resultado['metodo'], unidades = 1): Resultado =>
      ({ producto_id: id, confianza: 100, metodo, estado: 'auto', candidatos: [], unidades_bulto: unidades })

    for (const k of clavesDe(a)) {
      const r = this.recordados.get(k)
      if (r && this.huellas.has(r.producto_id)) return cierto(r.producto_id, 'recordado', r.unidades_bulto)
    }
    const porBarras = a.barras && this.porBarras.get(a.barras)
    if (porBarras) return cierto(porBarras, 'barras')
    for (const k of clavesDe(a)) {
      for (const b of this.compartidos.get(k) ?? []) {
        const id = this.porBarras.get(b)
        if (id) return { ...cierto(id, 'compartido'), confianza: 95 }
      }
    }

    const h = huella(a.nombre)
    const posibles = new Set<string>()
    for (const w of h.palabras) for (const id of this.porPrefijo.get(w.slice(0, 3)) ?? []) posibles.add(id)
    const puntos = [...posibles].map((id) => ({ id, s: similitud(h, this.huellas.get(id)!) }))
      .filter((x) => x.s >= DUDOSO).sort((x, y) => y.s - x.s).slice(0, 5)
    const candidatos = puntos.map((x) => ({ id: x.id, confianza: Math.round(x.s * 100) }))
    const [uno, dos] = puntos
    if (!uno) return { producto_id: null, confianza: 0, metodo: '', estado: 'nuevo', candidatos, unidades_bulto: 1 }
    const claro = uno.s >= AUTOMATICO && (!dos || uno.s - dos.s >= VENTAJA)
    return { producto_id: uno.id, confianza: Math.round(uno.s * 100), metodo: 'nombre', estado: claro ? 'auto' : 'dudoso', candidatos, unidades_bulto: 1 }
  }
}

/**
 * Unidades por bulto que sugiere el nombre ("ALFAJOR X 24"), solo si explican el salto de costo.
 * "x 500 gr" es el tamaño del producto, no un bulto.
 */
export function bultoSugerido(nombre: string, costoNuevo: number, costoActual: number): number {
  if (costoActual <= 0 || costoNuevo / costoActual < 2) return 1
  for (const m of nombre.matchAll(/(?:\bx|\bpack|\bcaja|\bbulto)\s*(?:de\s*)?(\d{1,3})(?![\d.,]*\s*(?:g|gr|grs|kg|k|ml|cc|l|lt|lts|cm|mm|m)\b)(?!\d)/gi)) {
    const n = Number(m[1]), porUnidad = costoNuevo / n / costoActual
    if (n > 1 && porUnidad > 0.6 && porUnidad < 2) return n
  }
  return 1
}

/** Un salto de costo muy grande casi siempre es un bulto cargado como unidad, o un mal emparejamiento. */
export function saltoSospechoso(costoNuevo: number, costoActual: number, bulto = 1): string | null {
  if (costoActual <= 0) return null
  const r = costoNuevo / costoActual
  if (r >= 2) {
    const n = bulto > 1 ? bulto : Math.abs(r - Math.round(r)) < 0.02 && r > 2.5 ? Math.round(r) : 0
    return `El costo es ${r.toLocaleString('es-AR', { maximumFractionDigits: 1 })} veces el actual. ¿Viene por bulto${n ? ` de ${n}` : ''}?`
  }
  if (r <= 0.6) return `El costo baja ${Math.round((1 - r) * 100)} %. Revisá que sea el mismo artículo.`
  return null
}
