# PRD – SaaS de gestión para comercios minoristas (Argentina)

## Overview
Sistema SaaS multi-comercio de punto de venta y gestión para retail general en Argentina (almacenes, kioscos, ferreterías, librerías, bazares, dietéticas). Reemplaza las planillas de Excel con una caja rápida que funciona sin internet, stock trazable, cuenta corriente y facturación electrónica, y compite con **precios en piloto automático**: el comercio sube la lista del proveedor como le llegue y en 5 minutos tiene los precios actualizados, sabe qué vendía a pérdida y tiene las etiquetas nuevas impresas.

## Goals
- ⚡ Remarcar una lista de proveedor (subirla, revisar, aplicar precios e imprimir etiquetas) en 5 minutos. [Pendiente: plazo y % de listas que deben cumplirlo]
- 💸 Reducir la cantidad de productos que se venden por debajo del costo de reposición. [Pendiente: meta numérica y plazo]
- 🤖 Emparejar automáticamente con el catálogo la mayor parte de los artículos de cada lista, para que el dueño solo confirme los dudosos. [Pendiente: % objetivo]
- 💰 Mostrar cada semana la plata salvada (productos debajo del costo y margen recuperado) como argumento de retención del abono. [Pendiente: meta de retención o churn]
- 🧾 Que el comercio no deje de vender: la caja opera y cobra aunque se corte internet o ARCA demore. [Pendiente: meta de disponibilidad / SLA]
- 🔍 Validar el diferencial antes de congelar el MVP: 10 entrevistas a dueños, 30 listas reales de proveedores y 5 a 10 planillas reales de comercios. [Pendiente: plazo]

## Users
| Role | Primary Needs |
| --- | --- |
| Dueño del comercio | Mantener los precios al día sin pasar horas remarcando, saber cuánto gana y qué vende a pérdida, controlar caja y stock aunque no esté en el local, cobrar el fiado |
| Encargado | Cargar mercadería, aplicar listas nuevas, imprimir etiquetas, autorizar descuentos y anulaciones, cerrar caja y hacer conteos |
| Cajero | Vender rápido con lector o búsqueda, cobrar con varios medios de pago, emitir el comprobante y abrir/cerrar su turno sin errores |
| Contador del comercio | Recibir libro IVA ventas/compras, listado de comprobantes y exportación a Excel sin pedírselos al cliente |
| Distribuidor / mayorista (etapa posterior) | Publicar su lista en la plataforma para que llegue sola a todos sus clientes |

## Problem
El comercio minorista es «tomador de listas»: no fija sus precios, los toma de proveedores que mandan listas nuevas cada semana (hasta dos veces por día en devaluaciones), cada uno en un formato distinto (Excel, PDF, foto, WhatsApp). Pasarlas a la planilla lleva horas, así que no llega a remarcar y vende por debajo del costo de reposición sin enterarse. Además, las planillas que usan hoy para stock, ventas, caja y fiado se cargan tarde, no coinciden con la realidad, no conectan con la factura y dejan diferencias de caja y saldos de clientes sin explicación. La competencia local está fragmentada (contables sin mostrador, ERPs pesados, POS que solo ofrecen actualización masiva por porcentaje) y ninguno pone la gestión de precios contra la inflación en el centro.

## Scope
Etiquetas: **MVP** = sin esto no se puede vender el producto · **v1** = primeros meses · **v2** = después.

- **Onboarding y cuenta (MVP):** alta de comercio (CUIT, razón social, condición frente al IVA, domicilio, ingresos brutos); asistente de conexión con ARCA (certificado, delegación, punto de venta) y modo homologación; importación desde Excel/CSV de productos, clientes con saldo y proveedores, con mapeo de columnas; 1 sucursal con varias cajas (multi-sucursal en v1).
- **Precios en piloto automático (MVP, eje de la propuesta):**
  - Lectura de listas de proveedor en Excel, CSV, PDF, foto o mensaje reenviado de WhatsApp; extracción con IA de artículo, código y costo.
  - Emparejamiento con el catálogo por código de barras, código de proveedor o nombre; el dueño confirma solo los dudosos.
  - Recálculo con reglas del dueño: margen objetivo por categoría, marca o proveedor; redondeo (a $10, a $50, terminado en 9); tope de suba por vez. Vista antes/después con impacto en el margen.
  - Alerta de venta a pérdida contra el costo de reposición actual, en un tablero y en la caja.
  - Actualización masiva por %, filtrando por proveedor, categoría o marca, con historial de precios.
  - Impresión solo de las etiquetas que cambiaron, ordenadas por góndola o categoría.
  - Reporte semanal de plata salvada.
  - Catálogo compartido de productos por código de barras y listas de distribuidores ya emparejadas reutilizables entre comercios.
