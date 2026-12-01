-- =====================================================================
-- PRÉSTAMOS DE PRODUCTOS
-- (ejecutar después de la_clave_db_completa.sql. Se puede repetir: si ya
--  ejecutaste una versión anterior, vuelve a ejecutarlo para actualizar.)
--
-- Una persona se lleva productos sin pagarlos todavía. El préstamo NO es
-- una venta: no aparece en reportes ni en el dashboard mientras no se pague.
--
-- Cada producto prestado se resuelve por partes, en una o varias visitas:
--   * lo que PAGA pasa a venta (con crear_venta) en la fecha del pago,
--   * lo que DEVUELVE vuelve a la tienda.
-- Ejemplo: se llevó 3 cajas; hoy devuelve 1 y paga 1; la semana que viene
-- paga la última.
--
--   * resolver_prestamo -> registra lo que se paga y/o devuelve de cada producto.
--   * cobrar_prestamo   -> atajo: paga todo lo que queda pendiente.
--   * devolver_prestamo -> atajo: devuelve todo lo que queda pendiente.
--   * anular_prestamo   -> error al registrarlo (solo administrador, y solo
--                          si todavía no tiene pagos ni devoluciones).
--
-- Estado: 'pendiente' mientras quede algo por pagar o devolver. Cuando no
-- queda nada: 'pagado' (todo pagado), 'devuelto' (todo devuelto) o 'mixto'
-- (una parte pagada y otra devuelta).
--
-- Stock: con el control de stock activo, el préstamo descuenta el stock al
-- registrarse (los productos salieron de la tienda) y lo repone con cada
-- devolución. Lo pagado se repone y la venta lo vuelve a descontar, así el
-- stock queda igual y el movimiento figura como venta.
--
-- Precios: se guarda el precio acordado al prestar; la venta usa ese
-- precio (se valida el mínimo al prestar y otra vez al cobrar).
-- =====================================================================
begin;

create table if not exists public.prestamos (
  id               uuid primary key default gen_random_uuid(),
  codigo           varchar(50) not null unique,
  fecha            timestamptz not null default now(),
  cliente_id       uuid references public.clientes(id),
  nombre           varchar(200) not null,
  celular          varchar(30),
  usuario_id       uuid references public.perfiles(id),
  almacen_id       uuid not null references public.almacenes(id),
  total            numeric(12,2) not null default 0,
  estado           varchar(20) not null default 'pendiente',
  stock_descontado boolean not null default false,
  venta_id         uuid references public.ventas(id),   -- última venta generada
  fecha_cierre     timestamptz,
  usuario_cierre   uuid references public.perfiles(id),
  observaciones    text,
  motivo_anulacion text,
  created_at       timestamptz not null default now(),
  check (total >= 0)
);

-- 'mixto' = una parte pagada y otra devuelta
alter table public.prestamos drop constraint if exists prestamos_estado_check;
alter table public.prestamos add constraint prestamos_estado_check
  check (estado in ('pendiente', 'pagado', 'devuelto', 'mixto', 'anulado'));

create index if not exists idx_prestamos_estado_fecha on public.prestamos (estado, fecha desc);

create table if not exists public.detalle_prestamos (
  id                  uuid primary key default gen_random_uuid(),
  prestamo_id         uuid not null references public.prestamos(id),
  producto_id         uuid not null references public.productos(id),
  presentacion_id     uuid not null references public.presentaciones(id),
  nombre_producto     varchar(200) not null,
  nombre_presentacion varchar(100) not null,
  nombre_propietario  varchar(100),
  cantidad            numeric(12,3) not null,
  unidades_base       numeric(12,3) not null,
  precio_unitario     numeric(12,2) not null,   -- precio acordado por presentación
  proporcional        boolean not null default false,
  total               numeric(12,2) not null,
  created_at          timestamptz not null default now(),
  check (cantidad > 0),
  check (unidades_base > 0),
  check (precio_unitario >= 0),
  check (total >= 0)
);

