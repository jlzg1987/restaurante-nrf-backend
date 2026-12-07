-- Restaurante NRF | esquema inicial v0.1 | MySQL 8.0.16+
-- Diseño nuevo. Ejecutar en una instancia de desarrollo vacía.
USE restaurante_nrf_dev;
SET time_zone = '+00:00';

CREATE TABLE empresas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(160) NOT NULL,
  ruc VARCHAR(20) NULL,
  slug VARCHAR(100) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  zona_horaria VARCHAR(64) NOT NULL DEFAULT 'America/Guayaquil',
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (slug)
) ENGINE=InnoDB;

CREATE TABLE usuarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (email)
) ENGINE=InnoDB;

CREATE TABLE sucursales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  direccion TEXT,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  UNIQUE KEY (empresa_id,nombre)
) ENGINE=InnoDB;

CREATE TABLE miembros (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  UNIQUE KEY (empresa_id,usuario_id)
) ENGINE=InnoDB;

CREATE TABLE roles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  descripcion TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  UNIQUE KEY (empresa_id,nombre)
) ENGINE=InnoDB;

CREATE TABLE permisos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  codigo VARCHAR(100) NOT NULL,
  descripcion TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (codigo)
) ENGINE=InnoDB;

CREATE TABLE roles_permisos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  rol_id BIGINT UNSIGNED NOT NULL,
  permiso_id BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,rol_id) REFERENCES roles(empresa_id,id),
  FOREIGN KEY (permiso_id) REFERENCES permisos(id),
  UNIQUE KEY (empresa_id,rol_id,permiso_id)
) ENGINE=InnoDB;

CREATE TABLE miembros_roles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  rol_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  FOREIGN KEY (empresa_id,rol_id) REFERENCES roles(empresa_id,id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  UNIQUE KEY (empresa_id,miembro_id,rol_id,sucursal_id)
) ENGINE=InnoDB;

CREATE TABLE configuraciones (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  clave VARCHAR(100) NOT NULL,
  valor JSON NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  UNIQUE KEY (empresa_id,sucursal_id,clave)
) ENGINE=InnoDB;

CREATE TABLE clientes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  documento VARCHAR(30) NULL,
  email VARCHAR(254) NULL,
  telefono VARCHAR(30) NULL,
  marketing_autorizado BOOLEAN NOT NULL DEFAULT FALSE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id)
) ENGINE=InnoDB;

CREATE TABLE direcciones_clientes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  cliente_id BIGINT UNSIGNED NOT NULL,
  direccion TEXT NOT NULL,
  referencia TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE mesas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  codigo VARCHAR(50) NOT NULL,
  capacidad SMALLINT UNSIGNED NOT NULL,
  estado ENUM('DISPONIBLE','OCUPADA','PAGADA','PENDIENTE_LIMPIEZA','EN_LIMPIEZA','INACTIVA') NOT NULL,
  qr_token_hash CHAR(64) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  UNIQUE KEY (empresa_id,sucursal_id,codigo),
  UNIQUE KEY (qr_token_hash),
  CHECK (capacidad > 0)
) ENGINE=InnoDB;

CREATE TABLE reservas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  cliente_id BIGINT UNSIGNED NULL,
  nombre_contacto VARCHAR(160) NOT NULL,
  telefono VARCHAR(30) NULL,
  inicio DATETIME(6) NOT NULL,
  fin DATETIME(6) NOT NULL,
  comensales SMALLINT UNSIGNED NOT NULL,
  estado ENUM('PENDIENTE','CONFIRMADA','PRESENTE','CANCELADA','NO_PRESENTADO','FINALIZADA') NOT NULL,
  anticipo_previsto DECIMAL(14,4) NOT NULL DEFAULT 0,
  observaciones TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id),
  CHECK (fin > inicio),
  CHECK (comensales > 0),
  KEY (empresa_id,sucursal_id,inicio,fin,estado)
) ENGINE=InnoDB;

CREATE TABLE reservas_mesas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  reserva_id BIGINT UNSIGNED NOT NULL,
  mesa_id BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,reserva_id) REFERENCES reservas(empresa_id,id),
  FOREIGN KEY (empresa_id,mesa_id) REFERENCES mesas(empresa_id,id),
  UNIQUE KEY (empresa_id,reserva_id,mesa_id),
  KEY (empresa_id,mesa_id)
) ENGINE=InnoDB;

