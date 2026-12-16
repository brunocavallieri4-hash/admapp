import { aplicarBp, porCantidad } from './dinero.ts'

export type Medio =
  | 'efectivo' | 'debito' | 'credito' | 'mercadopago_qr' | 'mercadopago_point' | 'transferencia' | 'cuenta_corriente'

export const MEDIOS: Record<Medio, string> = {
  efectivo: 'Efectivo',
  debito: 'Débito',
  credito: 'Crédito',
  mercadopago_qr: 'QR Mercado Pago',
  mercadopago_point: 'Point Mercado Pago',
  transferencia: 'Transferencia',
  cuenta_corriente: 'Cuenta corriente',
}

export type Permiso =
  | 'vender' | 'descuentos' | 'anular' | 'ver_costos' | 'abrir_cajon' | 'precios' | 'stock'
  | 'compras' | 'clientes' | 'reportes' | 'usuarios' | 'configurar'

export const PERMISOS: Record<Permiso, string> = {
  vender: 'Vender y operar la caja',
  descuentos: 'Hacer descuentos',
  anular: 'Devolver y anular ventas',
  ver_costos: 'Ver costos y márgenes',
  abrir_cajon: 'Retirar e ingresar dinero de la caja',
  precios: 'Cambiar precios y aplicar listas',
  stock: 'Ajustar stock y editar productos',
  compras: 'Cargar compras y proveedores',
  clientes: 'Editar clientes y límites de crédito',
  reportes: 'Ver reportes y exportar',
  usuarios: 'Administrar usuarios',
  configurar: 'Configurar el comercio',
}

export type Rol = 'dueno' | 'encargado' | 'cajero'
const todos = Object.keys(PERMISOS) as Permiso[]
export const PERMISOS_POR_ROL: Record<Rol, Permiso[]> = {
  dueno: todos,
  encargado: todos.filter((p) => p !== 'usuarios' && p !== 'configurar'),
  cajero: ['vender'],
}

export interface ItemCalculo { precio: number; cantidad: number; desc_bp: number }
/** `base` es la parte de la venta que cubre este pago, antes del recargo o descuento del medio. */
export interface PagoCalculo { medio: Medio; base: number; ajuste_bp: number }

export function netoItem(i: ItemCalculo): number {
  const bruto = porCantidad(i.precio, i.cantidad)
  return bruto - aplicarBp(bruto, i.desc_bp)
}

export function montoPago(p: PagoCalculo): number {
  return p.base + aplicarBp(p.base, p.ajuste_bp)
}

export function calcularVenta(items: ItemCalculo[], desc_bp: number, pagos: PagoCalculo[]) {
  const subtotal = items.reduce((s, i) => s + netoItem(i), 0)
  const descuento = aplicarBp(subtotal, desc_bp)
  const base = subtotal - descuento
  const cubierto = pagos.reduce((s, p) => s + p.base, 0)
  const ajuste = pagos.reduce((s, p) => s + montoPago(p) - p.base, 0)
  return { subtotal, descuento, base, ajuste, total: base + ajuste, falta: base - cubierto }
}

export type CondicionIva = 'responsable_inscripto' | 'monotributo' | 'exento' | 'consumidor_final'
export const CONDICIONES: Record<CondicionIva, string> = {
  responsable_inscripto: 'Responsable inscripto',
  monotributo: 'Monotributo',
  exento: 'Exento',
  consumidor_final: 'Consumidor final',
}

/** Letra del comprobante según quién emite y quién recibe. */
export function letraComprobante(emisor: CondicionIva, receptor: CondicionIva): 'A' | 'B' | 'C' {
  if (emisor !== 'responsable_inscripto') return 'C'
  return receptor === 'responsable_inscripto' || receptor === 'monotributo' ? 'A' : 'B'
}