create index if not exists idx_detalle_prestamos_prestamo on public.detalle_prestamos (prestamo_id);

-- Cada vez que la persona paga y/o devuelve algo es una operación.
-- "clave" la genera la app: si se reintenta (señal débil) no se duplica.
create table if not exists public.operaciones_prestamo (
  id           uuid primary key default gen_random_uuid(),
  prestamo_id  uuid not null references public.prestamos(id),
  clave        varchar(60) not null unique,
  venta_id     uuid references public.ventas(id),
  total_pagado numeric(12,2) not null default 0,
  usuario_id   uuid references public.perfiles(id),
  fecha        timestamptz not null default now()
);

create index if not exists idx_operaciones_prestamo on public.operaciones_prestamo (prestamo_id);

-- Cantidades pagadas o devueltas de cada producto prestado
create table if not exists public.movimientos_prestamo (
  id                  uuid primary key default gen_random_uuid(),
  operacion_id        uuid not null references public.operaciones_prestamo(id),
  prestamo_id         uuid not null references public.prestamos(id),
  detalle_prestamo_id uuid not null references public.detalle_prestamos(id),
  tipo                varchar(20) not null,
  cantidad            numeric(12,3) not null,
  fecha               timestamptz not null default now(),
  check (tipo in ('pago', 'devolucion')),
  check (cantidad > 0)
);

create index if not exists idx_movimientos_prestamo_detalle on public.movimientos_prestamo (detalle_prestamo_id);

-- Préstamos cerrados con la versión anterior (sin operaciones): se registran
-- como pagados o devueltos por completo, para que las cantidades cuadren.
insert into public.operaciones_prestamo (prestamo_id, clave, venta_id, total_pagado, usuario_id, fecha)
select p.id, 'MIGRADO-' || p.codigo, p.venta_id,
       case when p.estado = 'pagado' then coalesce((select v.total from public.ventas v where v.id = p.venta_id), p.total) else 0 end,
       p.usuario_cierre, coalesce(p.fecha_cierre, now())
  from public.prestamos p
 where p.estado in ('pagado', 'devuelto')
   and not exists (select 1 from public.operaciones_prestamo o where o.prestamo_id = p.id);

insert into public.movimientos_prestamo (operacion_id, prestamo_id, detalle_prestamo_id, tipo, cantidad, fecha)
select o.id, p.id, d.id, case when p.estado = 'pagado' then 'pago' else 'devolucion' end, d.cantidad, o.fecha
  from public.prestamos p
  join public.operaciones_prestamo o on o.prestamo_id = p.id and o.clave = 'MIGRADO-' || p.codigo
  join public.detalle_prestamos d on d.prestamo_id = p.id
 where not exists (select 1 from public.movimientos_prestamo m where m.detalle_prestamo_id = d.id);

