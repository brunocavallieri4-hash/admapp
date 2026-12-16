/**
 * Convenciones numéricas de todo el sistema (nunca se guardan ni suman floats):
 *  - dinero: centavos enteros ($ 12,50 = 1250)
 *  - cantidades: milésimas enteras (1 unidad = 1000; 0,350 kg = 350)
 *  - porcentajes: puntos básicos (21 % = 2100)
 */

export const UNO = 1000

export function pesos(centavos: number, conDecimales?: boolean): string {
  const decimales = conDecimales ?? centavos % 100 !== 0
  const negativo = centavos < 0
  const abs = Math.abs(Math.round(centavos))
  const entero = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const texto = decimales ? `${entero},${String(abs % 100).padStart(2, '0')}` : entero
  return `${negativo ? '-' : ''}$ ${texto}`
}

export function porcentaje(bp: number): string {
  return `${(bp / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`
}

export function cantidadTexto(milis: number): string {
  return (milis / UNO).toLocaleString('es-AR', { maximumFractionDigits: 3 })
}

/**
 * Lee números como los escriben los proveedores: "$ 1.234,56", "1,234.56", "1.234", "12,5".
 * Un único punto seguido de exactamente tres dígitos se toma como separador de miles,
 * que es el uso argentino.
 */
export function leerNumero(valor: unknown): number | null {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null
  if (valor === null || valor === undefined) return null
  let t = String(valor).replace(/\s| /g, '').replace(/^(ARS|AR\$|\$)/i, '').replace(/(ARS|\$)$/i, '')
  let signo = 1
  if (/^-/.test(t)) { signo = -1; t = t.slice(1) }
  t = t.replace(/^\$/, '')
  if (!/^\d[\d.,]*$/.test(t)) return null
  t = t.replace(/[.,]+$/, '')
  const coma = t.lastIndexOf(',')
  const punto = t.lastIndexOf('.')
  if (coma >= 0 && punto >= 0) {
    const decimal = coma > punto ? ',' : '.'
    const miles = decimal === ',' ? '.' : ','
    t = t.split(miles).join('').replace(decimal, '.')
  } else if (coma >= 0 || punto >= 0) {
    const sep = coma >= 0 ? ',' : '.'
    const partes = t.split(sep)
    const sonMiles = partes.length > 2 || (sep === '.' && partes[1]!.length === 3 && partes[0] !== '0')
    t = sonMiles ? partes.join('') : partes.join('.')
  }
  const n = Number(t)
  return Number.isFinite(n) ? signo * n : null
}

export function aCentavos(valor: unknown): number | null {
  const n = leerNumero(valor)
  return n === null ? null : Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7))
}

export function aMilis(valor: unknown): number | null {
  const n = leerNumero(valor)
  return n === null ? null : Math.round(n * UNO)
}

export function aplicarBp(centavos: number, bp: number): number {
  return Math.round((centavos * bp) / 10000)
}

export function porCantidad(centavos: number, milis: number): number {
  return Math.round((centavos * milis) / UNO)
}

/** Reparte un total entero en proporción a los pesos, sin perder ni inventar centavos. */
export function prorratear(total: number, pesosRelativos: number[]): number[] {
  const suma = pesosRelativos.reduce((a, b) => a + b, 0)
  if (!pesosRelativos.length) return []
  if (suma === 0) return pesosRelativos.map((_, i) => (i === 0 ? total : 0))
  const exactos = pesosRelativos.map((p) => (total * p) / suma)
  const partes = exactos.map(Math.floor)
  let resto = total - partes.reduce((a, b) => a + b, 0)
  const orden = exactos.map((e, i) => ({ i, f: e - Math.floor(e) })).sort((a, b) => b.f - a.f || a.i - b.i)
  for (let k = 0; resto > 0; k++, resto--) partes[orden[k % orden.length]!.i]! += 1
  return partes
}

export function cuitValido(cuit: string): boolean {
  const d = cuit.replace(/\D/g, '')
  if (d.length !== 11) return false
  const pesosCuit = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const suma = pesosCuit.reduce((s, p, i) => s + p * Number(d[i]), 0)
  const resto = 11 - (suma % 11)
  const verificador = resto === 11 ? 0 : resto === 10 ? 9 : resto
  return verificador === Number(d[10])
}
