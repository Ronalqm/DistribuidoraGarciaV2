-- =====================================================================
-- DISTRIBUIDORA GARCIA
-- BASE DE DATOS COMPLETA (Supabase / PostgreSQL)
-- Script unico: tablas + triggers de stock + funciones RPC + vistas + RLS.
-- Ejecutar completo en Supabase > SQL Editor sobre un proyecto vacio.
--
--   PARTE A: Tablas (19)
--   PARTE B: Logica, seguridad y funciones (ver pasos manuales al final)
-- =====================================================================

-- #####################################################################
-- PARTE A: TABLAS
-- #####################################################################

-- ============================================================
-- DISTRIBUIDORA GARCIA
-- BASE DE DATOS POSTGRESQL / SUPABASE
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- 1. PROPIETARIOS
-- ============================================================

CREATE TABLE propietarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(100) NOT NULL UNIQUE,
    descripcion TEXT,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 2. CATEGORIAS
-- ============================================================

CREATE TABLE categorias (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL UNIQUE,
    descripcion TEXT,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 3. PRODUCTOS
-- El stock se controla en unidades individuales.
-- ============================================================

CREATE TABLE productos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    categoria_id BIGINT REFERENCES categorias(id),
    propietario_id UUID REFERENCES propietarios(id),

    codigo_barras VARCHAR(100) UNIQUE,
    nombre_imagen TEXT,
    palabras_clave TEXT[] DEFAULT '{}',

    disponible BOOLEAN NOT NULL DEFAULT TRUE,
    retornable BOOLEAN NOT NULL DEFAULT FALSE,
    monto_garantia NUMERIC(12,2) NOT NULL DEFAULT 0,

    costo_referencia_unidad NUMERIC(12,4) NOT NULL DEFAULT 0,

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (monto_garantia >= 0),
    CHECK (costo_referencia_unidad >= 0)
);

CREATE INDEX idx_productos_nombre
ON productos USING gin (to_tsvector('spanish', nombre));

CREATE INDEX idx_productos_palabras
ON productos USING gin (palabras_clave);

CREATE INDEX idx_productos_categoria
ON productos(categoria_id);

-- ============================================================
-- 4. PRESENTACIONES
-- Una presentación puede ser paquete, caja o unidad.
-- unidades_base indica cuántas unidades individuales contiene.
-- ============================================================

CREATE TABLE presentaciones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    producto_id UUID NOT NULL REFERENCES productos(id),

    nombre VARCHAR(100) NOT NULL,
    unidades_base NUMERIC(12,3) NOT NULL DEFAULT 1,

    precio_venta NUMERIC(12,2) NOT NULL,
    descuento_maximo NUMERIC(12,2) NOT NULL DEFAULT 0,

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(producto_id, nombre),

    CHECK (unidades_base > 0),
    CHECK (precio_venta >= 0),
    CHECK (descuento_maximo >= 0),
    CHECK (descuento_maximo <= precio_venta)
);

CREATE INDEX idx_presentaciones_producto
ON presentaciones(producto_id);

-- ============================================================
-- 5. ROLES
-- ============================================================

CREATE TABLE roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(50) NOT NULL UNIQUE,
    descripcion TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 6. PERFILES
-- Integración con Supabase Auth.
-- El usuario debe existir previamente en auth.users.
-- ============================================================

CREATE TABLE perfiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,

    nombre VARCHAR(100) NOT NULL,
    apellido VARCHAR(100),
    celular VARCHAR(30),

    rol_id UUID REFERENCES roles(id),

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 7. CLIENTES
-- ============================================================

CREATE TABLE clientes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    nombre VARCHAR(200) NOT NULL,
    celular VARCHAR(30),
    documento VARCHAR(30),
    direccion TEXT,

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_clientes_nombre
ON clientes(nombre);

CREATE INDEX idx_clientes_celular
ON clientes(celular);

-- ============================================================
-- 8. PROVEEDORES
-- ============================================================

CREATE TABLE proveedores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    nombre VARCHAR(200) NOT NULL,
    celular VARCHAR(30),
    nit VARCHAR(30),
    direccion TEXT,
    contacto VARCHAR(150),

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 9. ALMACENES
-- ============================================================

CREATE TABLE almacenes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    nombre VARCHAR(100) NOT NULL UNIQUE,
    descripcion TEXT,

    activo BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 10. INVENTARIO
-- Una fila por producto y almacén.
-- ============================================================

CREATE TABLE inventario (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    producto_id UUID NOT NULL REFERENCES productos(id),
    almacen_id UUID NOT NULL REFERENCES almacenes(id),

    stock_actual NUMERIC(14,3) NOT NULL DEFAULT 0,
    stock_minimo NUMERIC(14,3) NOT NULL DEFAULT 0,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(producto_id, almacen_id),

    CHECK (stock_actual >= 0),
    CHECK (stock_minimo >= 0)
);

-- ============================================================
-- 11. VENTAS
-- ============================================================

CREATE TABLE ventas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    codigo VARCHAR(50) NOT NULL UNIQUE,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    cliente_id UUID REFERENCES clientes(id),
    usuario_id UUID REFERENCES perfiles(id),
    almacen_id UUID NOT NULL REFERENCES almacenes(id),

    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    descuento NUMERIC(12,2) NOT NULL DEFAULT 0,
    total NUMERIC(12,2) NOT NULL DEFAULT 0,

    estado VARCHAR(20) NOT NULL DEFAULT 'completada',

    observaciones TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (subtotal >= 0),
    CHECK (descuento >= 0),
    CHECK (total >= 0),
    CHECK (estado IN ('borrador', 'completada', 'anulada'))
);

CREATE INDEX idx_ventas_fecha
ON ventas(fecha);

CREATE INDEX idx_ventas_cliente
ON ventas(cliente_id);

-- ============================================================
-- 12. DETALLE DE VENTAS
-- Se guardan datos históricos del producto y sus precios.
-- ============================================================

CREATE TABLE detalle_ventas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    venta_id UUID NOT NULL REFERENCES ventas(id),
    producto_id UUID NOT NULL REFERENCES productos(id),
    presentacion_id UUID NOT NULL REFERENCES presentaciones(id),

    nombre_producto VARCHAR(200) NOT NULL,
    nombre_presentacion VARCHAR(100) NOT NULL,
    nombre_propietario VARCHAR(100),

    cantidad NUMERIC(12,3) NOT NULL,
    unidades_base NUMERIC(12,3) NOT NULL,

    precio_unitario NUMERIC(12,2) NOT NULL,
    descuento_unitario NUMERIC(12,2) NOT NULL DEFAULT 0,

    costo_unitario NUMERIC(12,4) NOT NULL DEFAULT 0,

    total NUMERIC(12,2) NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (cantidad > 0),
    CHECK (unidades_base > 0),
    CHECK (precio_unitario >= 0),
    CHECK (descuento_unitario >= 0),
    CHECK (descuento_unitario <= precio_unitario),
    CHECK (costo_unitario >= 0),
    CHECK (total >= 0)
);

CREATE INDEX idx_detalle_ventas_venta
ON detalle_ventas(venta_id);

CREATE INDEX idx_detalle_ventas_producto
ON detalle_ventas(producto_id);

-- ============================================================
-- 13. PAGOS
-- ============================================================

CREATE TABLE pagos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    venta_id UUID NOT NULL REFERENCES ventas(id),

    metodo VARCHAR(30) NOT NULL,
    monto NUMERIC(12,2) NOT NULL,

    referencia TEXT,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (monto > 0),
    CHECK (metodo IN ('efectivo', 'qr', 'transferencia', 'otro'))
);

-- ============================================================
-- 14. COMPRAS
-- ============================================================

CREATE TABLE compras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    codigo VARCHAR(50) NOT NULL UNIQUE,

    proveedor_id UUID REFERENCES proveedores(id),
    usuario_id UUID REFERENCES perfiles(id),
    almacen_id UUID NOT NULL REFERENCES almacenes(id),

    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    total NUMERIC(12,2) NOT NULL DEFAULT 0,

    estado VARCHAR(20) NOT NULL DEFAULT 'recibida',

    observaciones TEXT,

    CHECK (subtotal >= 0),
    CHECK (total >= 0),
    CHECK (estado IN ('pendiente', 'recibida', 'anulada'))
);

-- ============================================================
-- 15. DETALLE DE COMPRAS
-- costo_unitario representa el costo por unidad base.
-- ============================================================