- **Catálogo:** MVP: productos con código interno y varios códigos de barras, categoría, marca, proveedor, unidad (unidad/kg/litro, venta fraccionada), costo, margen, precio, alícuota de IVA, impuestos internos, stock mínimo. v1: múltiples listas de precios (minorista, mayorista, efectivo, tarjeta), promociones (2x1, % en segunda unidad, por cantidad), combos/kits, etiquetas de góndola con precio y código de barras. v2: variantes (talle/color), lotes y vencimientos.
- **Punto de venta / caja (MVP):** venta con lector de código de barras (HID), búsqueda por nombre, atajos de teclado y productos rápidos; descuentos por ítem y por total con permiso; múltiples medios de pago y vuelto; recargos/descuentos por medio de pago; factura A/B/C o ticket, impresión térmica 58/80 mm, envío por WhatsApp/email; devoluciones y anulaciones con nota de crédito; apertura y cierre por turno, retiros, ingresos y arqueo con diferencia; funcionamiento offline con sincronización. v1: venta por peso con balanza y etiqueta de peso/precio variable.
- **Cobros (MVP):** Mercado Pago Point vía API de Orders y QR dinámico de Mercado Pago con conciliación automática. [Pendiente: si el QR interoperable de Transferencias 3.0 entra en el MVP]. A evaluar: MODO, Ualá, Getnet, Payway/Prisma, transferencias a alias.
- **Facturación electrónica (MVP):** a través de un proveedor vía API detrás de una interfaz propia (`FiscalProvider`); el producto guarda los datos que el proveedor pide y muestra el estado de cada comprobante.
- **Stock:** MVP: movimientos trazables (venta, compra, ajuste, merma, devolución), stock actual, alertas de mínimo. v1: conteo físico con el celular como lector, multi-depósito, transferencias entre sucursales, sugerencia de reposición por rotación.
- **Compras y proveedores:** MVP: proveedores e ingreso de mercadería que actualiza stock y costo. v1: órdenes de compra, facturas de proveedor, cuenta corriente con proveedores.
- **Clientes y cuenta corriente:** MVP: clientes con CUIT/DNI y condición frente al IVA; venta en cuenta corriente («fiado») con límite de crédito, registro de pagos, saldo y resumen. v1: recordatorios de deuda por WhatsApp, puntos/fidelización simple.
- **Reportes:** MVP básico: ventas por día/hora/caja/vendedor/medio de pago, margen bruto por producto y categoría, ranking, stock valorizado a costo y a venta, productos sin movimiento; para el contador: libro IVA ventas/compras, listado de comprobantes, exportación a Excel. v1: reportes avanzados.
- **Usuarios y seguridad (MVP):** roles dueño, encargado y cajero; permisos finos (descuentos, anulaciones, ver costos, abrir cajón); auditoría de anulaciones, descuentos, cambios de precio y ajustes de stock.
- **Integraciones:** MVP: facturación electrónica (ARCA vía proveedor), Mercado Pago (Point + QR). v1: Tiendanube (stock y pedidos), WhatsApp (incluido el resumen diario para el dueño: «¿cuánto vendí hoy?»). v2: Mercado Libre, exportación a Xubio/Colppy/Tango, controladores fiscales, otros procesadores de pago, publicación de listas por parte de distribuidores.

**Non-goals:** competir en facturación electrónica (se delega en un proveedor), reemplazar el sistema contable (se exporta al contador), rubros con variantes complejas como indumentaria en el MVP, multi-sucursal en el MVP [Pendiente: confirmar], e-commerce propio.