CREATE TABLE sesiones_consumo (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  reserva_id BIGINT UNSIGNED NULL,
  cliente_id BIGINT UNSIGNED NULL,
  mesero_id BIGINT UNSIGNED NULL,
  comensales SMALLINT UNSIGNED NOT NULL,
  estado ENUM('ABIERTA','CUENTA_SOLICITADA','PAGADA','CERRADA','CANCELADA') NOT NULL,
  abierta_en DATETIME(6) NOT NULL,
  cerrada_en DATETIME(6) NULL,
  token_hash CHAR(64) NULL,
  token_revocado_en DATETIME(6) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,reserva_id) REFERENCES reservas(empresa_id,id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id),
  FOREIGN KEY (empresa_id,mesero_id) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (token_hash),
  CHECK (comensales > 0)
) ENGINE=InnoDB;

CREATE TABLE sesiones_mesas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sesion_id BIGINT UNSIGNED NOT NULL,
  mesa_id BIGINT UNSIGNED NOT NULL,
  desde DATETIME(6) NOT NULL,
  hasta DATETIME(6) NULL,
  mesa_activa_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(hasta IS NULL,mesa_id,NULL)) STORED,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sesion_id) REFERENCES sesiones_consumo(empresa_id,id),
  FOREIGN KEY (empresa_id,mesa_id) REFERENCES mesas(empresa_id,id),
  UNIQUE KEY (empresa_id,mesa_activa_id),
  CHECK (hasta IS NULL OR hasta >= desde)
) ENGINE=InnoDB;

CREATE TABLE limpiezas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  mesa_id BIGINT UNSIGNED NOT NULL,
  sesion_id BIGINT UNSIGNED NOT NULL,
  responsable_id BIGINT UNSIGNED NULL,
  estado ENUM('PENDIENTE','EN_CURSO','COMPLETADA') NOT NULL,
  inicio DATETIME(6) NULL,
  fin DATETIME(6) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,mesa_id) REFERENCES mesas(empresa_id,id),
  FOREIGN KEY (empresa_id,sesion_id) REFERENCES sesiones_consumo(empresa_id,id),
  FOREIGN KEY (empresa_id,responsable_id) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (empresa_id,mesa_id,sesion_id)
) ENGINE=InnoDB;

CREATE TABLE estaciones (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE categorias_menu (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id)
) ENGINE=InnoDB;

CREATE TABLE platos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  categoria_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  descripcion TEXT,
  imagen_url TEXT,
  precio DECIMAL(14,4) NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,categoria_id) REFERENCES categorias_menu(empresa_id,id),
  CHECK (precio >= 0)
) ENGINE=InnoDB;

CREATE TABLE menus_diarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  fecha DATE NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  UNIQUE KEY (empresa_id,sucursal_id,fecha,nombre)
) ENGINE=InnoDB;

CREATE TABLE menus_platos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  menu_id BIGINT UNSIGNED NOT NULL,
  plato_id BIGINT UNSIGNED NOT NULL,
  estacion_id BIGINT UNSIGNED NULL,
  precio DECIMAL(14,4) NOT NULL DEFAULT 0,
  disponible BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,menu_id) REFERENCES menus_diarios(empresa_id,id),
  FOREIGN KEY (empresa_id,plato_id) REFERENCES platos(empresa_id,id),
  FOREIGN KEY (empresa_id,estacion_id) REFERENCES estaciones(empresa_id,id),
  UNIQUE KEY (empresa_id,menu_id,plato_id),
  CHECK (precio >= 0)
) ENGINE=InnoDB;

CREATE TABLE adicionales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  plato_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  precio DECIMAL(14,4) NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,plato_id) REFERENCES platos(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE zonas_delivery (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  tarifa DECIMAL(14,4) NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE pedidos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  sesion_id BIGINT UNSIGNED NULL,
  cliente_id BIGINT UNSIGNED NULL,
  registrado_por BIGINT UNSIGNED NULL,
  autorizado_por BIGINT UNSIGNED NULL,
  canal ENUM('MESERO','QR','CAJA','WEB') NOT NULL,
  tipo ENUM('MESA','RETIRO','DELIVERY') NOT NULL,
  estado ENUM('PENDIENTE','CONFIRMADO','EN_PROCESO','COMPLETADO','CANCELADO') NOT NULL,
  confirmado_en DATETIME(6) NULL,
  clave_idempotencia VARCHAR(100) NOT NULL,
  observaciones TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,sesion_id) REFERENCES sesiones_consumo(empresa_id,id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id),
  FOREIGN KEY (empresa_id,registrado_por) REFERENCES miembros(empresa_id,id),
  FOREIGN KEY (empresa_id,autorizado_por) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (empresa_id,clave_idempotencia),
  CHECK ((tipo='MESA' AND sesion_id IS NOT NULL) OR (tipo<>'MESA' AND sesion_id IS NULL))
) ENGINE=InnoDB;