-- Historial: no se edita ni se borra
do $$
declare t text;
begin
  foreach t in array array['detalle_prestamos', 'movimientos_prestamo'] loop
    execute format('drop trigger if exists trg_inmutable on public.%I', t);
    execute format('create trigger trg_inmutable before update or delete on public.%I
                    for each row execute function public.bloquear_modificacion()', t);
  end loop;
  -- El préstamo cambia de estado y la operación guarda su venta, pero no se borran
  foreach t in array array['prestamos', 'operaciones_prestamo'] loop
    execute format('drop trigger if exists trg_no_borrar on public.%I', t);
    execute format('create trigger trg_no_borrar before delete on public.%I
                    for each row execute function public.bloquear_modificacion()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Internas
-- ---------------------------------------------------------------------

-- Cantidad de un producto prestado que falta pagar o devolver
create or replace function public._pendiente_prestamo(p_detalle_id uuid)
returns numeric
language sql stable security definer
set search_path = public, pg_temp
as $$
  select d.cantidad - coalesce((select sum(m.cantidad) from public.movimientos_prestamo m
                                 where m.detalle_prestamo_id = d.id), 0)
    from public.detalle_prestamos d
   where d.id = p_detalle_id
$$;

-- Repone stock de un producto del préstamo (si el préstamo lo había descontado)
create or replace function public._reponer_stock_prestamo_linea(
  p public.prestamos, p_producto uuid, p_unidades numeric, p_obs text)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  -- Con el control apagado el stock no se lleva: no hay nada que reponer
  if not p.stock_descontado or not public.control_stock_activo() or p_unidades <= 0 then
    return;
  end if;
  insert into public.movimientos_inventario
    (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id, observaciones)
  values
    (p_producto, p.almacen_id, 'devolucion', p_unidades, 'prestamo', p.id, auth.uid(), p_obs);
end $$;

-- (versión anterior, ya no se usa)
drop function if exists public._reponer_stock_prestamo(public.prestamos, text);

-- ---------------------------------------------------------------------
-- Registrar un préstamo
-- p_items: [{ presentacion_id, cantidad, precio_unitario?, proporcional? }]  (igual que crear_venta)
-- ---------------------------------------------------------------------
create or replace function public.registrar_prestamo(
  p_items jsonb,
  p_nombre text,
  p_celular text default null,
  p_observaciones text default null,
  p_codigo text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_almacen  uuid := public.almacen_principal();
  v_nombre   text := nullif(trim(p_nombre), '');
  v_celular  text := nullif(trim(p_celular), '');
  v_cliente  uuid;
  v_id       uuid;
  v_codigo   text;
  v_ex       record;
  it         jsonb;
  pr         record;
  v_cant     numeric(12,3);
  v_precio   numeric(12,2);
  v_min      numeric(12,2);
  v_prop     boolean;
  v_pack_precio numeric;
  v_pack_unid   numeric;
  v_total    numeric(12,2) := 0;
  v_stock    boolean := public.control_stock_activo();
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El préstamo no tiene productos';
  end if;
  if v_nombre is null then
    raise exception 'Escribe el nombre de la persona que se lleva el préstamo';
  end if;
  if v_almacen is null then
    raise exception 'Almacen no valido';
  end if;

  -- Código generado por la app (permite reintentar sin duplicar el préstamo)
  v_codigo := nullif(trim(p_codigo), '');
  if v_codigo is not null and v_codigo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'Codigo de prestamo invalido';
  end if;
  if v_codigo is null then
    v_codigo := public.generar_codigo('P');
  end if;

  select id, total, usuario_id into v_ex from public.prestamos where codigo = v_codigo;
  if found then
    if v_ex.usuario_id = auth.uid() then
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'total', v_ex.total, 'existente', true);
    end if;
    v_codigo := v_codigo || '-' || lpad((nextval('public.seq_codigos') % 1000)::text, 3, '0');
  end if;

  -- Persona: el mismo criterio que las garantías (nombre + celular)
  select id into v_cliente
    from public.clientes
   where activo and lower(nombre) = lower(v_nombre) and coalesce(celular, '') = coalesce(v_celular, '')
   limit 1;
  if v_cliente is null then
    insert into public.clientes (nombre, celular) values (v_nombre, v_celular) returning id into v_cliente;
  end if;

  begin
    insert into public.prestamos (codigo, cliente_id, nombre, celular, usuario_id, almacen_id,
                                  observaciones, stock_descontado)
    values (v_codigo, v_cliente, v_nombre, v_celular, auth.uid(), v_almacen,
            nullif(trim(p_observaciones), ''), v_stock)
    returning id into v_id;
  exception when unique_violation then
    select id, total into v_ex from public.prestamos where codigo = v_codigo and usuario_id = auth.uid();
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
           p.nombre as producto, o.nombre as propietario
      into pr
      from public.presentaciones pe
      join public.productos p on p.id = pe.producto_id
      left join public.propietarios o on o.id = p.propietario_id
     where pe.id = nullif(it->>'presentacion_id', '')::uuid
       and pe.activo and p.activo;
    if not found then
      raise exception 'La presentacion % no existe o esta inactiva', coalesce(it->>'presentacion_id', '?');
    end if;

    -- Mismo precio mínimo que crear_venta, para que el cobro no sea rechazado
    v_prop   := coalesce((it->>'proporcional')::boolean, false);
    v_precio := coalesce(nullif(it->>'precio_unitario', '')::numeric, pr.precio_venta);
    v_min    := public.precio_minimo(pr.precio_venta, pr.descuento_maximo);
    if v_prop and pr.unidades_base = 1 then
      v_pack_unid := null;
      select pe2.precio_venta, pe2.unidades_base into v_pack_precio, v_pack_unid
        from public.presentaciones pe2
       where pe2.producto_id = pr.producto_id and pe2.activo and pe2.unidades_base > 1
       order by pe2.unidades_base desc
       limit 1;
      if v_pack_unid is not null then
        v_min := least(v_min, floor(v_pack_precio / v_pack_unid * 10) / 10);
      end if;
    end if;
    if v_precio < v_min and not public.es_admin() then
      raise exception 'Precio % menor al minimo permitido (%) para % - %',
        trim_scale(v_precio), trim_scale(v_min), pr.producto, pr.presentacion;
    end if;

    insert into public.detalle_prestamos
      (prestamo_id, producto_id, presentacion_id, nombre_producto, nombre_presentacion, nombre_propietario,
       cantidad, unidades_base, precio_unitario, proporcional, total)
    values
      (v_id, pr.producto_id, pr.presentacion_id, pr.producto, pr.presentacion, pr.propietario,
       v_cant, pr.unidades_base, v_precio, v_prop, round(v_cant * v_precio, 2));

    -- Los productos salen de la tienda: con control de stock, se descuentan ya
    if v_stock then
      insert into public.movimientos_inventario
        (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id, observaciones)
      values
        (pr.producto_id, v_almacen, 'salida', v_cant * pr.unidades_base, 'prestamo', v_id, auth.uid(),
         'Préstamo ' || v_codigo);
    end if;

    v_total := v_total + round(v_cant * v_precio, 2);
  end loop;

  update public.prestamos set total = v_total where id = v_id;

  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'total', v_total);
end $$;

-- ---------------------------------------------------------------------
-- Resolver un préstamo por partes
-- p_lineas: [{ detalle_id, pagar, devolver }]  (cantidades en la presentación prestada)
-- p_clave:  código de la operación generado por la app (evita duplicar al reintentar)
-- Lo pagado se registra como UNA venta con fecha de hoy.
-- ---------------------------------------------------------------------
create or replace function public.resolver_prestamo(p_codigo text, p_lineas jsonb, p_clave text default null)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  p          public.prestamos%rowtype;
  l          jsonb;
  ln         record;
  v_clave    text := nullif(trim(p_clave), '');
  v_ex       record;
  v_op       uuid;
  v_pagar    numeric;
  v_dev      numeric;
  v_items    jsonb := '[]'::jsonb;
  v_algo     boolean := false;
  v_venta    jsonb;
  v_venta_id uuid;
  v_quedan   numeric;
  v_pagos    boolean;
  v_devs     boolean;
  v_estado   text;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_clave is not null and v_clave !~ '^[A-Za-z0-9-]{3,60}$' then
    raise exception 'Clave de operación inválida';
  end if;

  select * into p from public.prestamos where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Préstamo no encontrado';
  end if;

  -- Reintento de una operación ya registrada: se devuelve lo que se hizo
  if v_clave is not null then
    select o.prestamo_id, o.venta_id, o.total_pagado, v.codigo as venta_codigo
      into v_ex
      from public.operaciones_prestamo o
      left join public.ventas v on v.id = o.venta_id
     where o.clave = v_clave;
    if found then
      if v_ex.prestamo_id <> p.id then
        raise exception 'Clave de operación repetida';
      end if;
      return jsonb_build_object('codigo', p.codigo, 'estado', p.estado, 'venta_id', v_ex.venta_id,
                                'venta_codigo', v_ex.venta_codigo, 'total', v_ex.total_pagado, 'existente', true);
    end if;
  end if;

  if p.estado <> 'pendiente' then
    raise exception 'Este préstamo ya fue %', case p.estado
      when 'pagado' then 'cobrado' when 'devuelto' then 'devuelto'
      when 'mixto' then 'cerrado' else 'anulado' end;
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Indica cuánto se paga o se devuelve';
  end if;

  insert into public.operaciones_prestamo (prestamo_id, clave, usuario_id)
  values (p.id, coalesce(v_clave, public.generar_codigo('OP')), auth.uid())
  returning id into v_op;

  for l in select * from jsonb_array_elements(p_lineas) loop
    v_pagar := coalesce(nullif(l->>'pagar', '')::numeric, 0);
    v_dev   := coalesce(nullif(l->>'devolver', '')::numeric, 0);
    if v_pagar < 0 or v_dev < 0 then
      raise exception 'Cantidad inválida';
    end if;
    if v_pagar = 0 and v_dev = 0 then
      continue;
    end if;

    select d.*, public._pendiente_prestamo(d.id) as pendiente
      into ln
      from public.detalle_prestamos d
     where d.id = nullif(l->>'detalle_id', '')::uuid and d.prestamo_id = p.id;
    if not found then
      raise exception 'Ese producto no pertenece al préstamo %', p.codigo;
    end if;
    if v_pagar + v_dev > ln.pendiente then
      raise exception 'De "%" quedan % por pagar o devolver', ln.nombre_producto, trim_scale(ln.pendiente);
    end if;

    if v_dev > 0 then
      insert into public.movimientos_prestamo (operacion_id, prestamo_id, detalle_prestamo_id, tipo, cantidad)
      values (v_op, p.id, ln.id, 'devolucion', v_dev);
      perform public._reponer_stock_prestamo_linea(p, ln.producto_id, v_dev * ln.unidades_base,
                                                   'Préstamo ' || p.codigo || ' devuelto');
    end if;

    if v_pagar > 0 then
      insert into public.movimientos_prestamo (operacion_id, prestamo_id, detalle_prestamo_id, tipo, cantidad)
      values (v_op, p.id, ln.id, 'pago', v_pagar);
      -- Se repone lo que sacó el préstamo; la venta lo vuelve a descontar
      perform public._reponer_stock_prestamo_linea(p, ln.producto_id, v_pagar * ln.unidades_base,
                                                   'Préstamo ' || p.codigo || ' cobrado');
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'presentacion_id', ln.presentacion_id,
        'cantidad', v_pagar,
        'precio_unitario', ln.precio_unitario,
        'proporcional', ln.proporcional));
    end if;

    v_algo := true;
  end loop;

  if not v_algo then
    raise exception 'Indica cuánto se paga o se devuelve';
  end if;

  if jsonb_array_length(v_items) > 0 then
    v_venta := public.crear_venta(
      p_items         => v_items,
      p_cliente_id    => p.cliente_id,
      p_almacen_id    => p.almacen_id,
      p_observaciones => 'Préstamo ' || p.codigo || ' cobrado (prestado el '
                         || to_char(p.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY') || ')');
    v_venta_id := (v_venta->>'id')::uuid;
    update public.operaciones_prestamo
       set venta_id = v_venta_id, total_pagado = (v_venta->>'total')::numeric
     where id = v_op;
  end if;

  -- ¿Queda algo pendiente?
  select coalesce(sum(public._pendiente_prestamo(d.id)), 0) into v_quedan
    from public.detalle_prestamos d where d.prestamo_id = p.id;
  select bool_or(m.tipo = 'pago'), bool_or(m.tipo = 'devolucion') into v_pagos, v_devs
    from public.movimientos_prestamo m where m.prestamo_id = p.id;

  v_estado := case when v_quedan > 0 then 'pendiente'
                   when v_pagos and v_devs then 'mixto'
                   when v_pagos then 'pagado'
                   else 'devuelto' end;

  update public.prestamos
     set estado = v_estado,
         venta_id = coalesce(v_venta_id, venta_id),
         fecha_cierre = case when v_estado <> 'pendiente' then now() end,
         usuario_cierre = case when v_estado <> 'pendiente' then auth.uid() end
   where id = p.id;

  return jsonb_build_object('codigo', p.codigo, 'estado', v_estado,
                            'venta_id', v_venta_id, 'venta_codigo', v_venta->>'codigo',
                            'total', coalesce((v_venta->>'total')::numeric, 0));
end $$;

-- ---------------------------------------------------------------------
-- Atajos: pagar todo / devolver todo lo que queda pendiente
-- ---------------------------------------------------------------------
create or replace function public._resolver_todo(p_codigo text, p_tipo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  p       public.prestamos%rowtype;
  v_lineas jsonb;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  select * into p from public.prestamos where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Préstamo no encontrado';
  end if;

  -- Reintento: ya quedó como se pidió
  if p.estado = p_tipo then
    return jsonb_build_object('codigo', p.codigo, 'estado', p.estado, 'venta_id', p.venta_id,
      'venta_codigo', (select codigo from public.ventas where id = p.venta_id),
      'total', (select o.total_pagado from public.operaciones_prestamo o
                 where o.prestamo_id = p.id order by o.fecha desc limit 1),
      'existente', true);
  end if;

  select jsonb_agg(jsonb_build_object(
           'detalle_id', d.id,
           case when p_tipo = 'pagado' then 'pagar' else 'devolver' end,
           public._pendiente_prestamo(d.id)))
    into v_lineas
    from public.detalle_prestamos d
   where d.prestamo_id = p.id and public._pendiente_prestamo(d.id) > 0;

  if p.estado = 'pendiente' and v_lineas is null then
    raise exception 'Este préstamo no tiene nada pendiente';
  end if;

  return public.resolver_prestamo(p.codigo, coalesce(v_lineas, '[]'::jsonb));
end $$;

create or replace function public.cobrar_prestamo(p_codigo text)
returns jsonb
language sql security definer
set search_path = public, pg_temp
as $$ select public._resolver_todo(p_codigo, 'pagado') $$;

create or replace function public.devolver_prestamo(p_codigo text)
returns jsonb
language sql security definer
set search_path = public, pg_temp
as $$ select public._resolver_todo(p_codigo, 'devuelto') $$;

-- ---------------------------------------------------------------------
-- Anular un préstamo registrado por error (solo administrador)
-- ---------------------------------------------------------------------
create or replace function public.anular_prestamo(p_codigo text, p_motivo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  p public.prestamos%rowtype;
  d record;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede anular préstamos' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Escribe el motivo de la anulación';
  end if;

  select * into p from public.prestamos where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Préstamo no encontrado';
  end if;
  if p.estado <> 'pendiente' then
    raise exception 'Solo se pueden anular préstamos pendientes';
  end if;
  if exists (select 1 from public.movimientos_prestamo m where m.prestamo_id = p.id) then
    raise exception 'Este préstamo ya tiene pagos o devoluciones y no se puede anular';
  end if;

  for d in select * from public.detalle_prestamos where prestamo_id = p.id loop
    perform public._reponer_stock_prestamo_linea(p, d.producto_id, d.cantidad * d.unidades_base,
                                                 'Préstamo ' || p.codigo || ' anulado');
  end loop;

  update public.prestamos
     set estado = 'anulado', fecha_cierre = now(), usuario_cierre = auth.uid(),
         motivo_anulacion = trim(p_motivo)
   where id = p.id;

  return jsonb_build_object('codigo', p.codigo);
end $$;

-- ---------------------------------------------------------------------
-- Vista para la app: un préstamo por fila, con sus productos en "items"
-- ---------------------------------------------------------------------
drop view if exists public.v_prestamos_app;
create view public.v_prestamos_app
with (security_invoker = true) as
with lineas as (
  select d.*,
         coalesce((select sum(m.cantidad) from public.movimientos_prestamo m
                    where m.detalle_prestamo_id = d.id and m.tipo = 'pago'), 0) as pagado,
         coalesce((select sum(m.cantidad) from public.movimientos_prestamo m
                    where m.detalle_prestamo_id = d.id and m.tipo = 'devolucion'), 0) as devuelto
    from public.detalle_prestamos d
)
select
  pr.codigo,
  pr.fecha,
  to_char(pr.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_texto,
  pr.nombre,
  coalesce(pr.celular, '') as celular,
  pr.total,
  pr.estado,
  pr.fecha_cierre,
  to_char(pr.fecha_cierre at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_cierre_texto,
  v.codigo as venta_codigo,
  coalesce(pr.observaciones, '') as observaciones,
  coalesce(pr.motivo_anulacion, '') as motivo_anulacion,
  -- Lo que falta: valor de las cantidades sin pagar ni devolver
  coalesce((select sum(round((l.cantidad - l.pagado - l.devuelto) * l.precio_unitario, 2))
              from lineas l where l.prestamo_id = pr.id), 0) as monto_pendiente,
  coalesce((select sum(o.total_pagado) from public.operaciones_prestamo o where o.prestamo_id = pr.id), 0) as monto_pagado,
  coalesce((select jsonb_agg(vv.codigo order by o.fecha)
              from public.operaciones_prestamo o join public.ventas vv on vv.id = o.venta_id
             where o.prestamo_id = pr.id), '[]'::jsonb) as ventas,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'detalle_id', l.id,
             'producto', l.nombre_producto,
             'presentacion', l.nombre_presentacion,
             'cantidad', l.cantidad,
             'pagado', l.pagado,
             'devuelto', l.devuelto,
             'pendiente', l.cantidad - l.pagado - l.devuelto,
             'unidades_base', l.unidades_base,
             'precio', l.precio_unitario,
             'total', l.total,
             'imagen', coalesce(nullif(p.nombre_imagen, ''), p.nombre, l.nombre_producto))
             order by l.created_at, l.id)
      from lineas l
      left join public.productos p on p.id = l.producto_id
     where l.prestamo_id = pr.id), '[]'::jsonb) as items
from public.prestamos pr
left join public.ventas v on v.id = pr.venta_id;

-- ---------------------------------------------------------------------
-- Seguridad: todos los usuarios leen (cualquiera puede cobrar o recibir
-- una devolución); se escribe solo con las funciones de arriba.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['prestamos', 'detalle_prestamos', 'operaciones_prestamo', 'movimientos_prestamo'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "%1$s_select" on public.%1$s', t);
    execute format('create policy "%1$s_select" on public.%1$s for select to authenticated using ((select public.es_staff()))', t);
  end loop;
end $$;
revoke all on public.v_prestamos_app from anon;
grant select on public.v_prestamos_app to authenticated;

revoke all on function public.registrar_prestamo(jsonb, text, text, text, text) from public, anon;
revoke all on function public.resolver_prestamo(text, jsonb, text) from public, anon;
revoke all on function public.cobrar_prestamo(text) from public, anon;
revoke all on function public.devolver_prestamo(text) from public, anon;
revoke all on function public.anular_prestamo(text, text) from public, anon;
grant execute on function public.registrar_prestamo(jsonb, text, text, text, text) to authenticated;
grant execute on function public.resolver_prestamo(text, jsonb, text) to authenticated;
grant execute on function public.cobrar_prestamo(text) to authenticated;
grant execute on function public.devolver_prestamo(text) to authenticated;
grant execute on function public.anular_prestamo(text, text) to authenticated;
revoke all on function public._pendiente_prestamo(uuid) from public, anon, authenticated;
revoke all on function public._reponer_stock_prestamo_linea(public.prestamos, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public._resolver_todo(text, text) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