## Key Flows
- **Remarcar con una lista nueva (flujo principal):** recibe la lista del proveedor → la sube o reenvía (Excel, PDF, foto, WhatsApp) → el sistema extrae artículos y costos → empareja con el catálogo → el dueño confirma los dudosos → aplica reglas de margen, redondeo y tope → revisa antes/después e impacto en margen → confirma → el sistema marca los productos que estaban a pérdida → imprime solo las etiquetas que cambiaron, por góndola.
- **Venta en caja:** escanea o busca productos → aplica descuento (si tiene permiso) → elige uno o varios medios de pago → cobra y da vuelto → el comprobante se pide en segundo plano → imprime ticket o lo envía por WhatsApp/email.
- **Cobro con Mercado Pago:** la caja crea la orden → la terminal Point la carga sola (o se muestra el QR) → el cliente paga → llega la notificación → el pago queda conciliado con la venta y el comprobante.
- **Venta sin internet:** se corta la conexión → la caja sigue vendiendo con catálogo, precios y clientes locales → las ventas quedan en cola → vuelve la conexión → sincroniza sin duplicar → se emiten o regularizan los comprobantes pendientes.
- **Alerta de venta a pérdida en caja:** el cajero escanea un producto cuyo precio está debajo del costo de reposición → la caja lo avisa → el dueño lo ve en el tablero y lo corrige.
- **Turno de caja:** el cajero abre con monto inicial → vende, registra retiros e ingresos → cierra → arqueo por medio de pago → el sistema muestra la diferencia con responsable.
- **Fiado:** venta a un cliente con cuenta corriente → valida límite de crédito → registra la deuda → el cliente paga después → se registra el pago y se actualiza el saldo → (v1) recordatorio por WhatsApp.
- **Onboarding:** alta del comercio → conexión fiscal en modo homologación → sube su Excel de productos, clientes con saldo y proveedores → mapea columnas → revisa la importación → primera venta de prueba → pasa a producción.
- **Ingreso de mercadería:** llega el pedido → carga la compra por proveedor → se actualizan stock y costo → si el costo cambió, sugiere recalcular el precio.
- **Devolución:** busca la venta → selecciona ítems → emite nota de crédito → devuelve el dinero por el medio correspondiente → stock vuelve con movimiento de devolución.
- **Cierre para el contador:** fin de mes → exporta libro IVA ventas/compras y listado de comprobantes → lo envía al contador.

## Requirements
**Funcionales**
- Lector de listas que acepte Excel, CSV, PDF, imagen y texto reenviado de WhatsApp, con extracción por IA de artículo, código y costo.
- Emparejamiento por código de barras, código del proveedor o nombre, con nivel de confianza y cola de confirmación para los casos dudosos; lo confirmado se recuerda para la próxima lista del mismo proveedor.
- Catálogo compartido entre comercios por código de barras, y emparejamientos de listas de un distribuidor reutilizables por otros comercios que le compran.
- Motor de reglas de precio: margen por categoría, marca o proveedor; redondeo configurable; tope de suba; fórmula costo × (1 + margen).
- Costo de reposición por producto, separado del costo histórico, para calcular la alerta de pérdida.
- Historial de precios con vigencia por producto y por lista de precios.
- Cola de etiquetas pendientes de impresión con los productos que cambiaron de precio, ordenable por góndola o categoría.
- Reporte semanal de plata salvada.
- Importación desde Excel/CSV con mapeo de columnas para productos, clientes con saldo y proveedores.
- Venta con varios medios de pago, recargos/descuentos por medio de pago y conciliación de cada pago electrónico con la venta y el comprobante.
- Integración con Mercado Pago Point mediante la API de Orders (no la API anterior de integraciones Point, que se está discontinuando) y QR dinámico.
- Emisión de factura A/B/C, ticket y nota de crédito a través del proveedor de facturación, con estados pendiente, autorizado, rechazado e informado.
- Stock modificable solo mediante movimientos (venta, compra, ajuste, conteo, merma, devolución) con referencia al documento de origen; nunca editando el número.
- Turnos de caja con responsable, retiros, ingresos y arqueo por medio de pago.
- Cuenta corriente de clientes con límite de crédito, pagos y resumen.
- Roles y permisos finos; auditoría de acciones sensibles.
- Reportes de ventas, margen, ranking, stock valorizado y exportaciones para el contador.

**Técnicos**
- Multi-tenant con aislamiento de datos por comercio; certificados fiscales cifrados por tenant.
- Offline-first en el POS: catálogo, precios, clientes y stock cacheados localmente; cola de ventas con sincronización idempotente y resolución de conflictos de stock. [Pendiente: PWA, escritorio o Android]
- Velocidad en caja: escanear y agregar un ítem debe sentirse instantáneo; el cobro no depende de la latencia de ARCA (CAE en segundo plano con timeout y fallback).
- La venta y el comprobante fiscal son entidades separadas: la venta existe aunque el CAE todavía no.
- Capa `FiscalProvider` para poder cambiar de proveedor de facturación sin tocar el producto; registro completo de cada request/response, reintentos, numeración sin huecos, alertas de rechazos y actualización de tablas de parámetros (tipos de documento, condiciones IVA, alícuotas).
- Hardware: impresoras térmicas ESC/POS (USB, red, Bluetooth), lectores de código de barras, cajón de dinero y balanzas con etiqueta; funcionar en PC Windows vieja, tablet Android y celular.
- Montos con precisión decimal adecuada, nunca floats.
- Backups, disponibilidad y soporte por WhatsApp. [Pendiente: SLA]
- Modelo de datos núcleo: Comercio, Sucursal, Caja (punto de venta CAE y CAEA, numeración local), Turno, Usuario/Rol/Permiso, Producto (1..n códigos de barras), Lista de precios/Precio con vigencia, Stock y Movimiento de stock, Cliente y Cuenta corriente, Proveedor y Compra, Venta (ítems, pagos 1..n, estado de sincronización), Comprobante fiscal, Pago electrónico, Auditoría.
- **UX de caja:** operable entero con teclado y lector, atajos para las acciones frecuentes, productos rápidos y avisos de pérdida visibles sin frenar la venta. [Pendiente: lineamientos visuales y de marca]