CREATE TABLE pedidos_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  pedido_id BIGINT UNSIGNED NOT NULL,
  plato_id BIGINT UNSIGNED NOT NULL,
  estacion_id BIGINT UNSIGNED NULL,
  nombre_snapshot VARCHAR(160) NOT NULL,
  cantidad INT UNSIGNED NOT NULL,
  precio_unitario DECIMAL(14,4) NOT NULL DEFAULT 0,
  descuento DECIMAL(14,4) NOT NULL DEFAULT 0,
  impuesto DECIMAL(14,4) NOT NULL DEFAULT 0,
  observaciones TEXT,
  estado ENUM('PENDIENTE','CONFIRMADO','EN_PREPARACION','LISTO','ENTREGADO','CANCELADO') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,pedido_id) REFERENCES pedidos(empresa_id,id),
  FOREIGN KEY (empresa_id,plato_id) REFERENCES platos(empresa_id,id),
  FOREIGN KEY (empresa_id,estacion_id) REFERENCES estaciones(empresa_id,id),
  CHECK (cantidad > 0),
  CHECK (precio_unitario >= 0 AND descuento >= 0 AND impuesto >= 0)
) ENGINE=InnoDB;

CREATE TABLE items_adicionales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  item_id BIGINT UNSIGNED NOT NULL,
  adicional_id BIGINT UNSIGNED NULL,
  nombre_snapshot VARCHAR(160) NOT NULL,
  cantidad INT UNSIGNED NOT NULL,
  precio_unitario DECIMAL(14,4) NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,item_id) REFERENCES pedidos_items(empresa_id,id),
  FOREIGN KEY (empresa_id,adicional_id) REFERENCES adicionales(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE items_eventos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  item_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NULL,
  estado_anterior VARCHAR(30) NULL,
  estado_nuevo VARCHAR(30) NOT NULL,
  motivo TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,item_id) REFERENCES pedidos_items(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE entregas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  pedido_id BIGINT UNSIGNED NOT NULL,
  zona_id BIGINT UNSIGNED NULL,
  repartidor_id BIGINT UNSIGNED NULL,
  direccion_snapshot TEXT,
  tarifa DECIMAL(14,4) NOT NULL DEFAULT 0,
  estado ENUM('PENDIENTE','LISTO','EN_CAMINO','ENTREGADO','CANCELADO') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,pedido_id) REFERENCES pedidos(empresa_id,id),
  FOREIGN KEY (empresa_id,zona_id) REFERENCES zonas_delivery(empresa_id,id),
  FOREIGN KEY (empresa_id,repartidor_id) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (empresa_id,pedido_id)
) ENGINE=InnoDB;

CREATE TABLE unidades_medida (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  codigo VARCHAR(20) NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  dimension ENUM('MASA','VOLUMEN','CONTEO') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  UNIQUE KEY (empresa_id,codigo)
) ENGINE=InnoDB;

CREATE TABLE insumos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  unidad_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  perecedero BOOLEAN NOT NULL DEFAULT TRUE,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,unidad_id) REFERENCES unidades_medida(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE conversiones_insumos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  insumo_id BIGINT UNSIGNED NOT NULL,
  unidad_id BIGINT UNSIGNED NOT NULL,
  factor DECIMAL(16,4) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,insumo_id) REFERENCES insumos(empresa_id,id),
  FOREIGN KEY (empresa_id,unidad_id) REFERENCES unidades_medida(empresa_id,id),
  UNIQUE KEY (empresa_id,insumo_id,unidad_id),
  CHECK (factor > 0)
) ENGINE=InnoDB;