CREATE TABLE detalle_compras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    compra_id UUID NOT NULL REFERENCES compras(id),
    producto_id UUID NOT NULL REFERENCES productos(id),
    presentacion_id UUID NOT NULL REFERENCES presentaciones(id),

    nombre_producto VARCHAR(200) NOT NULL,
    nombre_presentacion VARCHAR(100) NOT NULL,

    cantidad NUMERIC(12,3) NOT NULL,
    unidades_base NUMERIC(12,3) NOT NULL,

    costo_unitario NUMERIC(12,4) NOT NULL,

    subtotal NUMERIC(12,2) NOT NULL,

    CHECK (cantidad > 0),
    CHECK (unidades_base > 0),
    CHECK (costo_unitario >= 0),
    CHECK (subtotal >= 0)
);

-- ============================================================
-- 16. MOVIMIENTOS DE INVENTARIO
-- ============================================================

CREATE TABLE movimientos_inventario (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    producto_id UUID NOT NULL REFERENCES productos(id),
    almacen_id UUID NOT NULL REFERENCES almacenes(id),

    tipo VARCHAR(30) NOT NULL,
    cantidad NUMERIC(14,3) NOT NULL,

    referencia_tipo VARCHAR(30),
    referencia_id UUID,

    usuario_id UUID REFERENCES perfiles(id),

    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    observaciones TEXT,

    CHECK (cantidad > 0),

    CHECK (
        tipo IN (
            'entrada',
            'salida',
            'inicial',
            'devolucion',
            'ajuste_positivo',
            'ajuste_negativo'
        )
    )
);

CREATE INDEX idx_movimientos_producto
ON movimientos_inventario(producto_id);

CREATE INDEX idx_movimientos_fecha
ON movimientos_inventario(fecha);

-- ============================================================
-- 17. GARANTIAS
-- ============================================================

CREATE TABLE garantias (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    codigo VARCHAR(50) NOT NULL UNIQUE,

    cliente_id UUID REFERENCES clientes(id),

    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    usuario_id UUID REFERENCES perfiles(id),

    monto_total NUMERIC(12,2) NOT NULL DEFAULT 0,

    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',

    celular VARCHAR(30),
    observaciones TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (monto_total >= 0),

    CHECK (
        estado IN (
            'pendiente',
            'parcial',
            'devuelto',
            'anulada'
        )
    )
);

-- ============================================================
-- 18. DETALLE DE GARANTIAS
-- ============================================================

CREATE TABLE detalle_garantias (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    garantia_id UUID NOT NULL REFERENCES garantias(id),
    producto_id UUID NOT NULL REFERENCES productos(id),

    nombre_producto VARCHAR(200) NOT NULL,

    cantidad NUMERIC(12,3) NOT NULL,
    cantidad_devuelta NUMERIC(12,3) NOT NULL DEFAULT 0,

    monto_unitario NUMERIC(12,2) NOT NULL,

    subtotal NUMERIC(12,2) NOT NULL,

    CHECK (cantidad > 0),
    CHECK (cantidad_devuelta >= 0),
    CHECK (cantidad_devuelta <= cantidad),
    CHECK (monto_unitario >= 0),
    CHECK (subtotal >= 0)
);

-- ============================================================
-- 19. MOVIMIENTOS DE GARANTIAS
-- ============================================================

CREATE TABLE movimientos_garantias (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    garantia_id UUID NOT NULL REFERENCES garantias(id),
    detalle_garantia_id UUID REFERENCES detalle_garantias(id),

    tipo VARCHAR(30) NOT NULL,

    cantidad NUMERIC(12,3) NOT NULL,
    monto NUMERIC(12,2) NOT NULL,

    usuario_id UUID REFERENCES perfiles(id),

    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    observaciones TEXT,

    CHECK (tipo IN ('entrega', 'devolucion', 'ajuste')),
    CHECK (cantidad > 0),
    CHECK (monto >= 0)
);


-- #####################################################################
-- PARTE B: LOGICA, SEGURIDAD Y FUNCIONES RPC
-- #####################################################################
-- ---------------------------------------------------------------------
-- 0. FUNCIONES AUXILIARES DE ROL
-- ---------------------------------------------------------------------
create or replace function public.mi_rol()
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select r.nombre
  from public.perfiles p
  join public.roles r on r.id = p.rol_id
  where p.id = auth.uid() and p.activo
$$;

-- Cualquier usuario activo con rol asignado
create or replace function public.es_staff()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select public.mi_rol() is not null $$;

-- Administrador
create or replace function public.es_admin()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select coalesce(public.mi_rol() = 'administrador', false) $$;

-- Administrador o encargado (gestionan catalogo, compras e inventario)
create or replace function public.es_gestor()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select coalesce(public.mi_rol() in ('administrador','encargado'), false) $$;

-- Administrador, encargado o supervisor (pueden ver reportes completos)
create or replace function public.es_supervisor()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select coalesce(public.mi_rol() in ('administrador','encargado','supervisor'), false) $$;

-- ---------------------------------------------------------------------
-- 1. DATOS INICIALES
-- ---------------------------------------------------------------------
insert into public.roles (nombre, descripcion) values
  ('administrador', 'Acceso completo'),
  ('encargado',     'Gestiona productos, compras e inventario'),
  ('vendedor',      'Registra ventas y garantias, consulta productos'),
  ('supervisor',    'Consulta reportes y supervisa operaciones')
on conflict (nombre) do nothing;

insert into public.almacenes (nombre, descripcion)
values ('Principal', 'Almacen principal')
on conflict (nombre) do nothing;