## Metrics
- Tiempo de remarcación por lista (desde que se sube hasta que se imprimen las etiquetas).
- % de productos debajo del costo de reposición, por comercio y por semana.
- % de emparejamiento automático por lista.
- Margen recuperado por semana (plata salvada) por comercio.
- Retención y churn mensual de comercios. [Pendiente: cómo se define un comercio activo]
- % de ventas hechas offline sincronizadas sin duplicados ni errores.
- % de comprobantes rechazados y tiempo hasta su autorización.
- Tiempo por ítem escaneado y por venta en caja.
- % de pagos electrónicos conciliados automáticamente.
- Avance de la validación: entrevistas hechas (de 10), listas reales recolectadas (de 30), planillas reales recolectadas (de 5 a 10).

## Open Questions
- **Facturación:** ¿integración directa con ARCA o proveedor vía API en el MVP? La investigación recomienda proveedor, pero el MVP incluye un «asistente de conexión con ARCA»; definir qué parte resuelve cada uno. ¿Qué proveedor (TusFacturasAPP, YoFacturo API, Afip SDK, Invopop)?
- **Plataforma del POS:** ¿PWA, escritorio (Electron/Tauri) o Android? Impacta offline e impresión.
- **Alcance del offline:** ¿solo vender y facturar en cola, o CAEA completo desde el MVP? Considerar que la RG 5852/2026 deja el CAEA solo para contingencia; validar con el proveedor y un contador.
- **Contribuyentes objetivo:** ¿responsables inscriptos y monotributistas desde el día uno?
- **Multi-sucursal:** ¿MVP o v1?
- **Medios de pago en el MVP:** ¿solo Mercado Pago o también QR interoperable? Verificar el tope de comisión vigente de Transferencias 3.0 (8 por mil al lanzamiento).
- **Controladores fiscales:** ¿hacen falta para los primeros clientes?
- **Rubros de entrada:** ¿cuáles 2 o 3 se validan primero (almacén, ferretería, kiosco…)? Cambia prioridades como venta por peso, variantes y listas mayoristas.
- **Modelo comercial:** ¿precio por local, por caja o por volumen? ¿Plan gratis? ¿Monto del abono y ajuste periódico por inflación? ¿Canales (contadores, distribuidores de hardware, Mercado Pago Partners)?
- **Inconsistencias de priorización a resolver:** la importación de listas de proveedor figura como MVP en «Precios en piloto automático» y como v1 en «Compras y proveedores»; la impresión de etiquetas que cambiaron es parte del diferencial (MVP) pero figura como v1 en Catálogo. Este PRD las toma como MVP.
- **Metas numéricas** de cada Goal (plazo, % de emparejamiento, reducción de productos a pérdida, retención, disponibilidad).
- **SLA y soporte:** horario, tiempos de respuesta y canal.
- **Catálogo compartido:** ¿qué datos de un comercio se comparten con otros (solo productos y emparejamientos, nunca costos ni ventas)? Definir consentimiento y términos.
- **IA de extracción:** ¿qué hacer con listas ilegibles o fotos de baja calidad? ¿Costo por lista procesado y si entra en el abono?
- **Resumen diario por WhatsApp para el dueño:** ¿MVP o v1?
- **Equipo, plazo y presupuesto** del MVP.

## Launch Checklist
[Pendiente: enlace o checklist de lanzamiento]

---

### Pendientes y supuestos
- **Incompletos:** metas numéricas y plazos de todos los Goals, plataforma del POS, proveedor de facturación, SLA, modelo y monto de precios, rubros de entrada, lineamientos visuales, equipo y plazo del MVP.
- **Supuestos:** la importación de listas y la impresión de etiquetas que cambiaron se tomaron como MVP porque forman parte del diferencial; la integración con ARCA se resuelve a través del proveedor de facturación; el distribuidor figura como usuario de una etapa posterior.
- **Huecos de coherencia:** el Goal de disponibilidad no tiene meta ni métrica de uptime definida; el flujo «Venta sin internet» depende de la decisión sobre CAEA y plataforma; la métrica de retención necesita definir qué es un comercio activo.