CREATE TABLE bodegas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE existencias (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  bodega_id BIGINT UNSIGNED NOT NULL,
  insumo_id BIGINT UNSIGNED NOT NULL,
  stock_minimo DECIMAL(16,4) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,bodega_id) REFERENCES bodegas(empresa_id,id),
  FOREIGN KEY (empresa_id,insumo_id) REFERENCES insumos(empresa_id,id),
  UNIQUE KEY (empresa_id,bodega_id,insumo_id),
  CHECK (stock_minimo >= 0)
) ENGINE=InnoDB;

CREATE TABLE proveedores (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  documento VARCHAR(30) NULL,
  email VARCHAR(254) NULL,
  telefono VARCHAR(30) NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id)
) ENGINE=InnoDB;

CREATE TABLE solicitudes_abasto (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  solicitante_id BIGINT UNSIGNED NOT NULL,
  estado ENUM('PENDIENTE','APROBADA','ATENDIDA','RECHAZADA') NOT NULL,
  observaciones TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,solicitante_id) REFERENCES miembros(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE solicitudes_abasto_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  solicitud_id BIGINT UNSIGNED NOT NULL,
  insumo_id BIGINT UNSIGNED NOT NULL,
  cantidad DECIMAL(16,4) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,solicitud_id) REFERENCES solicitudes_abasto(empresa_id,id),
  FOREIGN KEY (empresa_id,insumo_id) REFERENCES insumos(empresa_id,id),
  CHECK (cantidad > 0)
) ENGINE=InnoDB;

CREATE TABLE ordenes_compra (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  proveedor_id BIGINT UNSIGNED NOT NULL,
  responsable_id BIGINT UNSIGNED NOT NULL,
  estado ENUM('BORRADOR','ENVIADA','PARCIAL','RECIBIDA','CERRADA','CANCELADA') NOT NULL,
  enviada_en DATETIME(6) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,proveedor_id) REFERENCES proveedores(empresa_id,id),
  FOREIGN KEY (empresa_id,responsable_id) REFERENCES miembros(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE ordenes_compra_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  orden_id BIGINT UNSIGNED NOT NULL,
  insumo_id BIGINT UNSIGNED NOT NULL,
  cantidad DECIMAL(16,4) NOT NULL,
  costo_unitario DECIMAL(14,4) NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,orden_id) REFERENCES ordenes_compra(empresa_id,id),
  FOREIGN KEY (empresa_id,insumo_id) REFERENCES insumos(empresa_id,id),
  CHECK (cantidad > 0 AND costo_unitario >= 0)
) ENGINE=InnoDB;

CREATE TABLE recepciones (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  orden_id BIGINT UNSIGNED NOT NULL,
  bodega_id BIGINT UNSIGNED NOT NULL,
  responsable_id BIGINT UNSIGNED NOT NULL,
  observaciones TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,orden_id) REFERENCES ordenes_compra(empresa_id,id),
  FOREIGN KEY (empresa_id,bodega_id) REFERENCES bodegas(empresa_id,id),
  FOREIGN KEY (empresa_id,responsable_id) REFERENCES miembros(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE lotes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  existencia_id BIGINT UNSIGNED NOT NULL,
  codigo VARCHAR(100) NOT NULL,
  caduca_en DATE NULL,
  costo_unitario DECIMAL(14,4) NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,existencia_id) REFERENCES existencias(empresa_id,id),
  UNIQUE KEY (empresa_id,existencia_id,codigo),
  KEY (empresa_id,caduca_en)
) ENGINE=InnoDB;

CREATE TABLE recepciones_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  recepcion_id BIGINT UNSIGNED NOT NULL,
  orden_item_id BIGINT UNSIGNED NOT NULL,
  lote_id BIGINT UNSIGNED NULL,
  cantidad_aceptada DECIMAL(16,4) NOT NULL,
  cantidad_rechazada DECIMAL(16,4) NOT NULL,
  motivo_rechazo TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,recepcion_id) REFERENCES recepciones(empresa_id,id),
  FOREIGN KEY (empresa_id,orden_item_id) REFERENCES ordenes_compra_items(empresa_id,id),
  FOREIGN KEY (empresa_id,lote_id) REFERENCES lotes(empresa_id,id),
  CHECK (cantidad_aceptada >= 0 AND cantidad_rechazada >= 0),
  CHECK (cantidad_aceptada = 0 OR lote_id IS NOT NULL)
) ENGINE=InnoDB;

