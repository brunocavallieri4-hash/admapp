# Remarca

Punto de venta y gestión para comercios minoristas de Argentina. El comerciante sube la lista que le mandó el proveedor y el sistema lee los costos, los empareja con su catálogo, calcula los precios nuevos y deja listas las etiquetas que cambiaron.

Es el MVP descripto en el [PRD](docs/PRD.md). "Remarca" es un nombre provisorio.

> **Todavía no sirve para facturar de verdad.** No hay ningún proveedor de facturación electrónica conectado: los comprobantes son simulados y no tienen validez fiscal. Ver [Qué falta](#qué-falta-para-usarlo-en-un-comercio).

## Probarlo

Hace falta [Node.js](https://nodejs.org) 24 o superior.

```sh
npm install
npm run build
npm run demo     # opcional: crea un comercio ficticio con dos semanas de ventas
npm start        # http://localhost:3000
```

El usuario y la contraseña de la demo están al principio de [servidor/demo.ts](servidor/demo.ts). Son públicos: no corras `npm run demo` en un servidor accesible desde internet.

Para ver el flujo principal: **Precios → Distribuidora Norte → Elegir archivo** y subí [ejemplos/lista-distribuidora-norte.xlsx](ejemplos/lista-distribuidora-norte.xlsx). También podés pegar [ejemplos/lista-whatsapp.txt](ejemplos/lista-whatsapp.txt) con el proveedor Frescos del Litoral.

## Qué hace

- **Precios.** Listas en Excel, CSV, PDF, foto o texto de WhatsApp. Solo pide confirmar los artículos dudosos y recuerda lo que elegiste. Reglas de margen, redondeo y tope de suba por categoría, marca o proveedor. Vista de antes y después, aviso de productos que se venden a pérdida, actualización masiva, historial, etiquetas ordenadas por góndola e informe semanal de plata salvada.
- **Caja.** Se maneja con teclado y lector de códigos. Sigue vendiendo sin internet, incluso si se recarga la página, y envía todo al volver la conexión sin duplicar. Pagos combinados, recargos y descuentos por medio, cuenta corriente, devoluciones, turnos y arqueo.
- **Cobros.** QR y terminales Point de Mercado Pago (API de Orders). Sin credenciales, se simulan.
- **Comprobantes.** Facturas A, B y C y notas de crédito, con cola de reintentos que conserva el número.
- **Gestión.** Stock con movimientos que no se pueden editar, compras, proveedores, clientes, reportes, Excel para el contador, roles, permisos y auditoría.

## Configuración

Copiá `.env.example` como `.env`. Todo es opcional.

| Variable | Para qué |
| --- | --- |
| `PORT` | Puerto. Por defecto, 3000. |
| `CARPETA_DATOS` | Dónde se guardan la base, la clave de cifrado y los respaldos. Por defecto, `datos`. |
| `CLAVE_CIFRADO` | Clave para cifrar las credenciales de Mercado Pago. Si falta, se genera en `CARPETA_DATOS`. |
| `ANTHROPIC_API_KEY` | Lectura de fotos, PDF escaneados y mensajes desordenados con Claude. Excel, CSV y texto ordenado funcionan sin esto. Las listas leídas así se envían a Anthropic y cada una tiene costo. |
| `DETRAS_DE_PROXY` | `1` si hay un proxy propio adelante que agrega `X-Forwarded-For`. |

Las credenciales de Mercado Pago se cargan en **Configuración → Medios de pago**.

En producción tiene que servirse por HTTPS: sin eso el navegador no permite que la caja abra sin internet (salvo en `localhost`). La base se respalda cada 6 horas en `datos/respaldos`; copiá esa carpeta y `datos/clave-cifrado` a otro equipo.

## Cómo está hecho

| Carpeta | Contenido |
| --- | --- |
| `compartido/` | Cálculos de precios, ventas e impuestos. Los usan el servidor y la caja, para que siempre coincidan. |
| `servidor/` | API con Hono y SQLite (`node:sqlite`). Node ejecuta el TypeScript directamente, sin compilar. |
| `web/` | Interfaz con React y Vite. La cola sin conexión está en `web/src/local.ts`. |
| `pruebas/` | Tests de cálculo y flujos completos contra la API. |

Decisiones que conviene conocer antes de tocar el código:

- El dinero se guarda en centavos enteros, las cantidades en milésimas y los porcentajes en puntos básicos. Los costos incluyen IVA.
- Cada tabla tiene `comercio_id` y todo id que llega de afuera pasa por `propio()`, que verifica que sea del comercio.
- El stock y los saldos solo cambian con movimientos; unos triggers impiden editarlos o borrarlos.
- Las operaciones de caja llevan un id generado en el navegador: reenviarlas no las repite.

```sh
npm test         # tests
npm run tipos    # chequeo de tipos
npm run dev      # servidor con recarga
npm run dev:web  # interfaz con recarga, en otra terminal
```

## Qué falta para usarlo en un comercio

1. **Facturación electrónica real.** Hay que elegir un proveedor e implementar `FiscalProvider` en `servidor/fiscal.ts`. Hasta entonces el sistema no deja pasar a producción.
2. **Probar Mercado Pago con una cuenta y una terminal reales.** Está escrito según su documentación y probado contra un servidor de mentira. Los reintegros se hacen a mano desde Mercado Pago.
3. **Probar la lectura con IA.** Fotos, PDF escaneados y mensajes desordenados todavía no se probaron con el servicio real ni con listas reales.
4. **Revisión de un contador** sobre impuestos, redondeos, transparencia fiscal y el monto desde el que hay que identificar al consumidor final.
5. **Impresoras y lectores reales.** Se imprime con el diálogo del navegador; no hay conexión directa con comanderas ni apertura automática del cajón.

Otros límites: no lee `.xls` viejos (hay que guardarlos como `.xlsx`), corre en un solo servidor porque usa SQLite, y todavía no tiene recuperación de contraseña por email ni cobro de suscripciones. Varias sucursales, balanzas, tienda online y resúmenes por WhatsApp son etapas posteriores del PRD.

## Licencia

Sin licencia de uso: el código es visible, pero todos los derechos quedan reservados.
