-- =====================================================================
-- CORRECCIONES DE VENTAS (ejecutar una vez, despues de la_clave_db_completa.sql)
-- Supabase > SQL Editor. Se puede volver a ejecutar sin danar datos.
--
-- Nada se borra: una venta o producto anulado queda marcado y cada
-- correccion guarda que habia antes, que quedo, quien, cuando y por que.
-- Las tres acciones son solo para el rol administrador.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. ESTRUCTURA
-- ---------------------------------------------------------------------
alter table public.detalle_ventas
  add column if not exists anulado boolean not null default false;

create table if not exists public.correcciones_venta (
  id         uuid primary key default gen_random_uuid(),
  venta_id   uuid not null references public.ventas(id),
  detalle_id uuid references public.detalle_ventas(id),
  accion     varchar(20) not null check (accion in ('anular_venta', 'anular_linea', 'editar_linea')),
  antes      jsonb not null,
  despues    jsonb not null,
  motivo     text not null,
  usuario_id uuid references public.perfiles(id),
  fecha      timestamptz not null default now()
);

create index if not exists idx_correcciones_venta_venta
  on public.correcciones_venta(venta_id);

alter table public.correcciones_venta enable row level security;
revoke all on public.correcciones_venta from anon;
revoke truncate, references, trigger on public.correcciones_venta from authenticated;

drop policy if exists "correcciones_venta_select" on public.correcciones_venta;
create policy "correcciones_venta_select" on public.correcciones_venta
  for select to authenticated using ((select public.es_supervisor()));

-- Los historicos siguen protegidos: solo las funciones de correccion, dentro de
-- su propia transaccion, pueden actualizar detalle_ventas y pagos.
create or replace function public.bloquear_modificacion()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE'
     and tg_table_name in ('detalle_ventas', 'pagos')
     and current_setting('app.correccion_venta', true) = 'on' then
    return new;
  end if;
  raise exception 'No se permite editar ni borrar registros historicos de "%": use anulaciones o ajustes', tg_table_name;
end $$;

drop trigger if exists trg_inmutable on public.correcciones_venta;
create trigger trg_inmutable before update or delete on public.correcciones_venta
  for each row execute function public.bloquear_modificacion();

-- ---------------------------------------------------------------------
-- 2. FUNCIONES INTERNAS
-- ---------------------------------------------------------------------
create or replace function public._motivo_correccion(p_motivo text)
returns text language plpgsql immutable as $$
declare
  v_motivo text := nullif(trim(p_motivo), '');
begin
  if v_motivo is null then
    raise exception 'Indica el motivo de la correccion';
  end if;
  return left(v_motivo, 500);
end $$;