CREATE TABLE movimientos_inventario (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  lote_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  recepcion_item_id BIGINT UNSIGNED NULL,
  tipo ENUM('ENTRADA','RETIRO','MERMA','DEVOLUCION','AJUSTE','TRASLADO') NOT NULL,
  cantidad_delta DECIMAL(16,4) NOT NULL,
  costo_unitario DECIMAL(14,4) NOT NULL DEFAULT 0,
  motivo TEXT,
  clave_idempotencia VARCHAR(100) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,lote_id) REFERENCES lotes(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  FOREIGN KEY (empresa_id,recepcion_item_id) REFERENCES recepciones_items(empresa_id,id),
  UNIQUE KEY (empresa_id,clave_idempotencia),
  CHECK (cantidad_delta <> 0)
) ENGINE=InnoDB;

CREATE TABLE cajas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE turnos_caja (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  caja_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  apertura DECIMAL(14,4) NOT NULL DEFAULT 0,
  cierre_declarado DECIMAL(14,4) NULL,
  cerrado_en DATETIME(6) NULL,
  caja_abierta_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(cerrado_en IS NULL,caja_id,NULL)) STORED,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,caja_id) REFERENCES cajas(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (empresa_id,caja_abierta_id)
) ENGINE=InnoDB;

CREATE TABLE cuentas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  sesion_id BIGINT UNSIGNED NULL,
  pedido_id BIGINT UNSIGNED NULL,
  cliente_id BIGINT UNSIGNED NULL,
  estado ENUM('ABIERTA','PAGADA','ANULADA') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,sesion_id) REFERENCES sesiones_consumo(empresa_id,id),
  FOREIGN KEY (empresa_id,pedido_id) REFERENCES pedidos(empresa_id,id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id),
  CHECK ((sesion_id IS NULL) <> (pedido_id IS NULL))
) ENGINE=InnoDB;

CREATE TABLE cuentas_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  cuenta_id BIGINT UNSIGNED NOT NULL,
  item_id BIGINT UNSIGNED NOT NULL,
  cantidad DECIMAL(16,4) NOT NULL,
  subtotal DECIMAL(14,4) NOT NULL DEFAULT 0,
  descuento DECIMAL(14,4) NOT NULL DEFAULT 0,
  impuesto DECIMAL(14,4) NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,cuenta_id) REFERENCES cuentas(empresa_id,id),
  FOREIGN KEY (empresa_id,item_id) REFERENCES pedidos_items(empresa_id,id),
  UNIQUE KEY (empresa_id,cuenta_id,item_id),
  CHECK (cantidad > 0)
) ENGINE=InnoDB;

CREATE TABLE pagos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  cuenta_id BIGINT UNSIGNED NOT NULL,
  turno_id BIGINT UNSIGNED NOT NULL,
  metodo ENUM('EFECTIVO','TARJETA','TRANSFERENCIA','OTRO') NOT NULL,
  monto DECIMAL(14,4) NOT NULL DEFAULT 0,
  referencia VARCHAR(160) NULL,
  estado ENUM('CONFIRMADO','ANULADO') NOT NULL,
  clave_idempotencia VARCHAR(100) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,cuenta_id) REFERENCES cuentas(empresa_id,id),
  FOREIGN KEY (empresa_id,turno_id) REFERENCES turnos_caja(empresa_id,id),
  UNIQUE KEY (empresa_id,clave_idempotencia),
  CHECK (monto > 0)
) ENGINE=InnoDB;

CREATE TABLE anticipos_reserva (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  reserva_id BIGINT UNSIGNED NOT NULL,
  turno_id BIGINT UNSIGNED NOT NULL,
  monto DECIMAL(14,4) NOT NULL DEFAULT 0,
  metodo ENUM('EFECTIVO','TARJETA','TRANSFERENCIA','OTRO') NOT NULL,
  estado ENUM('RECIBIDO','APLICADO','DEVUELTO') NOT NULL,
  cuenta_id BIGINT UNSIGNED NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,reserva_id) REFERENCES reservas(empresa_id,id),
  FOREIGN KEY (empresa_id,turno_id) REFERENCES turnos_caja(empresa_id,id),
  FOREIGN KEY (empresa_id,cuenta_id) REFERENCES cuentas(empresa_id,id),
  CHECK (monto > 0)
) ENGINE=InnoDB;