insert into public.propietarios (nombre) values ('Tienda')
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------
-- 1b. CONFIGURACION (interruptores del sistema)
--     control_stock = false (por defecto): las ventas y compras NO mueven
--     inventario; la disponibilidad la define productos.disponible, como en
--     tu hoja. Cuando cargues el stock inicial, actívalo con:
--         select public.activar_control_stock(true);
-- ---------------------------------------------------------------------
create table if not exists public.configuracion (
  clave      text primary key,
  valor      jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.configuracion (clave, valor)
values ('control_stock', 'false'::jsonb)
on conflict (clave) do nothing;

create or replace function public.control_stock_activo()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((select valor::text = 'true' from public.configuracion where clave = 'control_stock'), false)
$$;

-- Un mismo nombre solo puede repetirse si pertenece a otro propietario
-- (la app identifica un producto por nombre + propiedad).
create unique index if not exists ux_productos_nombre_propietario
  on public.productos (lower(nombre), coalesce(propietario_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------------
-- 2. PERFIL AUTOMATICO AL CREAR UN USUARIO (Supabase Auth)
--    El perfil nace como VENDEDOR e INACTIVO: un admin debe activarlo.
--    Asi, aunque alguien se registre solo, no puede hacer nada.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user_perfil()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.perfiles (id, nombre, rol_id, activo)
  values (
    new.id,
    left(coalesce(
      nullif(new.raw_user_meta_data->>'nombre', ''),
      nullif(new.raw_user_meta_data->>'full_name', ''),
      split_part(coalesce(new.email, 'usuario'), '@', 1)
    ), 100),
    (select id from public.roles where nombre = 'vendedor'),
    false
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created_perfil on auth.users;
create trigger on_auth_user_created_perfil
  after insert on auth.users
  for each row execute function public.handle_new_user_perfil();

-- ---------------------------------------------------------------------
-- 3. UTILIDADES: updated_at, codigos, almacen principal, precio minimo
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists trg_productos_updated on public.productos;
create trigger trg_productos_updated
  before update on public.productos
  for each row execute function public.set_updated_at();

create sequence if not exists public.seq_codigos;

-- Codigos con el mismo formato de tus hojas: V-20260730-133931-042
create or replace function public.generar_codigo(p_prefijo text)
returns text
language sql volatile
set search_path = public, pg_temp
as $$
  select p_prefijo
      || '-' || to_char(now() at time zone 'America/La_Paz', 'YYYYMMDD-HH24MISS')
      || '-' || lpad((nextval('public.seq_codigos') % 1000)::text, 3, '0')
$$;

create or replace function public.almacen_principal()
returns uuid
language sql stable
set search_path = public, pg_temp
as $$
  select id from public.almacenes
  where activo
  order by (nombre = 'Principal') desc, created_at
  limit 1
$$;

-- ATENCION: en tus hojas, "Descuento maximo" se comporta como PRECIO MINIMO
-- permitido (ej. precio 32, "descuento maximo" 31; precio unitario 4,50 con
-- "descuento maximo" 4,50). Por eso presentaciones.descuento_maximo se
-- interpreta aqui como el precio minimo de venta.
-- Si en realidad fuera un monto a restar, cambia SOLO esta funcion por:
--     select p_precio_venta - p_descuento_maximo
create or replace function public.precio_minimo(p_precio_venta numeric, p_descuento_maximo numeric)
returns numeric
language sql immutable
as $$ select p_descuento_maximo $$;

-- ---------------------------------------------------------------------
-- 4. TRIGGERS DE STOCK (los tuyos, corregidos)
--    Cambios respecto a la version original:
--     - SECURITY DEFINER + search_path: funcionan con RLS activado
--     - mensaje de stock insuficiente con nombre, disponible y requerido
--     - compras 'pendiente' ya no fallan (no mueven stock hasta recibirse)
--     - registran el usuario y actualizan el costo de referencia
-- ---------------------------------------------------------------------
create or replace function public.actualizar_stock()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  variacion numeric(14,3);
  v_nombre text;
  v_disponible numeric(14,3);
begin
  if new.tipo in ('entrada', 'inicial', 'devolucion', 'ajuste_positivo') then
    variacion := new.cantidad;
  else
    variacion := -new.cantidad;
  end if;

  if variacion > 0 then
    insert into public.inventario (producto_id, almacen_id, stock_actual)
    values (new.producto_id, new.almacen_id, variacion)
    on conflict (producto_id, almacen_id)
    do update set
      stock_actual = public.inventario.stock_actual + excluded.stock_actual,
      updated_at   = now();
  else
    update public.inventario
       set stock_actual = stock_actual + variacion,
           updated_at   = now()
     where producto_id = new.producto_id
       and almacen_id  = new.almacen_id
       and stock_actual >= abs(variacion);

    if not found then
      select nombre into v_nombre from public.productos where id = new.producto_id;
      select stock_actual into v_disponible
        from public.inventario
       where producto_id = new.producto_id and almacen_id = new.almacen_id;

      raise exception 'Stock insuficiente para "%": disponible % unidades, requerido %',
        v_nombre, trim_scale(coalesce(v_disponible, 0)), trim_scale(abs(variacion))
        using hint = 'STOCK_INSUFICIENTE';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_actualizar_stock on public.movimientos_inventario;
create trigger trg_actualizar_stock
  after insert on public.movimientos_inventario
  for each row execute function public.actualizar_stock();

-- Cada detalle de venta genera una salida de inventario (en unidades base)
create or replace function public.generar_movimiento_venta()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_almacen uuid;
  v_usuario uuid;
begin
  select almacen_id, usuario_id
    into v_almacen, v_usuario
    from public.ventas
   where id = new.venta_id and estado = 'completada';

  if not found then
    raise exception 'La venta no existe o no esta completada';
  end if;

  -- Con el control de stock apagado, las ventas no mueven inventario
  if not public.control_stock_activo() then
    return new;
  end if;

  insert into public.movimientos_inventario
    (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id)
  values
    (new.producto_id, v_almacen, 'salida',
     new.cantidad * new.unidades_base, 'venta', new.venta_id, v_usuario);

  return new;
end $$;

drop trigger if exists trg_venta_inventario on public.detalle_ventas;
create trigger trg_venta_inventario
  after insert on public.detalle_ventas
  for each row execute function public.generar_movimiento_venta();

-- Funcion interna: registra la entrada de stock de un detalle de compra
-- y deja su costo como costo de referencia (ultimo costo de compra).
create or replace function public._entrada_compra(d public.detalle_compras, c public.compras)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.control_stock_activo() then
    insert into public.movimientos_inventario
      (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id)
    values
      (d.producto_id, c.almacen_id, 'entrada',
       d.cantidad * d.unidades_base, 'compra', c.id, c.usuario_id);
  end if;

  -- Ultimo costo de compra como costo de referencia (siempre, haya o no stock).
  -- Si prefieres otro metodo (promedio ponderado, FIFO), cambia esta linea.
  update public.productos
     set costo_referencia_unidad = d.costo_unitario
   where id = d.producto_id;
end $$;

-- Cada detalle de compra RECIBIDA genera una entrada de inventario.
-- Si la compra esta 'pendiente' no mueve stock (se hace en recibir_compra).
create or replace function public.generar_movimiento_compra()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  c public.compras%rowtype;
begin
  select * into c from public.compras where id = new.compra_id;

  if not found then
    raise exception 'La compra no existe';
  end if;

  if c.estado = 'recibida' then
    perform public._entrada_compra(new, c);
  elsif c.estado = 'anulada' then
    raise exception 'No se pueden agregar productos a una compra anulada';
  end if;

  return new;
end $$;

drop trigger if exists trg_compra_inventario on public.detalle_compras;
create trigger trg_compra_inventario
  after insert on public.detalle_compras
  for each row execute function public.generar_movimiento_compra();

-- ---------------------------------------------------------------------
-- 5. PROTECCION DE HISTORICOS
--    Los movimientos y detalles no se editan ni se borran: si algo se
--    edita a mano, el stock queda desincronizado. Se corrige con
--    anulaciones o ajustes. (TRUNCATE no se bloquea: ver reset de pruebas
--    al final del script.)
-- ---------------------------------------------------------------------
create or replace function public.bloquear_modificacion()
returns trigger language plpgsql as $$
begin
  raise exception 'No se permite editar ni borrar registros historicos de "%": use anulaciones o ajustes', tg_table_name;
end $$;

do $$
declare t text;
begin
  -- Solo insercion
  foreach t in array array['movimientos_inventario','detalle_ventas','detalle_compras','movimientos_garantias','pagos']
  loop
    execute format('drop trigger if exists trg_inmutable on public.%I', t);
    execute format('create trigger trg_inmutable before update or delete on public.%I
                    for each row execute function public.bloquear_modificacion()', t);
  end loop;
  -- Se pueden actualizar (estado) pero no borrar
  foreach t in array array['ventas','compras','garantias']
  loop
    execute format('drop trigger if exists trg_no_borrar on public.%I', t);
    execute format('create trigger trg_no_borrar before delete on public.%I
                    for each row execute function public.bloquear_modificacion()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. FUNCIONES RPC (cada una es UNA transaccion: si algo falla, todo se revierte)
-- ---------------------------------------------------------------------

-- ===== VENTAS =========================================================
-- Ejemplo desde supabase-js:
--   const { data, error } = await supabase.rpc('crear_venta', {
--     p_items: [
--       { presentacion_id: '<uuid>', cantidad: 2 },
--       { presentacion_id: '<uuid>', cantidad: 1, precio_unitario: 30 }  // precio opcional
--     ],
--     p_cliente_id: null,                                   // opcional
--     p_pagos: [{ metodo: 'efectivo', monto: 94 }]          // opcional (si no, efectivo por el total)
--   })
--   // data = { id, codigo, total }
-- Errores de stock: error.hint === 'STOCK_INSUFICIENTE'
drop function if exists public.crear_venta(jsonb, uuid, uuid, jsonb, text);

create or replace function public.crear_venta(
  p_items jsonb,
  p_cliente_id uuid default null,
  p_almacen_id uuid default null,
  p_pagos jsonb default null,
  p_observaciones text default null,
  p_codigo text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_almacen   uuid;
  v_venta_id  uuid;
  v_codigo    text;
  v_ex        record;
  it          jsonb;
  pr          record;
  v_pago      jsonb;
  v_cant      numeric(12,3);
  v_pedido    numeric(12,2);   -- precio final por presentacion
  v_unit      numeric(12,2);   -- precio de lista aplicado
  v_desc      numeric(12,2);   -- descuento por presentacion
  v_min       numeric(12,2);
  v_costo     numeric(12,4);   -- costo por presentacion
  v_prop      boolean;
  v_pack_precio numeric;
  v_pack_unid   numeric;
  v_subtotal  numeric(12,2) := 0;
  v_descuento numeric(12,2) := 0;
  v_total     numeric(12,2);
  v_pagado    numeric(12,2) := 0;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos';
  end if;

  v_almacen := coalesce(p_almacen_id, public.almacen_principal());
  if v_almacen is null or not exists (select 1 from public.almacenes where id = v_almacen and activo) then
    raise exception 'Almacen no valido';
  end if;

  -- Codigo generado por la app (permite reintentar sin duplicar la venta)
  v_codigo := nullif(trim(p_codigo), '');
  if v_codigo is not null and v_codigo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'Codigo de venta invalido';
  end if;
  if v_codigo is null then
    v_codigo := public.generar_codigo('V');
  end if;

  select id, total, usuario_id into v_ex from public.ventas where codigo = v_codigo;
  if found then
    if v_ex.usuario_id = auth.uid() then
      -- reintento del mismo usuario: la venta ya estaba registrada
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'total', v_ex.total, 'existente', true);
    end if;
    -- otro usuario genero el mismo codigo en el mismo segundo: se asigna uno nuevo
    v_codigo := v_codigo || '-' || lpad((nextval('public.seq_codigos') % 1000)::text, 3, '0');
  end if;

  begin
    insert into public.ventas (codigo, cliente_id, usuario_id, almacen_id, estado, observaciones)
    values (v_codigo, p_cliente_id, auth.uid(), v_almacen, 'completada', p_observaciones)
    returning id into v_venta_id;
  exception when unique_violation then
    -- doble envio simultaneo del mismo usuario
    select id, total into v_ex from public.ventas where codigo = v_codigo and usuario_id = auth.uid();
    if found then
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'total', v_ex.total, 'existente', true);
    end if;
    raise;
  end;

  for it in select * from jsonb_array_elements(p_items) loop
    v_cant := (it->>'cantidad')::numeric;
    if v_cant is null or v_cant <= 0 then
      raise exception 'Cantidad invalida en el producto %', coalesce(it->>'presentacion_id', '?');
    end if;

    select pe.id as presentacion_id, pe.producto_id, pe.nombre as presentacion,
           pe.unidades_base, pe.precio_venta, pe.descuento_maximo,
           p.nombre as producto, p.costo_referencia_unidad,
           o.nombre as propietario
      into pr
      from public.presentaciones pe
      join public.productos p on p.id = pe.producto_id
      left join public.propietarios o on o.id = p.propietario_id
     where pe.id = nullif(it->>'presentacion_id', '')::uuid
       and pe.activo and p.activo;

    if not found then
      raise exception 'La presentacion % no existe o esta inactiva', coalesce(it->>'presentacion_id', '?');
    end if;

    v_prop   := coalesce((it->>'proporcional')::boolean, false);
    v_pedido := coalesce(nullif(it->>'precio_unitario', '')::numeric, pr.precio_venta);
    v_min    := public.precio_minimo(pr.precio_venta, pr.descuento_maximo);

    -- Modo proporcional: una unidad a (precio del paquete / unidades del paquete),
    -- redondeado a 0,10 hacia abajo, puede quedar bajo el minimo de la unidad.
    if v_prop and pr.unidades_base = 1 then
      select pe2.precio_venta, pe2.unidades_base
        into v_pack_precio, v_pack_unid
        from public.presentaciones pe2
       where pe2.producto_id = pr.producto_id and pe2.activo and pe2.unidades_base > 1
       order by pe2.unidades_base desc
       limit 1;
      if v_pack_unid is not null then
        v_min := least(v_min, floor(v_pack_precio / v_pack_unid * 10) / 10);
      end if;
    end if;

    if v_pedido < v_min and not public.es_admin() then
      raise exception 'Precio % menor al minimo permitido (%) para % - %',
        trim_scale(v_pedido), trim_scale(v_min), pr.producto, pr.presentacion;
    end if;

    v_unit  := greatest(pr.precio_venta, v_pedido);
    v_desc  := v_unit - v_pedido;
    -- costo por presentacion (el costo de referencia esta por unidad base)
    v_costo := round(coalesce(pr.costo_referencia_unidad, 0) * pr.unidades_base, 4);

    insert into public.detalle_ventas
      (venta_id, producto_id, presentacion_id, nombre_producto, nombre_presentacion, nombre_propietario,
       cantidad, unidades_base, precio_unitario, descuento_unitario, costo_unitario, total)
    values
      (v_venta_id, pr.producto_id, pr.presentacion_id, pr.producto, pr.presentacion, pr.propietario,
       v_cant, pr.unidades_base, v_unit, v_desc, v_costo,
       round(v_cant * v_unit, 2) - round(v_cant * v_desc, 2));
    -- si el control de stock esta activo, trg_venta_inventario descuenta el stock aqui

    v_subtotal  := v_subtotal  + round(v_cant * v_unit, 2);
    v_descuento := v_descuento + round(v_cant * v_desc, 2);
  end loop;

  v_total := v_subtotal - v_descuento;

  if p_pagos is null or jsonb_array_length(p_pagos) = 0 then
    if v_total > 0 then
      insert into public.pagos (venta_id, metodo, monto) values (v_venta_id, 'efectivo', v_total);
    end if;
  else
    for v_pago in select * from jsonb_array_elements(p_pagos) loop
      insert into public.pagos (venta_id, metodo, monto, referencia)
      values (v_venta_id, v_pago->>'metodo', (v_pago->>'monto')::numeric, v_pago->>'referencia');
      v_pagado := v_pagado + (v_pago->>'monto')::numeric;
    end loop;
    if v_pagado <> v_total then
      raise exception 'Los pagos (%) no coinciden con el total de la venta (%)',
        trim_scale(v_pagado), trim_scale(v_total);
    end if;
  end if;

  update public.ventas
     set subtotal = v_subtotal, descuento = v_descuento, total = v_total
   where id = v_venta_id;

  return jsonb_build_object('id', v_venta_id, 'codigo', v_codigo, 'total', v_total);
end $$;

-- Anula una venta y devuelve el stock (solo administrador)
create or replace function public.anular_venta(p_venta_id uuid, p_motivo text default null)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v public.ventas%rowtype;
  d record;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede anular ventas' using errcode = '42501';
  end if;

  select * into v from public.ventas where id = p_venta_id for update;
  if not found then
    raise exception 'Venta no encontrada';
  end if;
  if v.estado <> 'completada' then
    raise exception 'La venta ya esta %', v.estado;
  end if;

  update public.ventas
     set estado = 'anulada',
         observaciones = concat_ws(E'\n', observaciones, 'ANULADA: ' || coalesce(p_motivo, 'sin motivo'))
   where id = p_venta_id;

  -- Solo se devuelve stock si la venta lo habia descontado
  if exists (select 1 from public.movimientos_inventario
              where referencia_tipo = 'venta' and referencia_id = v.id) then
    for d in
      select producto_id, cantidad * unidades_base as unidades
        from public.detalle_ventas where venta_id = p_venta_id
    loop
      insert into public.movimientos_inventario
        (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id, observaciones)
      values
        (d.producto_id, v.almacen_id, 'devolucion', d.unidades, 'anulacion_venta', v.id, auth.uid(), p_motivo);
    end loop;
  end if;
end $$;

-- ===== COMPRAS ========================================================
-- p_items: [{ presentacion_id, cantidad, costo_presentacion }]
--   costo_presentacion = lo que pagas por UNA presentacion (ej. un paquete).
-- p_estado: 'recibida' (entra al stock ya) o 'pendiente' (entra al llamar recibir_compra).
create or replace function public.crear_compra(
  p_items jsonb,
  p_proveedor_id uuid default null,
  p_almacen_id uuid default null,
  p_estado text default 'recibida',
  p_observaciones text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_almacen   uuid;
  v_compra_id uuid;
  v_codigo    text;
  it          jsonb;
  pr          record;
  v_cant      numeric(12,3);
  v_costo_pres numeric(12,2);
  v_total     numeric(12,2) := 0;
begin
  if not public.es_gestor() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_estado not in ('recibida', 'pendiente') then
    raise exception 'Estado de compra invalido: % (use recibida o pendiente)', p_estado;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La compra no tiene productos';
  end if;

  v_almacen := coalesce(p_almacen_id, public.almacen_principal());
  if v_almacen is null or not exists (select 1 from public.almacenes where id = v_almacen and activo) then
    raise exception 'Almacen no valido';
  end if;

  v_codigo := public.generar_codigo('C');

  insert into public.compras (codigo, proveedor_id, usuario_id, almacen_id, estado, observaciones)
  values (v_codigo, p_proveedor_id, auth.uid(), v_almacen, p_estado, p_observaciones)
  returning id into v_compra_id;

  for it in select * from jsonb_array_elements(p_items) loop
    v_cant       := (it->>'cantidad')::numeric;
    v_costo_pres := (it->>'costo_presentacion')::numeric;
    if v_cant is null or v_cant <= 0 or v_costo_pres is null or v_costo_pres < 0 then
      raise exception 'Cantidad o costo invalido en %', coalesce(it->>'presentacion_id', '?');
    end if;

    select pe.id as presentacion_id, pe.producto_id, pe.nombre as presentacion,
           pe.unidades_base, p.nombre as producto
      into pr
      from public.presentaciones pe
      join public.productos p on p.id = pe.producto_id
     where pe.id = (it->>'presentacion_id')::uuid;

    if not found then
      raise exception 'La presentacion % no existe', coalesce(it->>'presentacion_id', '?');
    end if;

    insert into public.detalle_compras
      (compra_id, producto_id, presentacion_id, nombre_producto, nombre_presentacion,
       cantidad, unidades_base, costo_unitario, subtotal)
    values
      (v_compra_id, pr.producto_id, pr.presentacion_id, pr.producto, pr.presentacion,
       v_cant, pr.unidades_base, round(v_costo_pres / pr.unidades_base, 4),
       round(v_cant * v_costo_pres, 2));
    -- si la compra es 'recibida', trg_compra_inventario suma el stock aqui

    v_total := v_total + round(v_cant * v_costo_pres, 2);
  end loop;

  update public.compras set subtotal = v_total, total = v_total where id = v_compra_id;

  return jsonb_build_object('id', v_compra_id, 'codigo', v_codigo, 'total', v_total);
end $$;

-- Marca como recibida una compra pendiente y suma el stock
create or replace function public.recibir_compra(p_compra_id uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  c public.compras%rowtype;
  d public.detalle_compras%rowtype;
begin
  if not public.es_gestor() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into c from public.compras where id = p_compra_id for update;
  if not found then raise exception 'Compra no encontrada'; end if;
  if c.estado <> 'pendiente' then
    raise exception 'Solo se pueden recibir compras pendientes (estado actual: %)', c.estado;
  end if;

  update public.compras set estado = 'recibida' where id = c.id;
  c.estado := 'recibida';

  for d in select * from public.detalle_compras where compra_id = c.id loop
    perform public._entrada_compra(d, c);
  end loop;
end $$;

-- Anula una compra; si ya entro al stock, lo descuenta (falla si ya se vendio)
create or replace function public.anular_compra(p_compra_id uuid, p_motivo text default null)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  c public.compras%rowtype;
  d record;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede anular compras' using errcode = '42501';
  end if;

  select * into c from public.compras where id = p_compra_id for update;
  if not found then raise exception 'Compra no encontrada'; end if;
  if c.estado = 'anulada' then raise exception 'La compra ya esta anulada'; end if;

  update public.compras
     set estado = 'anulada',
         observaciones = concat_ws(E'\n', observaciones, 'ANULADA: ' || coalesce(p_motivo, 'sin motivo'))
   where id = c.id;

  -- Solo se descuenta stock si la compra lo habia sumado
  if exists (select 1 from public.movimientos_inventario
              where referencia_tipo = 'compra' and referencia_id = c.id) then
    for d in
      select producto_id, cantidad * unidades_base as unidades
        from public.detalle_compras where compra_id = c.id
    loop
      insert into public.movimientos_inventario
        (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id, observaciones)
      values
        (d.producto_id, c.almacen_id, 'salida', d.unidades, 'anulacion_compra', c.id, auth.uid(), p_motivo);
    end loop;
  end if;
end $$;

-- ===== GARANTIAS ======================================================
-- p_items: [{ producto_id, cantidad, monto_unitario (opcional) }]
-- monto_unitario por defecto = productos.monto_garantia. Solo productos retornables.
-- Indica p_cliente_id, o bien p_nombre + p_celular (se busca o crea el cliente).
drop function if exists public.registrar_garantia(jsonb, uuid, text, text, text);

create or replace function public.registrar_garantia(
  p_items jsonb,
  p_cliente_id uuid default null,
  p_nombre text default null,
  p_celular text default null,
  p_observaciones text default null,
  p_codigo text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_cliente   uuid := p_cliente_id;
  v_garantia  uuid;
  v_codigo    text;
  v_ex        record;
  v_det_id    uuid;
  v_nom       text;
  it          jsonb;
  pr          record;
  v_cant      numeric(12,3);
  v_monto_u   numeric(12,2);
  v_sub       numeric(12,2);
  v_total     numeric(12,2) := 0;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La garantia no tiene productos';
  end if;

  -- Codigo generado por la app (permite reintentar sin duplicar la garantia)
  v_codigo := nullif(trim(p_codigo), '');
  if v_codigo is not null and v_codigo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'Codigo de garantia invalido';
  end if;
  if v_codigo is null then
    v_codigo := public.generar_codigo('G');
  end if;

  select id, monto_total, usuario_id into v_ex from public.garantias where codigo = v_codigo;
  if found then
    if v_ex.usuario_id = auth.uid() then
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'monto_total', v_ex.monto_total, 'existente', true);
    end if;
    v_codigo := v_codigo || '-' || lpad((nextval('public.seq_codigos') % 1000)::text, 3, '0');
  end if;

  if v_cliente is null then
    if nullif(trim(p_nombre), '') is null then
      raise exception 'Indique el cliente o el nombre del garante';
    end if;
    select id into v_cliente
      from public.clientes
     where activo
       and lower(nombre) = lower(trim(p_nombre))
       and coalesce(celular, '') = coalesce(trim(p_celular), '')
     limit 1;
    if v_cliente is null then
      insert into public.clientes (nombre, celular)
      values (trim(p_nombre), nullif(trim(p_celular), ''))
      returning id into v_cliente;
    end if;
  end if;

  begin
    insert into public.garantias (codigo, cliente_id, usuario_id, celular, observaciones)
    values (v_codigo, v_cliente, auth.uid(), nullif(trim(p_celular), ''), p_observaciones)
    returning id into v_garantia;
  exception when unique_violation then
    select id, monto_total into v_ex from public.garantias where codigo = v_codigo and usuario_id = auth.uid();
    if found then
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'monto_total', v_ex.monto_total, 'existente', true);
    end if;
    raise;
  end;

  for it in select * from jsonb_array_elements(p_items) loop
    v_cant := (it->>'cantidad')::numeric;
    if v_cant is null or v_cant <= 0 then
      raise exception 'Cantidad invalida en la garantia';
    end if;

    v_nom := nullif(trim(it->>'producto'), '');

    if nullif(it->>'producto_id', '') is not null then
      select id, nombre, retornable, monto_garantia
        into pr
        from public.productos
       where id = (it->>'producto_id')::uuid and activo;
      if not found then
        raise exception 'El producto % no existe o esta inactivo', it->>'producto_id';
      end if;
    elsif v_nom is not null then
      -- Producto escrito por el usuario: se busca por nombre (sin distinguir mayusculas)
      select id, nombre, retornable, monto_garantia
        into pr
        from public.productos
       where lower(nombre) = lower(v_nom) and activo
       order by retornable desc, created_at
       limit 1;
      if not found then
        -- No existe: se registra como envase retornable nuevo (no aparece en la venta)
        insert into public.categorias (nombre) values ('Envases retornables') on conflict (nombre) do nothing;
        insert into public.propietarios (nombre) values ('Tienda') on conflict (nombre) do nothing;
        insert into public.productos (nombre, categoria_id, propietario_id, nombre_imagen, retornable, disponible)
        values (v_nom,
                (select id from public.categorias where nombre = 'Envases retornables'),
                (select id from public.propietarios where nombre = 'Tienda'),
                v_nom, true, false)
        returning id, nombre, retornable, monto_garantia into pr;
      end if;
    else
      raise exception 'Indique el producto de la garantia';
    end if;

    if not pr.retornable then
      raise exception '"%" no es un producto retornable', pr.nombre;
    end if;

    -- Monto: por unidad (monto_unitario), total de la linea (monto) o el del producto
    if nullif(it->>'monto', '') is not null then
      v_sub     := round((it->>'monto')::numeric, 2);
      v_monto_u := round(v_sub / v_cant, 2);
    else
      v_monto_u := coalesce(nullif(it->>'monto_unitario', '')::numeric, pr.monto_garantia);
      v_sub     := round(v_cant * coalesce(v_monto_u, 0), 2);
    end if;
    if v_monto_u is null or v_monto_u <= 0 or v_sub <= 0 then
      raise exception 'Defina el monto de garantia de "%"', pr.nombre;
    end if;

    -- Primera vez que se conoce el monto de este envase: queda como valor por defecto
    update public.productos set monto_garantia = v_monto_u where id = pr.id and monto_garantia = 0;

    insert into public.detalle_garantias
      (garantia_id, producto_id, nombre_producto, cantidad, monto_unitario, subtotal)
    values
      (v_garantia, pr.id, pr.nombre, v_cant, v_monto_u, v_sub)
    returning id into v_det_id;

    insert into public.movimientos_garantias
      (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id)
    values
      (v_garantia, v_det_id, 'entrega', v_cant, v_sub, auth.uid());

    v_total := v_total + v_sub;
  end loop;

  update public.garantias set monto_total = v_total where id = v_garantia;

  return jsonb_build_object('id', v_garantia, 'codigo', v_codigo,
                            'cliente_id', v_cliente, 'monto_total', v_total);
end $$;

-- Funcion interna: devuelve parte (o todo) de un detalle de garantia
create or replace function public._devolver_detalle(
  p_garantia_id uuid, p_detalle_id uuid, p_cant numeric, p_usuario uuid, p_obs text
) returns numeric
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  d public.detalle_garantias%rowtype;
  v_monto numeric(12,2);
begin
  select * into d
    from public.detalle_garantias
   where id = p_detalle_id and garantia_id = p_garantia_id
   for update;
  if not found then
    raise exception 'El detalle de garantia no pertenece a esta garantia';
  end if;
  if p_cant is null or p_cant <= 0 then
    raise exception 'Cantidad invalida';
  end if;
  if p_cant > d.cantidad - d.cantidad_devuelta then
    raise exception 'No se pueden devolver % de "%": pendiente %',
      trim_scale(p_cant), d.nombre_producto, trim_scale(d.cantidad - d.cantidad_devuelta);
  end if;

  v_monto := round(p_cant * d.monto_unitario, 2);

  update public.detalle_garantias
     set cantidad_devuelta = cantidad_devuelta + p_cant
   where id = d.id;

  insert into public.movimientos_garantias
    (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
  values
    (d.garantia_id, d.id, 'devolucion', p_cant, v_monto, p_usuario, p_obs);

  return v_monto;
end $$;

-- Devuelve una garantia. Sin p_items = devolucion total de lo pendiente.
-- Con p_items: [{ detalle_garantia_id, cantidad }] = devolucion parcial.
create or replace function public.devolver_garantia(
  p_garantia_id uuid,
  p_items jsonb default null,
  p_observaciones text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g public.garantias%rowtype;
  d record;
  it jsonb;
  v_devuelto numeric(12,2) := 0;
  v_estado text;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into g from public.garantias where id = p_garantia_id for update;
  if not found then raise exception 'Garantia no encontrada'; end if;
  if g.estado in ('devuelto', 'anulada') then
    raise exception 'La garantia ya esta cerrada (estado: %)', g.estado;
  end if;

  if p_items is null then
    for d in
      select id, cantidad - cantidad_devuelta as pendiente
        from public.detalle_garantias
       where garantia_id = g.id and cantidad_devuelta < cantidad
    loop
      v_devuelto := v_devuelto
        + public._devolver_detalle(g.id, d.id, d.pendiente, auth.uid(), p_observaciones);
    end loop;
  else
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'Lista de devolucion vacia';
    end if;
    for it in select * from jsonb_array_elements(p_items) loop
      v_devuelto := v_devuelto
        + public._devolver_detalle(g.id, (it->>'detalle_garantia_id')::uuid,
                                   (it->>'cantidad')::numeric, auth.uid(), p_observaciones);
    end loop;
  end if;

  if not exists (select 1 from public.detalle_garantias
                  where garantia_id = g.id and cantidad_devuelta < cantidad) then
    v_estado := 'devuelto';
  elsif exists (select 1 from public.detalle_garantias
                 where garantia_id = g.id and cantidad_devuelta > 0) then
    v_estado := 'parcial';
  else
    v_estado := 'pendiente';
  end if;

  update public.garantias set estado = v_estado where id = g.id;

  return jsonb_build_object('estado', v_estado, 'monto_devuelto', v_devuelto);
end $$;

-- ===== INVENTARIO =====================================================
-- p_cantidad en UNIDADES BASE, con signo (+ entra, - sale).
-- p_es_inicial = true para cargar el stock de arranque (tipo 'inicial').
create or replace function public.ajustar_inventario(
  p_producto_id uuid,
  p_cantidad numeric,
  p_almacen_id uuid default null,
  p_observaciones text default null,
  p_es_inicial boolean default false
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_almacen uuid := coalesce(p_almacen_id, public.almacen_principal());
  v_tipo text;
begin
  if not public.es_gestor() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_cantidad is null or p_cantidad = 0 then
    raise exception 'La cantidad no puede ser 0';
  end if;
  if p_es_inicial and p_cantidad < 0 then
    raise exception 'El stock inicial debe ser positivo';
  end if;

  v_tipo := case
    when p_es_inicial then 'inicial'
    when p_cantidad > 0 then 'ajuste_positivo'
    else 'ajuste_negativo'
  end;

  insert into public.movimientos_inventario
    (producto_id, almacen_id, tipo, cantidad, referencia_tipo, usuario_id, observaciones)
  values
    (p_producto_id, v_almacen, v_tipo, abs(p_cantidad), 'ajuste', auth.uid(), p_observaciones);
end $$;

-- Devuelve una garantia por su codigo (repetible: si ya estaba devuelta, no falla)
create or replace function public.devolver_garantia_codigo(p_codigo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g public.garantias%rowtype;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into g from public.garantias where codigo = p_codigo;
  if not found then
    raise exception 'Garantia no encontrada';
  end if;
  if g.estado = 'devuelto' then
    return jsonb_build_object('success', true, 'estado', 'devuelto', 'yaDevuelta', true);
  end if;

  return public.devolver_garantia(g.id) || jsonb_build_object('success', true);
end $$;

-- Enciende o apaga el control de stock (solo administrador)
create or replace function public.activar_control_stock(p_activo boolean)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede cambiar el control de stock' using errcode = '42501';
  end if;
  update public.configuracion
     set valor = to_jsonb(p_activo), updated_at = now()
   where clave = 'control_stock';
end $$;

-- Catalogo PUBLICO (clientes sin sesion): una fila por producto, SIN costos.
-- "descuento_maximo" se muestra en el catalogo como precio de oferta.
create or replace function public.catalogo_publico()
returns table (
  nombre text, categoria text,
  precio_venta numeric, descuento_maximo numeric,
  precio_venta_unidad numeric, descuento_maximo_unidad numeric,
  nro_unidades int, nombre_imagen text, palabras_clave text, disponible int
)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p.nombre::text, c.nombre::text,
         pk.precio_venta, pk.descuento_maximo,
         un.precio_venta, un.descuento_maximo,
         coalesce(pk.unidades_base, 1)::int,
         p.nombre_imagen,
         array_to_string(p.palabras_clave, ', '),
         case when (case when public.control_stock_activo()
                         then coalesce(s.stock, 0) >= pk.unidades_base
                         else p.disponible end)
              then 1 else 0 end
    from public.productos p
    left join public.categorias c on c.id = p.categoria_id
    join lateral (
      select pe.* from public.presentaciones pe
       where pe.producto_id = p.id and pe.activo
       order by pe.unidades_base desc limit 1
    ) pk on true
    left join lateral (
      select pe.* from public.presentaciones pe
       where pe.producto_id = p.id and pe.activo and pe.unidades_base = 1 and pk.unidades_base > 1
       limit 1
    ) un on true
    left join (
      select producto_id, sum(stock_actual) as stock from public.inventario group by producto_id
    ) s on s.producto_id = p.id
   where p.activo
   order by c.nombre, p.nombre
$$;

-- Reporte del dia con el formato que espera reportes.js.
-- Sin fecha: usa el ultimo dia con ventas. Ganancia = venta - costo congelado.
create or replace function public.reporte_dia(p_fecha date default null)
returns jsonb
language plpgsql stable
set search_path = public, pg_temp
as $$
declare
  v_dia date := p_fecha;
  v_res jsonb;
begin
  if v_dia is null then
    select max((fecha at time zone 'America/La_Paz')::date) into v_dia
      from public.ventas where estado = 'completada';
  end if;

  if v_dia is null then
    return jsonb_build_object('success', true, 'fecha', null,
      'resumen', jsonb_build_object('totalVentas', 0, 'ganancia', 0, 'cantidad', 0),
      'ventas', '[]'::jsonb, 'propiedades', '[]'::jsonb);
  end if;

  with l as (
    select v.codigo, v.fecha,
           coalesce(nullif(d.nombre_propietario, ''), 'Sin propiedad') as propiedad,
           d.nombre_producto || ' - ' || d.nombre_presentacion as detalle,
           d.cantidad,
           d.precio_unitario - d.descuento_unitario as precio,
           d.total,
           d.total - round(d.cantidad * d.costo_unitario, 2) as ganancia
      from public.ventas v
      join public.detalle_ventas d on d.venta_id = v.id
     where v.estado = 'completada'
       and (v.fecha at time zone 'America/La_Paz')::date = v_dia
  )
  select jsonb_build_object(
    'success', true,
    'fecha', to_char(v_dia, 'DD/MM/YYYY'),
    'resumen', (select jsonb_build_object('totalVentas', coalesce(sum(total), 0),
                                          'ganancia', coalesce(sum(ganancia), 0),
                                          'cantidad', coalesce(sum(cantidad), 0)) from l),
    'ventas', (select coalesce(jsonb_agg(jsonb_build_object(
                 'codigoVenta', codigo,
                 'fecha', to_char(fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS'),
                 'detalle', detalle, 'cantidad', cantidad, 'precioUnitario', precio,
                 'total', total, 'propiedad', propiedad) order by fecha), '[]'::jsonb) from l),
    'propiedades', (select coalesce(jsonb_agg(q.p order by q.t desc), '[]'::jsonb) from (
        select sum(total) as t,
               jsonb_build_object(
                 'propiedad', propiedad, 'totalVentas', sum(total),
                 'ganancia', sum(ganancia), 'cantidad', sum(cantidad),
                 'ventas', jsonb_agg(jsonb_build_object(
                   'codigoVenta', codigo,
                   'fecha', to_char(fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS'),
                   'detalle', detalle, 'cantidad', cantidad, 'precioUnitario', precio,
                   'total', total, 'propiedad', propiedad) order by fecha)) as p
          from l group by propiedad) q)
  ) into v_res;

  return v_res;
end $$;

-- ---------------------------------------------------------------------
-- 7. VISTAS
-- ---------------------------------------------------------------------
-- Catalogo para la pantalla de venta: una fila por presentacion con stock.
-- "disponible" (calculado) reemplaza al "Disponible 1/0" de tu hoja.
drop view if exists public.v_productos_pos;
create view public.v_productos_pos
with (security_invoker = true) as
select
  pe.id            as presentacion_id,
  p.id             as producto_id,
  p.nombre         as producto,
  pe.nombre        as presentacion,
  pe.unidades_base,
  pe.precio_venta,
  public.precio_minimo(pe.precio_venta, pe.descuento_maximo) as precio_minimo,
  c.nombre         as categoria,
  o.nombre         as propietario,
  p.nombre_imagen,
  p.palabras_clave,
  p.codigo_barras,
  p.retornable,
  p.monto_garantia,
  coalesce(s.stock_unidades, 0)                                   as stock_unidades,
  floor(coalesce(s.stock_unidades, 0) / pe.unidades_base)         as stock_presentaciones,
  -- con control de stock apagado manda el interruptor manual productos.disponible
  case when public.control_stock_activo()
       then coalesce(s.stock_unidades, 0) >= pe.unidades_base
       else p.disponible end                                      as disponible
from public.presentaciones pe
join public.productos p        on p.id = pe.producto_id
left join public.categorias c  on c.id = p.categoria_id
left join public.propietarios o on o.id = p.propietario_id
left join (
  select producto_id, sum(stock_actual) as stock_unidades
  from public.inventario group by producto_id
) s on s.producto_id = p.id
where pe.activo and p.activo;

-- Reporte de ventas con ganancia real (usa el costo congelado en la venta)
drop view if exists public.v_ventas_detalle;
create view public.v_ventas_detalle
with (security_invoker = true) as
select
  v.id as venta_id, v.codigo, v.fecha, v.estado, v.usuario_id, v.cliente_id,
  d.nombre_producto, d.nombre_presentacion, d.nombre_propietario as propietario, d.cantidad,
  d.precio_unitario, d.descuento_unitario, d.total,
  round(d.cantidad * d.costo_unitario, 2)            as costo_total,
  d.total - round(d.cantidad * d.costo_unitario, 2)  as ganancia
from public.ventas v
join public.detalle_ventas d on d.venta_id = v.id;

-- Historial plano para historial.html (una fila por producto vendido)
create or replace view public.v_historial_app
with (security_invoker = true) as
select
  v.codigo,
  v.fecha,
  to_char(v.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_texto,
  coalesce(d.nombre_propietario, '')                  as propietario,
  d.nombre_producto || ' - ' || d.nombre_presentacion as detalle_texto,
  d.cantidad,
  d.precio_unitario - d.descuento_unitario            as precio_unitario,
  d.total
from public.ventas v
join public.detalle_ventas d on d.venta_id = v.id
where v.estado = 'completada';

-- Garantias para garantias.html (la pantalla solo conoce Pendiente / Devuelto)
create or replace view public.v_garantias_app
with (security_invoker = true) as
select
  g.codigo,
  g.fecha,
  to_char(g.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_texto,
  dg.nombre_producto                                  as producto,
  coalesce(cl.nombre, '')                             as garante,
  coalesce(g.celular, cl.celular, '')                 as celular,
  dg.cantidad,
  dg.subtotal                                         as monto,
  case when g.estado = 'devuelto' then 'Devuelto' else 'Pendiente' end as estado
from public.garantias g
join public.detalle_garantias dg on dg.garantia_id = g.id
left join public.clientes cl     on cl.id = g.cliente_id
where g.estado <> 'anulada';

-- Garantias pendientes (cuanto dinero retenido y por quien)
create or replace view public.v_garantias_pendientes
with (security_invoker = true) as
select
  g.id as garantia_id, g.codigo, g.fecha, g.estado,
  cl.nombre as cliente, coalesce(cl.celular, g.celular) as celular,
  dg.nombre_producto,
  dg.cantidad - dg.cantidad_devuelta                       as cantidad_pendiente,
  (dg.cantidad - dg.cantidad_devuelta) * dg.monto_unitario as monto_pendiente
from public.garantias g
join public.detalle_garantias dg on dg.garantia_id = g.id
left join public.clientes cl     on cl.id = g.cliente_id
where g.estado in ('pendiente', 'parcial')
  and dg.cantidad_devuelta < dg.cantidad;

-- ---------------------------------------------------------------------
-- 8. SEGURIDAD (RLS)
--    Sin RLS, cualquiera con la anon key de tu proyecto podria leer y
--    modificar todas las tablas. Aqui queda TODO cerrado salvo lo que
--    cada rol necesita. Las escrituras de ventas/compras/garantias/stock
--    solo ocurren por las funciones RPC de arriba.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'propietarios','categorias','productos','presentaciones','roles','perfiles',
    'clientes','proveedores','almacenes','inventario','ventas','detalle_ventas',
    'pagos','compras','detalle_compras','movimientos_inventario','garantias',
    'detalle_garantias','movimientos_garantias','configuracion'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    -- anon (sin sesion) no accede a nada; authenticated no necesita truncate/references/trigger
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
  end loop;
end $$;

revoke all on public.v_productos_pos, public.v_ventas_detalle, public.v_garantias_pendientes,
  public.v_historial_app, public.v_garantias_app from anon;

-- Catalogo: todos los usuarios activos leen; gestor escribe; solo admin borra
do $$
declare t text;
begin
  foreach t in array array['propietarios','categorias','productos','presentaciones'] loop
    execute format('drop policy if exists "%1$s_select" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_insert" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_update" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_delete" on public.%1$s', t);
    execute format('create policy "%1$s_select" on public.%1$s for select to authenticated using ((select public.es_staff()))', t);
    execute format('create policy "%1$s_insert" on public.%1$s for insert to authenticated with check ((select public.es_gestor()))', t);
    execute format('create policy "%1$s_update" on public.%1$s for update to authenticated using ((select public.es_gestor())) with check ((select public.es_gestor()))', t);
    execute format('create policy "%1$s_delete" on public.%1$s for delete to authenticated using ((select public.es_admin()))', t);
  end loop;
end $$;

-- roles
drop policy if exists "roles_admin"  on public.roles;
create policy "roles_select" on public.roles for select to authenticated using ((select public.es_staff()));
create policy "roles_admin"  on public.roles for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- perfiles: cada uno ve el suyo; supervisor+ ve todos; solo admin modifica
drop policy if exists "perfiles_select" on public.perfiles;
drop policy if exists "perfiles_admin"  on public.perfiles;
create policy "perfiles_select" on public.perfiles for select to authenticated
  using (id = (select auth.uid()) or (select public.es_supervisor()));
create policy "perfiles_admin" on public.perfiles for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- clientes: todos leen, crean y editan; solo admin borra (mejor usar activo = false)
drop policy if exists "clientes_select" on public.clientes;
drop policy if exists "clientes_insert" on public.clientes;
drop policy if exists "clientes_update" on public.clientes;
drop policy if exists "clientes_delete" on public.clientes;
create policy "clientes_select" on public.clientes for select to authenticated using ((select public.es_staff()));
create policy "clientes_insert" on public.clientes for insert to authenticated with check ((select public.es_staff()));
create policy "clientes_update" on public.clientes for update to authenticated
  using ((select public.es_staff())) with check ((select public.es_staff()));
create policy "clientes_delete" on public.clientes for delete to authenticated using ((select public.es_admin()));

-- proveedores: supervisor+ lee, gestor escribe
drop policy if exists "proveedores_select" on public.proveedores;
drop policy if exists "proveedores_write"  on public.proveedores;
create policy "proveedores_select" on public.proveedores for select to authenticated using ((select public.es_supervisor()));
create policy "proveedores_write"  on public.proveedores for all to authenticated
  using ((select public.es_gestor())) with check ((select public.es_gestor()));

-- almacenes: todos leen, admin escribe
drop policy if exists "almacenes_select" on public.almacenes;
drop policy if exists "almacenes_admin"  on public.almacenes;
create policy "almacenes_select" on public.almacenes for select to authenticated using ((select public.es_staff()));
create policy "almacenes_admin"  on public.almacenes for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- configuracion: todos leen; solo admin escribe (via activar_control_stock)
drop policy if exists "configuracion_select" on public.configuracion;
drop policy if exists "configuracion_admin"  on public.configuracion;
create policy "configuracion_select" on public.configuracion for select to authenticated using ((select public.es_staff()));
create policy "configuracion_admin"  on public.configuracion for all to authenticated
  using ((select public.es_admin())) with check ((select public.es_admin()));

-- inventario: todos leen (ver stock); NADIE escribe directo (solo triggers)
drop policy if exists "inventario_select" on public.inventario;
create policy "inventario_select" on public.inventario for select to authenticated using ((select public.es_staff()));

-- movimientos de inventario: supervisor+ lee; escritura solo por funciones
drop policy if exists "mov_inv_select" on public.movimientos_inventario;
create policy "mov_inv_select" on public.movimientos_inventario for select to authenticated using ((select public.es_supervisor()));

-- ventas: vendedor ve las suyas; supervisor+ ve todas. Escritura solo por crear_venta()
drop policy if exists "ventas_select" on public.ventas;
create policy "ventas_select" on public.ventas for select to authenticated
  using ((select public.es_staff())
         and ((select public.es_supervisor()) or usuario_id = (select auth.uid())));

-- detalle y pagos heredan la visibilidad de la venta (la subconsulta respeta el RLS de ventas)
drop policy if exists "detalle_ventas_select" on public.detalle_ventas;
create policy "detalle_ventas_select" on public.detalle_ventas for select to authenticated
  using (exists (select 1 from public.ventas v where v.id = detalle_ventas.venta_id));

drop policy if exists "pagos_select" on public.pagos;
create policy "pagos_select" on public.pagos for select to authenticated
  using (exists (select 1 from public.ventas v where v.id = pagos.venta_id));

-- compras: supervisor+ lee; escritura solo por crear_compra() y compania
drop policy if exists "compras_select" on public.compras;
create policy "compras_select" on public.compras for select to authenticated using ((select public.es_supervisor()));
drop policy if exists "detalle_compras_select" on public.detalle_compras;
create policy "detalle_compras_select" on public.detalle_compras for select to authenticated using ((select public.es_supervisor()));

-- garantias: todos leen (hay que consultarlas al devolver); escritura solo por funciones
drop policy if exists "garantias_select" on public.garantias;
create policy "garantias_select" on public.garantias for select to authenticated using ((select public.es_staff()));
drop policy if exists "detalle_garantias_select" on public.detalle_garantias;
create policy "detalle_garantias_select" on public.detalle_garantias for select to authenticated using ((select public.es_staff()));
drop policy if exists "mov_garantias_select" on public.movimientos_garantias;
create policy "mov_garantias_select" on public.movimientos_garantias for select to authenticated using ((select public.es_staff()));

-- ---------------------------------------------------------------------
-- 9. PERMISOS DE EJECUCION DE FUNCIONES
--    Por defecto Supabase deja ejecutar funciones a "anon". Aqui:
--      - funciones que usa la app / las politicas: solo authenticated
--      - funciones internas y de trigger: nadie desde la API
-- ---------------------------------------------------------------------
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = any (array[
         'mi_rol','es_staff','es_admin','es_gestor','es_supervisor','precio_minimo',
         'crear_venta','anular_venta','crear_compra','recibir_compra','anular_compra',
         'registrar_garantia','devolver_garantia','ajustar_inventario',
         'control_stock_activo','activar_control_stock','devolver_garantia_codigo','reporte_dia'])
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  for f in
    select p.oid::regprocedure
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = any (array[
         'actualizar_stock','generar_movimiento_venta','generar_movimiento_compra',
         '_entrada_compra','_devolver_detalle','bloquear_modificacion','set_updated_at',
         'handle_new_user_perfil','generar_codigo','almacen_principal'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- Catalogo publico: unica funcion que puede ejecutar un visitante sin sesion
revoke all on function public.catalogo_publico() from public;
grant execute on function public.catalogo_publico() to anon, authenticated;

-- =====================================================================
-- DESPUES DE EJECUTAR: PASOS MANUALES
-- =====================================================================
-- (a) En Supabase > Authentication > Providers > Email: DESACTIVA
--     "Allow new users to sign up" y crea los usuarios desde
--     Authentication > Users. (Los perfiles nuevos nacen inactivos.)
--
-- (b) Hazte administrador (reemplaza el correo):
--
--   update public.perfiles
--      set rol_id = (select id from public.roles where nombre = 'administrador'),
--          activo = true
--    where id = (select id from auth.users where email = 'TU_CORREO@gmail.com');
--
-- (c) Activar a un vendedor:
--
--   update public.perfiles
--      set activo = true   -- ya nace como 'vendedor'
--    where id = (select id from auth.users where email = 'vendedor@correo.com');
--
-- (d) Stock inicial (solo hace falta cuando ACTIVES el control de stock, ver d2;
--     con el control activo, sin stock no pasa ninguna venta).
--     Cantidad en UNIDADES base. Ejemplo: 10 paquetes de 6 = 60 unidades.
--     Desde el SQL Editor (rol postgres) se inserta directo:
--
--   insert into public.movimientos_inventario
--     (producto_id, almacen_id, tipo, cantidad, referencia_tipo, observaciones)
--   select p.id, public.almacen_principal(), 'inicial', 60, 'ajuste', 'Stock inicial'
--     from public.productos p where p.nombre = 'Agua Villa Santa 2 L';
--
--   Desde la app (usuario encargado/admin) se usa:
--   supabase.rpc('ajustar_inventario',
--     { p_producto_id: '<uuid>', p_cantidad: 60, p_es_inicial: true })
--
-- (d2) CONTROL DE STOCK: viene APAGADO. Mientras este apagado las ventas no
--     descuentan inventario y "Disponible" lo defines tu en productos.disponible
--     (como en tu hoja). Cuando cargues el stock inicial, activalo:
--
--   -- desde el SQL Editor (rol postgres):
--   update public.configuracion set valor = 'true'::jsonb, updated_at = now() where clave = 'control_stock';
--   -- o desde la app, con un usuario administrador:  select public.activar_control_stock(true);
--
-- (e) RESET DE PRUEBAS: borra ventas, compras, garantias, movimientos y stock
--     (conserva productos, clientes, usuarios). TRUNCATE ignora los triggers
--     de proteccion. NO lo ejecutes cuando ya tengas datos reales.
--
--   truncate public.pagos, public.detalle_ventas, public.ventas,
--            public.detalle_compras, public.compras,
--            public.movimientos_garantias, public.detalle_garantias, public.garantias,
--            public.movimientos_inventario, public.inventario;
-- =====================================================================
