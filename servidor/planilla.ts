/** Lectura y escritura mínima de .xlsx y lectura de CSV, sin dependencias pesadas. */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { ErrorNegocio } from './base.ts'

export type Celda = string | number | null
export type Grilla = Celda[][]

const MAX_DESCOMPRIMIDO = 150 * 1024 * 1024
const MAX_FILAS = 50_000
const MAX_COLUMNAS = 100

function desescapar(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') {
      const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }
    return ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!
  })
}
const atributo = (tag: string, nombre: string) => tag.match(new RegExp(`(?:^|\\s)${nombre}="([^"]*)"`))?.[1]
function textos(xml: string): string {
  const limpio = xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')
  return [...limpio.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => desescapar(m[1]!)).join('')
}
function columna(ref: string): number {
  let n = 0
  for (const c of ref.match(/^[A-Z]+/)?.[0] ?? 'A') n = n * 26 + c.charCodeAt(0) - 64
  return n - 1
}

/** Devuelve la hoja con más filas: las listas suelen traer una carátula primero. */
export function leerXlsx(datos: Uint8Array): Grilla {
  if (datos[0] === 0xd0 && datos[1] === 0xcf) {
    throw new ErrorNegocio('Es un Excel viejo (.xls). Abrilo, elegí "Guardar como" y guardalo en formato .xlsx o CSV.')
  }
  let total = 0
  let zip: Record<string, Uint8Array>
  try {
    zip = unzipSync(datos, {
      filter: (f) => {
        if (!/(sharedStrings|worksheets\/[^/]+)\.xml$/.test(f.name)) return false
        total += f.originalSize
        if (total > MAX_DESCOMPRIMIDO) throw new ErrorNegocio('La planilla es demasiado grande. Dividila en partes.')
        return true
      },
    })
  } catch (e) {
    if (e instanceof ErrorNegocio) throw e
    throw new ErrorNegocio('No se pudo abrir la planilla: el archivo está dañado o tiene contraseña.')
  }
  const nombreTextos = Object.keys(zip).find((n) => n.endsWith('sharedStrings.xml'))
  const compartidos = nombreTextos
    ? [...strFromU8(zip[nombreTextos]!).matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => textos(m[1] ?? ''))
    : []
  const hojas = Object.keys(zip).filter((n) => /worksheets\/[^/]+\.xml$/.test(n)).sort()
  let mejor: Grilla = []
  for (const h of hojas) {
    const g: Grilla = []
    for (const fila of strFromU8(zip[h]!).matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const celdas: Celda[] = []
      let siguiente = 0
      for (const c of fila[1]!.matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const tag = c[1] ?? ''
        const ref = atributo(tag, 'r')
        const col = ref ? columna(ref) : siguiente
        siguiente = col + 1
        if (col >= MAX_COLUMNAS || c[2] === undefined) continue
        const tipo = atributo(tag, 't')
        const v = c[2].match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1]
        let valor: Celda = null
        if (tipo === 's') valor = compartidos[Number(v)] ?? null
        else if (tipo === 'inlineStr') valor = textos(c[2])
        else if (tipo === 'e') valor = null
        else if (tipo === 'str') valor = v === undefined ? null : desescapar(v)
        else if (v !== undefined) valor = Number.isFinite(Number(v)) ? Number(v) : desescapar(v)
        while (celdas.length < col) celdas.push(null)
        celdas[col] = typeof valor === 'string' ? valor.trim() || null : valor
      }
      if (celdas.some((x) => x !== null)) g.push(celdas)
      if (g.length > MAX_FILAS) throw new ErrorNegocio('La planilla tiene más de 50.000 filas. Dividila en partes.')
    }
    if (g.length > mejor.length) mejor = g
  }
  return mejor
}

export function decodificar(datos: Uint8Array): string {
  if (datos[0] === 0xff && datos[1] === 0xfe) return new TextDecoder('utf-16le').decode(datos)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(datos) } catch { return new TextDecoder('windows-1252').decode(datos) }
}

export function leerCsv(texto: string): Grilla {
  const t = texto.replace(/^﻿/, '')
  const muestra = t.split(/\r?\n/).slice(0, 20).join('\n').replace(/"[^"]*"/g, '')
  const sep = [';', '\t', ',', '|'].map((s) => ({ s, n: muestra.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s
  const g: Grilla = []
  let fila: Celda[] = [], campo = '', comillas = false
  const cerrarFila = () => {
    fila.push(campo.trim() || null); campo = ''
    if (fila.some((x) => x !== null)) g.push(fila)
    fila = []
    if (g.length > MAX_FILAS) throw new ErrorNegocio('El archivo tiene más de 50.000 filas. Dividilo en partes.')
  }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (comillas) {
      if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++ } else comillas = false } else campo += c
    } else if (c === '"' && !campo.trim()) { comillas = true; campo = '' }
    else if (c === sep) { fila.push(campo.trim() || null); campo = '' }
    else if (c === '\n') cerrarFila()
    else if (c !== '\r') campo += c
  }
  if (campo || fila.length) cerrarFila()
  return g
}

export function leerGrilla(nombre: string, datos: Uint8Array): Grilla {
  const esZip = datos[0] === 0x50 && datos[1] === 0x4b
  if (esZip || /\.xlsx?$/i.test(nombre)) return leerXlsx(datos)
  return leerCsv(decodificar(datos))
}

const escapar = (t: string) =>
  // eslint-disable-next-line no-control-regex
  t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface Hoja { nombre: string; filas: Grilla }

/** El texto se escribe siempre como inlineStr, así que una celda que empieza con "=" nunca es una fórmula. */
export function escribirXlsx(hojas: Hoja[]): Uint8Array {
  const letra = (i: number): string => (i < 26 ? '' : letra(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26))
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const archivos: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`${cab}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8(`${cab}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${cab}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${hojas.map((h, i) => `<sheet name="${escapar(h.nombre.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${cab}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`${cab}<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`),
  }
  hojas.forEach((h, i) => {
    const anchos = (h.filas[0] ?? []).map((_, c) => Math.min(50, Math.max(10, ...h.filas.slice(0, 200).map((f) => String(f[c] ?? '').length + 2))))
    const cols = anchos.length ? `<cols>${anchos.map((a, c) => `<col min="${c + 1}" max="${c + 1}" width="${a}" customWidth="1"/>`).join('')}</cols>` : ''
    const filas = h.filas.map((f, r) => `<row r="${r + 1}">${f.map((v, c) => {
      if (v === null || v === undefined) return ''
      const s = r === 0 ? ' s="1"' : ''
      const ref = `${letra(c)}${r + 1}`
      return typeof v === 'number' ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapar(v)}</t></is></c>`
    }).join('')}</row>`).join('')
    archivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`${cab}<worksheet xmlns="${ns}">${cols}<sheetData>${filas}</sheetData></worksheet>`)
  })
  return zipSync(archivos)
}