CREATE TABLE documentos_fiscales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  cuenta_id BIGINT UNSIGNED NOT NULL,
  tipo VARCHAR(20) NOT NULL,
  documento_origen_id BIGINT UNSIGNED NULL,
  clave_acceso VARCHAR(49) NULL,
  estado ENUM('PENDIENTE','ENVIADO','AUTORIZADO','RECHAZADO','ANULADO') NOT NULL,
  motor_referencia VARCHAR(160) NULL,
  datos_snapshot JSON NOT NULL,
  autorizado_en DATETIME(6) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,cuenta_id) REFERENCES cuentas(empresa_id,id),
  UNIQUE KEY (clave_acceso)
) ENGINE=InnoDB;

CREATE TABLE facturas_proveedor (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  proveedor_id BIGINT UNSIGNED NOT NULL,
  orden_id BIGINT UNSIGNED NULL,
  numero VARCHAR(80) NOT NULL,
  total DECIMAL(14,4) NOT NULL DEFAULT 0,
  emitida_en DATE NOT NULL,
  vence_en DATE NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,proveedor_id) REFERENCES proveedores(empresa_id,id),
  FOREIGN KEY (empresa_id,orden_id) REFERENCES ordenes_compra(empresa_id,id),
  UNIQUE KEY (empresa_id,proveedor_id,numero)
) ENGINE=InnoDB;

CREATE TABLE pagos_proveedor (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  factura_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  monto DECIMAL(14,4) NOT NULL DEFAULT 0,
  metodo VARCHAR(30) NOT NULL,
  referencia VARCHAR(160) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,factura_id) REFERENCES facturas_proveedor(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  CHECK (monto > 0)
) ENGINE=InnoDB;

CREATE TABLE gastos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  concepto VARCHAR(160) NOT NULL,
  monto DECIMAL(14,4) NOT NULL DEFAULT 0,
  fecha DATETIME(6) NOT NULL,
  estado ENUM('PENDIENTE','PAGADO','ANULADO') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  CHECK (monto > 0)
) ENGINE=InnoDB;

CREATE TABLE movimientos_caja (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  turno_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  tipo ENUM('INGRESO','EGRESO') NOT NULL,
  monto DECIMAL(14,4) NOT NULL DEFAULT 0,
  concepto VARCHAR(160) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,turno_id) REFERENCES turnos_caja(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  CHECK (monto > 0)
) ENGINE=InnoDB;

CREATE TABLE promociones (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  tipo ENUM('PORCENTAJE','FIJO','DOS_POR_UNO','COMBO','CUPON','FIDELIZACION') NOT NULL,
  inicio DATETIME(6) NOT NULL,
  fin DATETIME(6) NOT NULL,
  reglas JSON NOT NULL,
  acumulable BOOLEAN NOT NULL DEFAULT FALSE,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  CHECK (fin > inicio)
) ENGINE=InnoDB;

CREATE TABLE promociones_sucursales (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  promocion_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,promocion_id) REFERENCES promociones(empresa_id,id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  UNIQUE KEY (empresa_id,promocion_id,sucursal_id)
) ENGINE=InnoDB;

CREATE TABLE promociones_platos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  promocion_id BIGINT UNSIGNED NOT NULL,
  plato_id BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,promocion_id) REFERENCES promociones(empresa_id,id),
  FOREIGN KEY (empresa_id,plato_id) REFERENCES platos(empresa_id,id),
  UNIQUE KEY (empresa_id,promocion_id,plato_id)
) ENGINE=InnoDB;

CREATE TABLE promociones_aplicadas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  promocion_id BIGINT UNSIGNED NOT NULL,
  item_id BIGINT UNSIGNED NOT NULL,
  descuento DECIMAL(14,4) NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,promocion_id) REFERENCES promociones(empresa_id,id),
  FOREIGN KEY (empresa_id,item_id) REFERENCES pedidos_items(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE fidelizacion_movimientos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  cliente_id BIGINT UNSIGNED NOT NULL,
  cuenta_id BIGINT UNSIGNED NULL,
  puntos_delta INT NOT NULL,
  motivo VARCHAR(160) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id),
  FOREIGN KEY (empresa_id,cuenta_id) REFERENCES cuentas(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE eventos_operativos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NULL,
  tipo VARCHAR(100) NOT NULL,
  entidad VARCHAR(80) NOT NULL,
  entidad_id BIGINT UNSIGNED NOT NULL,
  datos JSON NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  KEY (empresa_id,sucursal_id,tipo,creado_en)
) ENGINE=InnoDB;

