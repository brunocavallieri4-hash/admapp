/** Todas las tablas de negocio llevan comercio_id: ninguna consulta debe omitirlo. */
export const ESQUEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS comercio (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, razon_social TEXT NOT NULL, cuit TEXT NOT NULL,
  condicion_iva TEXT NOT NULL, domicilio TEXT NOT NULL DEFAULT '', ingresos_brutos TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT '',
  ambiente_fiscal TEXT NOT NULL DEFAULT 'homologacion', proveedor_fiscal TEXT NOT NULL DEFAULT 'simulado',
  tope_consumidor_final INTEGER NOT NULL DEFAULT 1000000000,
  comparte_catalogo INTEGER NOT NULL DEFAULT 0, ancho_ticket INTEGER NOT NULL DEFAULT 80,
  version_catalogo INTEGER NOT NULL DEFAULT 1, ultimo_numero_venta INTEGER NOT NULL DEFAULT 0, creado TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS secreto (
  comercio_id TEXT NOT NULL REFERENCES comercio(id), clave TEXT NOT NULL, valor TEXT NOT NULL,
  PRIMARY KEY (comercio_id, clave)
) STRICT;
CREATE TABLE IF NOT EXISTS sucursal (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), nombre TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS caja (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), sucursal_id TEXT NOT NULL REFERENCES sucursal(id),
  nombre TEXT NOT NULL, punto_venta INTEGER NOT NULL, terminal_point TEXT, pos_qr TEXT, activa INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS usuario (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), nombre TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  clave_hash TEXT NOT NULL, rol TEXT NOT NULL, permisos TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS sesion (
  token_hash TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuario(id) ON DELETE CASCADE, vence TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS medio_pago (
  comercio_id TEXT NOT NULL REFERENCES comercio(id), clave TEXT NOT NULL, ajuste_bp INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1, orden INTEGER NOT NULL, PRIMARY KEY (comercio_id, clave)
) STRICT;

CREATE TABLE IF NOT EXISTS proveedor (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), nombre TEXT NOT NULL, cuit TEXT,
  telefono TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  costos_sin_iva INTEGER NOT NULL DEFAULT 0, bonificacion_bp INTEGER NOT NULL DEFAULT 0, mapeo TEXT, activo INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS producto (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), codigo TEXT NOT NULL, nombre TEXT NOT NULL,
  categoria TEXT, marca TEXT, gondola TEXT, proveedor_id TEXT REFERENCES proveedor(id),
  unidad TEXT NOT NULL DEFAULT 'unidad', costo INTEGER NOT NULL DEFAULT 0, costo_reposicion INTEGER NOT NULL DEFAULT 0,
  margen_bp INTEGER, precio INTEGER NOT NULL DEFAULT 0, iva_bp INTEGER NOT NULL DEFAULT 2100,
  internos_bp INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, stock_minimo INTEGER NOT NULL DEFAULT 0,
  rapido INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1, creado TEXT NOT NULL, UNIQUE (comercio_id, codigo)
) STRICT;
CREATE INDEX IF NOT EXISTS producto_filtros ON producto (comercio_id, activo, categoria, marca, proveedor_id);
CREATE TABLE IF NOT EXISTS producto_barras (
  comercio_id TEXT NOT NULL REFERENCES comercio(id), barras TEXT NOT NULL, producto_id TEXT NOT NULL REFERENCES producto(id) ON DELETE CASCADE,
  PRIMARY KEY (comercio_id, barras)
) STRICT;
CREATE INDEX IF NOT EXISTS barras_producto ON producto_barras (producto_id);
CREATE TABLE IF NOT EXISTS precio_historial (
  id INTEGER PRIMARY KEY, comercio_id TEXT NOT NULL, producto_id TEXT NOT NULL REFERENCES producto(id), lista_precios TEXT NOT NULL DEFAULT 'minorista',
  precio INTEGER NOT NULL, precio_anterior INTEGER NOT NULL, costo_reposicion INTEGER NOT NULL,
  desde TEXT NOT NULL, hasta TEXT, motivo TEXT NOT NULL, lista_id TEXT, usuario_id TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS historial_producto ON precio_historial (producto_id, desde);
CREATE TABLE IF NOT EXISTS regla_precio (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), ambito TEXT NOT NULL, valor TEXT NOT NULL DEFAULT '',
  margen_bp INTEGER NOT NULL, redondeo TEXT NOT NULL, tope_bp INTEGER, UNIQUE (comercio_id, ambito, valor)
) STRICT;
CREATE TABLE IF NOT EXISTS etiqueta_pendiente (
  producto_id TEXT PRIMARY KEY REFERENCES producto(id) ON DELETE CASCADE, comercio_id TEXT NOT NULL, precio_anterior INTEGER NOT NULL, desde TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS lista (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), proveedor_id TEXT NOT NULL REFERENCES proveedor(id),
  archivo TEXT NOT NULL, origen TEXT NOT NULL, estado TEXT NOT NULL, error TEXT, grilla TEXT, mapeo TEXT,
  costos_sin_iva INTEGER NOT NULL, bonificacion_bp INTEGER NOT NULL, omitidas INTEGER NOT NULL DEFAULT 0,
  creada TEXT NOT NULL, aplicada TEXT, impresa TEXT, usuario_id TEXT NOT NULL, resumen TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS lista_comercio ON lista (comercio_id, creada);
CREATE TABLE IF NOT EXISTS lista_item (
  id INTEGER PRIMARY KEY, lista_id TEXT NOT NULL REFERENCES lista(id) ON DELETE CASCADE, comercio_id TEXT NOT NULL,
  codigo TEXT, barras TEXT, nombre TEXT NOT NULL, costo_lista INTEGER NOT NULL, producto_id TEXT REFERENCES producto(id),
  confianza INTEGER NOT NULL DEFAULT 0, metodo TEXT NOT NULL DEFAULT '', estado TEXT NOT NULL, aviso TEXT,
  candidatos TEXT NOT NULL DEFAULT '[]', unidades_bulto INTEGER NOT NULL DEFAULT 1, aplicar_precio INTEGER, precio_manual INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS item_lista ON lista_item (lista_id);
CREATE TABLE IF NOT EXISTS emparejamiento (
  comercio_id TEXT NOT NULL REFERENCES comercio(id), proveedor_id TEXT NOT NULL REFERENCES proveedor(id), clave TEXT NOT NULL,
  producto_id TEXT NOT NULL REFERENCES producto(id) ON DELETE CASCADE, unidades_bulto INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (comercio_id, proveedor_id, clave)
) STRICT;
-- Datos compartidos entre comercios que aceptaron: solo productos y emparejamientos, nunca costos, precios ni ventas.
CREATE TABLE IF NOT EXISTS catalogo_compartido (
  barras TEXT NOT NULL, comercio_id TEXT NOT NULL, nombre TEXT NOT NULL, marca TEXT, categoria TEXT, unidad TEXT NOT NULL,
  PRIMARY KEY (barras, comercio_id)
) STRICT;
CREATE TABLE IF NOT EXISTS emparejamiento_compartido (
  proveedor_cuit TEXT NOT NULL, clave TEXT NOT NULL, barras TEXT NOT NULL, comercio_id TEXT NOT NULL,
  PRIMARY KEY (proveedor_cuit, clave, barras, comercio_id)
) STRICT;

CREATE TABLE IF NOT EXISTS stock_mov (
  id INTEGER PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), producto_id TEXT NOT NULL REFERENCES producto(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('venta','compra','ajuste','conteo','merma','devolucion')), cantidad INTEGER NOT NULL,
  ref_tipo TEXT, ref_id TEXT, nota TEXT NOT NULL DEFAULT '', usuario_id TEXT, fecha TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS stock_producto ON stock_mov (producto_id, id);

CREATE TABLE IF NOT EXISTS cliente (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), nombre TEXT NOT NULL, documento TEXT NOT NULL DEFAULT '',
  condicion_iva TEXT NOT NULL DEFAULT 'consumidor_final', telefono TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  domicilio TEXT NOT NULL DEFAULT '', cuenta_corriente INTEGER NOT NULL DEFAULT 0, limite INTEGER NOT NULL DEFAULT 0,
  saldo INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS cuenta_mov (
  id INTEGER PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), cliente_id TEXT NOT NULL REFERENCES cliente(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('saldo_inicial','venta','pago','devolucion')), monto INTEGER NOT NULL,
  medio TEXT, turno_id TEXT, ref_id TEXT, nota TEXT NOT NULL DEFAULT '', usuario_id TEXT, fecha TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS cuenta_cliente ON cuenta_mov (cliente_id, id);

CREATE TABLE IF NOT EXISTS compra (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), proveedor_id TEXT NOT NULL REFERENCES proveedor(id),
  fecha TEXT NOT NULL, comprobante_tipo TEXT NOT NULL DEFAULT '', comprobante_numero TEXT NOT NULL DEFAULT '',
  neto INTEGER NOT NULL, iva INTEGER NOT NULL, total INTEGER NOT NULL, usuario_id TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS compra_item (
  id INTEGER PRIMARY KEY, compra_id TEXT NOT NULL REFERENCES compra(id), producto_id TEXT NOT NULL REFERENCES producto(id),
  cantidad INTEGER NOT NULL, costo INTEGER NOT NULL, iva_bp INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS turno (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), caja_id TEXT NOT NULL REFERENCES caja(id),
  usuario_id TEXT NOT NULL REFERENCES usuario(id), abierto TEXT NOT NULL, monto_inicial INTEGER NOT NULL, cerrado TEXT,
  cerrado_por TEXT, esperado TEXT, contado TEXT, diferencia INTEGER, nota TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE IF NOT EXISTS caja_mov (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL, turno_id TEXT NOT NULL REFERENCES turno(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('retiro','ingreso')), monto INTEGER NOT NULL CHECK (monto > 0), motivo TEXT NOT NULL, usuario_id TEXT NOT NULL, fecha TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS venta (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), numero INTEGER NOT NULL, tipo TEXT NOT NULL DEFAULT 'venta',
  venta_origen TEXT REFERENCES venta(id), turno_id TEXT NOT NULL REFERENCES turno(id), caja_id TEXT NOT NULL REFERENCES caja(id),
  usuario_id TEXT NOT NULL REFERENCES usuario(id), cliente_id TEXT REFERENCES cliente(id), fecha TEXT NOT NULL, recibida TEXT NOT NULL,
  subtotal INTEGER NOT NULL, desc_bp INTEGER NOT NULL DEFAULT 0, descuento INTEGER NOT NULL DEFAULT 0, ajuste INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  offline INTEGER NOT NULL DEFAULT 0, motivo TEXT NOT NULL DEFAULT '', UNIQUE (comercio_id, numero)
) STRICT;
CREATE INDEX IF NOT EXISTS venta_fecha ON venta (comercio_id, fecha);
CREATE INDEX IF NOT EXISTS venta_turno ON venta (turno_id);
CREATE INDEX IF NOT EXISTS venta_origen ON venta (venta_origen);
CREATE TABLE IF NOT EXISTS venta_item (
  id INTEGER PRIMARY KEY, venta_id TEXT NOT NULL REFERENCES venta(id), producto_id TEXT NOT NULL REFERENCES producto(id), nombre TEXT NOT NULL,
  cantidad INTEGER NOT NULL, precio INTEGER NOT NULL, desc_bp INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  costo INTEGER NOT NULL, costo_reposicion INTEGER NOT NULL, iva_bp INTEGER NOT NULL, internos_bp INTEGER NOT NULL DEFAULT 0, item_origen INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS item_venta ON venta_item (venta_id);
CREATE INDEX IF NOT EXISTS item_producto ON venta_item (producto_id);
CREATE TABLE IF NOT EXISTS venta_pago (
  id INTEGER PRIMARY KEY, venta_id TEXT NOT NULL REFERENCES venta(id), medio TEXT NOT NULL, base INTEGER NOT NULL, ajuste_bp INTEGER NOT NULL DEFAULT 0,
  monto INTEGER NOT NULL, recibido INTEGER, pago_electronico_id TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS pago_venta ON venta_pago (venta_id);
CREATE TABLE IF NOT EXISTS comprobante (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), venta_id TEXT NOT NULL UNIQUE REFERENCES venta(id),
  clase TEXT NOT NULL CHECK (clase IN ('factura','nota_credito')), letra TEXT NOT NULL, punto_venta INTEGER NOT NULL, numero INTEGER,
  ambiente TEXT NOT NULL, proveedor TEXT NOT NULL, estado TEXT NOT NULL CHECK (estado IN ('pendiente','autorizado','rechazado','informado')),
  datos TEXT NOT NULL, neto INTEGER NOT NULL, iva INTEGER NOT NULL, internos INTEGER NOT NULL, total INTEGER NOT NULL,
  cae TEXT, cae_vence TEXT, asociado_id TEXT REFERENCES comprobante(id), intentos INTEGER NOT NULL DEFAULT 0, proximo_intento TEXT NOT NULL,
  error TEXT, creado TEXT NOT NULL, autorizado TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS comprobante_cola ON comprobante (estado, proximo_intento);
CREATE UNIQUE INDEX IF NOT EXISTS comprobante_numero ON comprobante (comercio_id, ambiente, clase, letra, punto_venta, numero) WHERE numero IS NOT NULL;
CREATE TABLE IF NOT EXISTS fiscal_registro (
  id INTEGER PRIMARY KEY, comercio_id TEXT NOT NULL, comprobante_id TEXT NOT NULL REFERENCES comprobante(id), fecha TEXT NOT NULL, pedido TEXT NOT NULL, respuesta TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS pago_electronico (
  id TEXT PRIMARY KEY, comercio_id TEXT NOT NULL REFERENCES comercio(id), caja_id TEXT NOT NULL REFERENCES caja(id), tipo TEXT NOT NULL, monto INTEGER NOT NULL,
  estado TEXT NOT NULL, externo_id TEXT, qr TEXT, venta_id TEXT, simulado INTEGER NOT NULL DEFAULT 0, creado TEXT NOT NULL, actualizado TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS pago_externo ON pago_electronico (externo_id);
CREATE TABLE IF NOT EXISTS operacion (
  comercio_id TEXT NOT NULL, id TEXT NOT NULL, tipo TEXT NOT NULL, resultado TEXT NOT NULL, fecha TEXT NOT NULL, PRIMARY KEY (comercio_id, id)
) STRICT;
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY, comercio_id TEXT NOT NULL, usuario_id TEXT, accion TEXT NOT NULL, detalle TEXT NOT NULL, ref_id TEXT,
  alerta INTEGER NOT NULL DEFAULT 0, fecha TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS auditoria_comercio ON auditoria (comercio_id, id);

-- El stock y el saldo solo cambian a través de movimientos, y los movimientos no se editan ni se borran.
CREATE TRIGGER IF NOT EXISTS stock_aplica AFTER INSERT ON stock_mov BEGIN
  UPDATE producto SET stock = stock + NEW.cantidad WHERE id = NEW.producto_id; END;
CREATE TRIGGER IF NOT EXISTS stock_fijo_u BEFORE UPDATE ON stock_mov BEGIN SELECT RAISE(ABORT, 'los movimientos de stock no se editan'); END;
CREATE TRIGGER IF NOT EXISTS stock_fijo_d BEFORE DELETE ON stock_mov BEGIN SELECT RAISE(ABORT, 'los movimientos de stock no se borran'); END;
CREATE TRIGGER IF NOT EXISTS cuenta_aplica AFTER INSERT ON cuenta_mov BEGIN
  UPDATE cliente SET saldo = saldo + NEW.monto WHERE id = NEW.cliente_id; END;
CREATE TRIGGER IF NOT EXISTS cuenta_fija_u BEFORE UPDATE ON cuenta_mov BEGIN SELECT RAISE(ABORT, 'los movimientos de cuenta no se editan'); END;
CREATE TRIGGER IF NOT EXISTS cuenta_fija_d BEFORE DELETE ON cuenta_mov BEGIN SELECT RAISE(ABORT, 'los movimientos de cuenta no se borran'); END;
-- La caja vuelve a bajar el catálogo solo cuando cambia algo que le importa (el stock no cuenta).
CREATE TRIGGER IF NOT EXISTS version_prod_i AFTER INSERT ON producto BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_prod_u AFTER UPDATE OF nombre, codigo, precio, costo_reposicion, categoria, unidad, rapido, activo ON producto
  BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_barras AFTER INSERT ON producto_barras BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_barras_d AFTER DELETE ON producto_barras BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = OLD.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_cli_i AFTER INSERT ON cliente BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_cli_u AFTER UPDATE ON cliente BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
CREATE TRIGGER IF NOT EXISTS version_medio AFTER UPDATE ON medio_pago BEGIN UPDATE comercio SET version_catalogo = version_catalogo + 1 WHERE id = NEW.comercio_id; END;
`
