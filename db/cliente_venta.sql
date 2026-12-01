-- =====================================================================
-- NOMBRE DEL CLIENTE EN CADA VENTA
-- (ejecutar después de correcciones_ventas.sql. Se puede repetir.)
--
-- * ventas.nombre_cliente: nombre escrito al vender. Es opcional: si no se
--   escribe nada queda 'S/N' (sin nombre).
-- * registrar_venta: lo que usa el Punto de venta. Llama a crear_venta y
--   guarda el nombre en la misma transacción.
-- * Las ventas con cliente_id (por ejemplo, el cobro de un préstamo) toman
--   el nombre de ese cliente automáticamente.
-- * reporte_dia y v_historial_app devuelven el nombre para mostrarlo.
-- =====================================================================
begin;

alter table public.ventas add column if not exists nombre_cliente varchar(200) not null default 'S/N';

-- Ventas anteriores: el cliente vinculado, si lo tenían
update public.ventas v
   set nombre_cliente = c.nombre
  from public.clientes c
 where c.id = v.cliente_id
   and v.nombre_cliente = 'S/N'
   and nullif(trim(c.nombre), '') is not null;

-- Limpia el nombre: sin espacios de más; vacío = 'S/N'
create or replace function public._nombre_cliente(p_nombre text)
returns text
language sql immutable
as $$
  select coalesce(left(nullif(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), ''), 200), 'S/N')
$$;

-- Al crear una venta con cliente vinculado y sin nombre escrito, se usa el del cliente
create or replace function public._venta_nombre_cliente()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  new.nombre_cliente := public._nombre_cliente(new.nombre_cliente);
  if new.nombre_cliente = 'S/N' and new.cliente_id is not null then
    select public._nombre_cliente(nombre) into new.nombre_cliente from public.clientes where id = new.cliente_id;
    new.nombre_cliente := coalesce(new.nombre_cliente, 'S/N');
  end if;
  return new;
end $$;

drop trigger if exists trg_venta_nombre_cliente on public.ventas;
create trigger trg_venta_nombre_cliente
  before insert on public.ventas
  for each row execute function public._venta_nombre_cliente();

-- ---------------------------------------------------------------------
-- Registrar una venta con el nombre del cliente (opcional)
-- Mismos p_items y p_codigo que crear_venta.
-- ---------------------------------------------------------------------
create or replace function public.registrar_venta(
  p_items jsonb,
  p_codigo text default null,
  p_nombre_cliente text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_venta  jsonb;
  v_nombre text := public._nombre_cliente(p_nombre_cliente);
begin
  v_venta := public.crear_venta(p_items => p_items, p_codigo => p_codigo);

  -- En un reintento (venta ya registrada) no se cambia el nombre guardado
  if not coalesce((v_venta->>'existente')::boolean, false) then
    update public.ventas set nombre_cliente = v_nombre where id = (v_venta->>'id')::uuid;
  end if;

  return v_venta || jsonb_build_object('nombre_cliente',
    (select nombre_cliente from public.ventas where id = (v_venta->>'id')::uuid));
end $$;

revoke all on function public.registrar_venta(jsonb, text, text) from public, anon;
grant execute on function public.registrar_venta(jsonb, text, text) to authenticated;
revoke all on function public._venta_nombre_cliente() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Reporte del día: igual que en correcciones_ventas.sql, más 'cliente'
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
             'cliente', v.nombre_cliente,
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
                   'cliente', a.nombre_cliente,
                   'fecha', to_char(a.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS'),
                   'detalle', a.detalle,
                   'cantidad', a.cantidad,
                   'total', a.total,
                   'motivo', a.motivo) order by a.fecha desc), '[]'::jsonb)
                 from (
                   select v.codigo, v.fecha, v.nombre_cliente,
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

-- ---------------------------------------------------------------------
-- Historial: se agrega el nombre del cliente (columna nueva al final)
-- ---------------------------------------------------------------------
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
  d.total,
  v.nombre_cliente
from public.ventas v
join public.detalle_ventas d on d.venta_id = v.id
where v.estado = 'completada'
  and not d.anulado;

commit;

notify pgrst, 'reload schema';