CREATE TABLE notificaciones (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  evento_id BIGINT UNSIGNED NULL,
  tipo VARCHAR(100) NOT NULL,
  mensaje TEXT NOT NULL,
  prioridad ENUM('NORMAL','ALTA','CRITICA') NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,evento_id) REFERENCES eventos_operativos(empresa_id,id)
) ENGINE=InnoDB;

CREATE TABLE notificaciones_destinatarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  notificacion_id BIGINT UNSIGNED NOT NULL,
  miembro_id BIGINT UNSIGNED NOT NULL,
  leida_en DATETIME(6) NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,notificacion_id) REFERENCES notificaciones(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  UNIQUE KEY (empresa_id,notificacion_id,miembro_id)
) ENGINE=InnoDB;

CREATE TABLE auditoria (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  sucursal_id BIGINT UNSIGNED NULL,
  miembro_id BIGINT UNSIGNED NULL,
  accion VARCHAR(100) NOT NULL,
  entidad VARCHAR(80) NOT NULL,
  entidad_id BIGINT UNSIGNED NULL,
  anterior JSON NULL,
  nuevo JSON NULL,
  motivo TEXT,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  FOREIGN KEY (empresa_id,sucursal_id) REFERENCES sucursales(empresa_id,id),
  FOREIGN KEY (empresa_id,miembro_id) REFERENCES miembros(empresa_id,id),
  KEY (empresa_id,creado_en)
) ENGINE=InnoDB;

CREATE TABLE outbox_eventos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  empresa_id BIGINT UNSIGNED NOT NULL,
  tipo VARCHAR(100) NOT NULL,
  payload JSON NOT NULL,
  publicado_en DATETIME(6) NULL,
  intentos INT UNSIGNED NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY (empresa_id,id),
  FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  KEY (publicado_en,creado_en)
) ENGINE=InnoDB;

ALTER TABLE documentos_fiscales ADD FOREIGN KEY (empresa_id,documento_origen_id) REFERENCES documentos_fiscales(empresa_id,id);
CREATE VIEW v_stock_lotes AS
SELECT l.empresa_id,l.id AS lote_id,l.existencia_id,l.caduca_en,COALESCE(SUM(m.cantidad_delta),0) AS saldo
FROM lotes l LEFT JOIN movimientos_inventario m ON m.empresa_id=l.empresa_id AND m.lote_id=l.id
GROUP BY l.empresa_id,l.id,l.existencia_id,l.caduca_en;
CREATE VIEW v_stock_existencias AS
SELECT e.empresa_id,e.id AS existencia_id,e.bodega_id,e.insumo_id,e.stock_minimo,COALESCE(SUM(l.saldo),0) AS saldo
FROM existencias e LEFT JOIN v_stock_lotes l ON l.empresa_id=e.empresa_id AND l.existencia_id=e.id
GROUP BY e.empresa_id,e.id,e.bodega_id,e.insumo_id,e.stock_minimo;
CREATE VIEW v_cuentas_totales AS
SELECT c.empresa_id,c.id AS cuenta_id,COALESCE(i.total,0) AS total,COALESCE(p.pagado,0)+COALESCE(a.aplicado,0) AS pagado
FROM cuentas c LEFT JOIN (SELECT empresa_id,cuenta_id,SUM(subtotal-descuento+impuesto) total FROM cuentas_items GROUP BY empresa_id,cuenta_id) i ON i.empresa_id=c.empresa_id AND i.cuenta_id=c.id
LEFT JOIN (SELECT empresa_id,cuenta_id,SUM(monto) pagado FROM pagos WHERE estado='CONFIRMADO' GROUP BY empresa_id,cuenta_id) p ON p.empresa_id=c.empresa_id AND p.cuenta_id=c.id
LEFT JOIN (SELECT empresa_id,cuenta_id,SUM(monto) aplicado FROM anticipos_reserva WHERE estado='APLICADO' GROUP BY empresa_id,cuenta_id) a ON a.empresa_id=c.empresa_id AND a.cuenta_id=c.id;