-- p_unidades > 0 devuelve stock; p_unidades < 0 lo descuenta.
-- Solo actua si la venta habia movido inventario.
create or replace function public._ajustar_stock_venta(
  p_venta public.ventas, p_producto_id uuid, p_unidades numeric, p_motivo text
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if p_unidades = 0 or not exists (
    select 1 from public.movimientos_inventario
     where referencia_tipo = 'venta' and referencia_id = p_venta.id
  ) then
    return;
  end if;

  insert into public.movimientos_inventario
    (producto_id, almacen_id, tipo, cantidad, referencia_tipo, referencia_id, usuario_id, observaciones)
  values
    (p_producto_id, p_venta.almacen_id,
     case when p_unidades > 0 then 'devolucion' else 'salida' end,
     abs(p_unidades), 'correccion_venta', p_venta.id, auth.uid(), p_motivo);
end $$;

-- Recalcula los importes de la venta y deja el pago igual al nuevo total.
create or replace function public._recalcular_venta(p_venta_id uuid)
returns numeric
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_subtotal  numeric(12,2);
  v_descuento numeric(12,2);
  v_total     numeric(12,2);
  v_pagos     integer;
begin
  select coalesce(sum(round(cantidad * precio_unitario, 2)), 0),
         coalesce(sum(round(cantidad * descuento_unitario, 2)), 0)
    into v_subtotal, v_descuento
    from public.detalle_ventas
   where venta_id = p_venta_id and not anulado;

  v_total := v_subtotal - v_descuento;
  if v_total <= 0 then
    raise exception 'La venta quedaria en Bs 0: anula la venta completa';
  end if;

  select count(*) into v_pagos from public.pagos where venta_id = p_venta_id;
  if v_pagos > 1 then
    raise exception 'Esta venta tiene varios pagos: anulala y registrala de nuevo';
  elsif v_pagos = 1 then
    update public.pagos set monto = v_total where venta_id = p_venta_id;
  else
    insert into public.pagos (venta_id, metodo, monto) values (p_venta_id, 'efectivo', v_total);
  end if;

  update public.ventas
     set subtotal = v_subtotal, descuento = v_descuento, total = v_total
   where id = p_venta_id;

  return v_total;
end $$;

-- ---------------------------------------------------------------------
-- 3. ACCIONES
-- ---------------------------------------------------------------------
-- Reemplaza a la original: exige motivo, registra la correccion y no devuelve
-- dos veces el stock de un producto ya anulado.
create or replace function public.anular_venta(p_venta_id uuid, p_motivo text default null)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v public.ventas%rowtype;
  d record;
  v_motivo text;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede anular ventas' using errcode = '42501';
  end if;

  v_motivo := public._motivo_correccion(p_motivo);

  select * into v from public.ventas where id = p_venta_id for update;
  if not found then
    raise exception 'Venta no encontrada';
  end if;
  if v.estado <> 'completada' then
    raise exception 'La venta ya esta %', v.estado;
  end if;

  update public.ventas
     set estado = 'anulada',
         observaciones = concat_ws(E'\n', observaciones, 'ANULADA: ' || v_motivo)
   where id = p_venta_id;

  for d in
    select producto_id, cantidad * unidades_base as unidades
      from public.detalle_ventas
     where venta_id = p_venta_id and not anulado
  loop
    perform public._ajustar_stock_venta(v, d.producto_id, d.unidades, v_motivo);
  end loop;

  insert into public.correcciones_venta (venta_id, accion, antes, despues, motivo, usuario_id)
  values (p_venta_id, 'anular_venta',
          jsonb_build_object('estado', v.estado, 'total', v.total),
          jsonb_build_object('estado', 'anulada'),
          v_motivo, auth.uid());
end $$;

create or replace function public.anular_linea_venta(p_detalle_id uuid, p_motivo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v public.ventas%rowtype;
  d public.detalle_ventas%rowtype;
  v_venta_id uuid;
  v_motivo text;
  v_total numeric(12,2);
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede corregir ventas' using errcode = '42501';
  end if;

  v_motivo := public._motivo_correccion(p_motivo);

  select venta_id into v_venta_id from public.detalle_ventas where id = p_detalle_id;
  select * into v from public.ventas where id = v_venta_id for update;
  if not found then
    raise exception 'Producto de la venta no encontrado';
  end if;
  if v.estado <> 'completada' then
    raise exception 'La venta ya esta %', v.estado;
  end if;

  select * into d from public.detalle_ventas where id = p_detalle_id;
  if d.anulado then
    raise exception 'Este producto ya fue anulado';
  end if;

  -- Si era el ultimo producto activo, se anula la venta completa
  if not exists (select 1 from public.detalle_ventas
                  where venta_id = v.id and id <> d.id and not anulado) then
    perform public.anular_venta(v.id, v_motivo);
    return jsonb_build_object('venta_anulada', true);
  end if;

  perform set_config('app.correccion_venta', 'on', true);

  update public.detalle_ventas set anulado = true where id = d.id;
  v_total := public._recalcular_venta(v.id);
  perform public._ajustar_stock_venta(v, d.producto_id, d.cantidad * d.unidades_base, v_motivo);

  insert into public.correcciones_venta (venta_id, detalle_id, accion, antes, despues, motivo, usuario_id)
  values (v.id, d.id, 'anular_linea',
          jsonb_build_object('cantidad', d.cantidad, 'total', d.total, 'total_venta', v.total),
          jsonb_build_object('anulado', true, 'total_venta', v_total),
          v_motivo, auth.uid());

  return jsonb_build_object('venta_anulada', false, 'total', v_total);
end $$;

-- p_precio es el precio final por presentacion, el que paga el cliente.
create or replace function public.editar_linea_venta(
  p_detalle_id uuid, p_cantidad numeric, p_precio numeric, p_motivo text
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v public.ventas%rowtype;
  d public.detalle_ventas%rowtype;
  v_venta_id uuid;
  v_motivo text;
  v_unit numeric(12,2);
  v_desc numeric(12,2);
  v_linea numeric(12,2);
  v_total numeric(12,2);
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede corregir ventas' using errcode = '42501';
  end if;

  v_motivo := public._motivo_correccion(p_motivo);

  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'La cantidad debe ser mayor que cero';
  end if;
  if p_precio is null or p_precio <= 0 then
    raise exception 'El precio debe ser mayor que cero';
  end if;

  select venta_id into v_venta_id from public.detalle_ventas where id = p_detalle_id;
  select * into v from public.ventas where id = v_venta_id for update;
  if not found then
    raise exception 'Producto de la venta no encontrado';
  end if;
  if v.estado <> 'completada' then
    raise exception 'La venta ya esta %', v.estado;
  end if;

  select * into d from public.detalle_ventas where id = p_detalle_id;
  if d.anulado then
    raise exception 'Este producto ya fue anulado';
  end if;
  if d.cantidad = p_cantidad and d.precio_unitario - d.descuento_unitario = p_precio then
    raise exception 'No hay cambios que guardar';
  end if;

  -- Misma regla que crear_venta: precio de lista + descuento
  v_unit  := greatest(d.precio_unitario, p_precio);
  v_desc  := v_unit - p_precio;
  v_linea := round(p_cantidad * v_unit, 2) - round(p_cantidad * v_desc, 2);

  perform set_config('app.correccion_venta', 'on', true);

  update public.detalle_ventas
     set cantidad = p_cantidad, precio_unitario = v_unit, descuento_unitario = v_desc, total = v_linea
   where id = d.id;

  v_total := public._recalcular_venta(v.id);
  perform public._ajustar_stock_venta(v, d.producto_id, (d.cantidad - p_cantidad) * d.unidades_base, v_motivo);

  insert into public.correcciones_venta (venta_id, detalle_id, accion, antes, despues, motivo, usuario_id)
  values (v.id, d.id, 'editar_linea',
          jsonb_build_object('cantidad', d.cantidad, 'precio', d.precio_unitario - d.descuento_unitario,
                             'total', d.total, 'total_venta', v.total),
          jsonb_build_object('cantidad', p_cantidad, 'precio', p_precio,
                             'total', v_linea, 'total_venta', v_total),
          v_motivo, auth.uid());

  return jsonb_build_object('total', v_total);
end $$;

-- ---------------------------------------------------------------------
-- 4. REPORTES: excluyen lo anulado y entregan los identificadores
-- ---------------------------------------------------------------------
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
      'ventas', '[]'::jsonb, 'propiedades', '[]'::jsonb, 'anulados', '[]'::jsonb);
  end if;

  with l as (
    select v.fecha,
           coalesce(nullif(d.nombre_propietario, ''), 'Sin propiedad') as propiedad,
           d.cantidad,
           d.total,
           d.total - round(d.cantidad * d.costo_unitario, 2) as ganancia,
           jsonb_build_object(
             'ventaId', v.id,
             'detalleId', d.id,
             'codigoVenta', v.codigo,
             'fecha', to_char(v.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS'),
             'detalle', d.nombre_producto || ' - ' || d.nombre_presentacion,
             'cantidad', d.cantidad,
             'precioUnitario', d.precio_unitario - d.descuento_unitario,
             'total', d.total,
             'propiedad', coalesce(nullif(d.nombre_propietario, ''), 'Sin propiedad')
           ) as linea
      from public.ventas v
      join public.detalle_ventas d on d.venta_id = v.id
     where v.estado = 'completada'
       and not d.anulado
       and (v.fecha at time zone 'America/La_Paz')::date = v_dia
  )
  select jsonb_build_object(
    'success', true,
    'fecha', to_char(v_dia, 'DD/MM/YYYY'),
    'resumen', (select jsonb_build_object('totalVentas', coalesce(sum(total), 0),
                                          'ganancia', coalesce(sum(ganancia), 0),
                                          'cantidad', coalesce(sum(cantidad), 0)) from l),
    'ventas', (select coalesce(jsonb_agg(linea order by fecha), '[]'::jsonb) from l),
    'propiedades', (select coalesce(jsonb_agg(q.p order by q.t desc), '[]'::jsonb) from (
        select sum(total) as t,
               jsonb_build_object(
                 'propiedad', propiedad, 'totalVentas', sum(total),
                 'ganancia', sum(ganancia), 'cantidad', sum(cantidad),
                 'ventas', jsonb_agg(linea order by fecha)) as p
          from l group by propiedad) q),
    'anulados', (select coalesce(jsonb_agg(jsonb_build_object(
                   'codigoVenta', a.codigo,
                   'fecha', to_char(a.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS'),
                   'detalle', a.detalle,
                   'cantidad', a.cantidad,
                   'total', a.total,
                   'motivo', a.motivo) order by a.fecha desc), '[]'::jsonb)
                 from (
                   select v.codigo, v.fecha,
                          d.nombre_producto || ' - ' || d.nombre_presentacion as detalle,
                          d.cantidad, d.total,
                          (select c.motivo
                             from public.correcciones_venta c
                            where c.venta_id = v.id
                              and (c.detalle_id = d.id or c.accion = 'anular_venta')
                            order by c.fecha desc
                            limit 1) as motivo
                     from public.ventas v
                     join public.detalle_ventas d on d.venta_id = v.id
                    where (v.estado = 'anulada' or d.anulado)
                      and (v.fecha at time zone 'America/La_Paz')::date = v_dia
                 ) a)
  ) into v_res;

  return v_res;
end $$;

create or replace view public.v_ventas_detalle
with (security_invoker = true) as
select
  v.id as venta_id, v.codigo, v.fecha, v.estado, v.usuario_id, v.cliente_id,
  d.nombre_producto, d.nombre_presentacion, d.nombre_propietario as propietario, d.cantidad,
  d.precio_unitario, d.descuento_unitario, d.total,
  round(d.cantidad * d.costo_unitario, 2)            as costo_total,
  d.total - round(d.cantidad * d.costo_unitario, 2)  as ganancia
from public.ventas v
join public.detalle_ventas d on d.venta_id = v.id
where not d.anulado;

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
where v.estado = 'completada'
  and not d.anulado;

-- ---------------------------------------------------------------------
-- 5. PERMISOS
-- ---------------------------------------------------------------------
revoke all on function public.anular_linea_venta(uuid, text) from public, anon;
revoke all on function public.editar_linea_venta(uuid, numeric, numeric, text) from public, anon;
grant execute on function public.anular_linea_venta(uuid, text) to authenticated;
grant execute on function public.editar_linea_venta(uuid, numeric, numeric, text) to authenticated;

revoke all on function public._motivo_correccion(text) from public, anon, authenticated;
revoke all on function public._ajustar_stock_venta(public.ventas, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public._recalcular_venta(uuid) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
