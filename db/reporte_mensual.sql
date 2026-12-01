-- =====================================================================
-- REPORTE MENSUAL (ejecutar después de correcciones_ventas.sql.
-- Se puede repetir. Si existe prestamos.sql, también suma lo prestado.)
--
-- reporte_mensual(p_desde, p_hasta, p_propiedad, p_meses) devuelve todo lo
-- que muestra la vista Reporte mensual para un período elegido:
--   periodo / anterior : fechas del período y del período anterior de igual
--                        largo (para comparar)
--   resumen            : venta, número de ventas, ticket promedio, ganancia
--                        neta y unidades; los mismos del período anterior
--   dias               : venta y número de ventas de cada día, y la venta del
--                        día equivalente del período anterior
--   semana             : total y cuántas veces aparece cada día de la semana
--   horas              : venta por día de la semana y hora (mapa de calor)
--   productos          : venta, unidades y ganancia de cada producto
--                        (ABC, margen y más vendidos), con unidades antes
--   propiedades        : venta de cada propiedad en el período y antes
--                        (siempre todas, aunque se filtre una)
--   sin_venta          : productos disponibles sin ventas en el período
--   meses              : venta y ganancia de los últimos p_meses (y por propiedad)
--   pendientes         : dinero fuera de la caja: préstamos por cobrar y
--                        garantías retenidas (no dependen del período)
--   meta               : meta mensual guardada (general y por propiedad)
-- p_propiedad: null = todas. Respeta el RLS: un vendedor ve solo sus ventas.
-- p_comparar_desde: inicio del período anterior (por ejemplo el 1 del mes
--   pasado, para comparar "del 1 al 25" con "del 1 al 25"). null = los días
--   inmediatamente anteriores, del mismo largo.
-- No cuenta ventas ni productos anulados. Fechas en hora de Bolivia.
--
-- guardar_meta_mensual(p_general, p_propiedades): solo administrador.
-- =====================================================================
begin;

insert into public.configuracion (clave, valor)
values ('meta_mensual', '{"general": 0, "propiedades": {}}'::jsonb)
on conflict (clave) do nothing;

drop function if exists public.reporte_mensual(date, date, text, integer);

create or replace function public.reporte_mensual(
  p_desde date default null,
  p_hasta date default null,
  p_propiedad text default null,
  p_meses integer default 6,
  p_comparar_desde date default null
) returns jsonb
language plpgsql stable
set search_path = public, pg_temp
as $$
declare
  v_hoy       date := (now() at time zone 'America/La_Paz')::date;
  v_hasta     date;
  v_desde     date;
  v_dias      integer;
  v_ant_desde date;
  v_ant_hasta date;
  v_desfase   integer;
  v_meses     integer := least(greatest(coalesce(p_meses, 6), 1), 24);
  v_mes_desde date;
  v_prop      text := nullif(trim(p_propiedad), '');
  v_prestamos jsonb := jsonb_build_object('monto', 0, 'cantidad', 0);
  v_res       jsonb;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  v_hasta := least(coalesce(p_hasta, v_hoy), v_hoy);
  v_desde := coalesce(p_desde, v_hasta - 29);
  if v_desde > v_hasta then
    raise exception 'La fecha inicial no puede ser posterior a la final';
  end if;
  v_dias := v_hasta - v_desde + 1;
  if v_dias > 366 then
    raise exception 'El período no puede ser mayor a un año';
  end if;
  -- Período anterior del mismo largo; nunca se superpone con el actual
  v_ant_desde := coalesce(p_comparar_desde, v_desde - v_dias);
  if v_ant_desde >= v_desde then
    v_ant_desde := v_desde - v_dias;
  end if;
  v_ant_hasta := least(v_ant_desde + v_dias - 1, v_desde - 1);
  v_desfase   := v_desde - v_ant_desde;  -- día equivalente del período anterior
  v_mes_desde := (date_trunc('month', v_hasta) - make_interval(months => v_meses - 1))::date;

  -- Préstamos por cobrar (si el módulo de préstamos está instalado)
  if to_regclass('public.v_prestamos_app') is not null then
    begin
      execute $q$select jsonb_build_object('monto', coalesce(sum(monto_pendiente), 0), 'cantidad', count(*))
                   from public.v_prestamos_app where estado = 'pendiente'$q$
         into v_prestamos;
    exception when others then
      v_prestamos := jsonb_build_object('monto', 0, 'cantidad', 0);
    end;
  end if;

  with base as (
    select v.id as venta_id,
           (v.fecha at time zone 'America/La_Paz')       as momento,
           (v.fecha at time zone 'America/La_Paz')::date as dia,
           d.producto_id,
           d.nombre_producto,
           coalesce(nullif(d.nombre_propietario, ''), o.nombre, 'Sin propiedad') as propiedad,
           d.cantidad * d.unidades_base                  as unidades,
           d.total,
           d.total - round(d.cantidad * d.costo_unitario, 2) as neta
      from public.ventas v
      join public.detalle_ventas d on d.venta_id = v.id
      left join public.productos pr on pr.id = d.producto_id
      left join public.propietarios o on o.id = pr.propietario_id
     where v.estado = 'completada'
       and not d.anulado
       and (v.fecha at time zone 'America/La_Paz')::date between least(v_ant_desde, v_mes_desde) and v_hasta
  ),
  l   as (select * from base where v_prop is null or propiedad = v_prop),
  act as (select * from l where dia between v_desde and v_hasta),
  ant as (select * from l where dia between v_ant_desde and v_ant_hasta),
  dias as (
    select g::date as dia,
           coalesce((select sum(a.total) from act a where a.dia = g::date), 0)               as total,
           coalesce((select count(distinct a.venta_id) from act a where a.dia = g::date), 0) as ventas,
           coalesce((select sum(b.total) from ant b where b.dia = g::date - v_desfase), 0)   as total_antes
      from generate_series(v_desde, v_hasta, interval '1 day') g
  ),
  productos as (
    select a.producto_id,
           max(a.nombre_producto)       as producto,
           sum(a.unidades)              as unidades,
           sum(a.total)                 as total,
           sum(a.neta)                  as neta,
           count(distinct a.venta_id)   as ventas,
           coalesce((select sum(b.unidades) from ant b where b.producto_id = a.producto_id), 0) as unidades_antes,
           coalesce((select max(pe.unidades_base) from public.presentaciones pe
                      where pe.producto_id = a.producto_id and pe.activo), 1)                 as por_paquete
      from act a
     group by a.producto_id
     order by sum(a.total) desc
     limit 300
  ),
  props as (
    select p.propiedad,
           coalesce((select sum(m.total) from base m where m.propiedad = p.propiedad and m.dia between v_desde and v_hasta), 0) as total,
           coalesce((select sum(m.neta)  from base m where m.propiedad = p.propiedad and m.dia between v_desde and v_hasta), 0) as neta,
           coalesce((select sum(m.total) from base m where m.propiedad = p.propiedad and m.dia between v_ant_desde and v_ant_hasta), 0) as total_antes
      from (select distinct m.propiedad from base m where m.dia between v_ant_desde and v_hasta) p
  ),
  sin as (
    select p.id, p.nombre, p.nombre_imagen, o.nombre as propiedad,
           (select max((v.fecha at time zone 'America/La_Paz')::date)
              from public.detalle_ventas d
              join public.ventas v on v.id = d.venta_id
             where d.producto_id = p.id and v.estado = 'completada' and not d.anulado) as ultima
      from public.productos p
      left join public.propietarios o on o.id = p.propietario_id
     where p.activo and p.disponible
       and (v_prop is null or coalesce(o.nombre, 'Sin propiedad') = v_prop)
       and exists (select 1 from public.presentaciones pe
                    where pe.producto_id = p.id and pe.activo and pe.precio_venta > 0)
       and not exists (select 1 from act a where a.producto_id = p.id)
  ),
  meses as (
    select g::date as mes,
           coalesce((select sum(m.total) from l m where date_trunc('month', m.dia) = g), 0) as total,
           coalesce((select sum(m.neta)  from l m where date_trunc('month', m.dia) = g), 0) as neta,
           coalesce((select count(distinct m.venta_id) from l m where date_trunc('month', m.dia) = g), 0) as ventas
      from generate_series(v_mes_desde::timestamp, date_trunc('month', v_hasta::timestamp), interval '1 month') g
  ),
  meses_prop as (
    select date_trunc('month', m.dia)::date as mes, m.propiedad, sum(m.total) as total, sum(m.neta) as neta
      from base m
     where m.dia >= v_mes_desde
     group by 1, 2
  )
  select jsonb_build_object(
    'periodo', jsonb_build_object('desde', v_desde, 'hasta', v_hasta, 'dias', v_dias, 'hoy', v_hoy, 'propiedad', v_prop),
    'anterior', jsonb_build_object('desde', v_ant_desde, 'hasta', v_ant_hasta),
    'resumen', jsonb_build_object(
        'total',          (select coalesce(sum(total), 0) from act),
        'ventas',         (select count(distinct venta_id) from act),
        'neta',           (select coalesce(sum(neta), 0) from act),
        'unidades',       (select coalesce(sum(unidades), 0) from act),
        'dias_con_venta', (select count(*) from dias where total > 0),
        'total_antes',    (select coalesce(sum(total), 0) from ant),
        'ventas_antes',   (select count(distinct venta_id) from ant),
        'neta_antes',     (select coalesce(sum(neta), 0) from ant),
        'dias_con_venta_antes', (select count(distinct dia) from ant)),
    'dias', (select coalesce(jsonb_agg(jsonb_build_object('fecha', dia, 'total', total, 'ventas', ventas,
                                                          'total_antes', total_antes) order by dia), '[]'::jsonb) from dias),
    -- isodow: 1 = lunes ... 7 = domingo
    'semana', (select coalesce(jsonb_agg(jsonb_build_object('dia', s.dow, 'total', s.total, 'veces', s.veces) order by s.dow), '[]'::jsonb)
                 from (select extract(isodow from dia)::int as dow, sum(total) as total, count(*) as veces
                         from dias group by 1) s),
    'horas', (select coalesce(jsonb_agg(jsonb_build_object('dia', h.dow, 'hora', h.hora, 'total', h.total, 'ventas', h.ventas)), '[]'::jsonb)
                from (select extract(isodow from momento)::int as dow, extract(hour from momento)::int as hora,
                             sum(total) as total, count(distinct venta_id) as ventas
                        from act group by 1, 2) h),
    'productos', (select coalesce(jsonb_agg(jsonb_build_object(
                     'producto_id', producto_id, 'producto', producto, 'unidades', unidades, 'total', total,
                     'neta', neta, 'ventas', ventas, 'unidades_antes', unidades_antes, 'por_paquete', por_paquete)
                     order by total desc), '[]'::jsonb) from productos),
    'propiedades', (select coalesce(jsonb_agg(jsonb_build_object('propiedad', propiedad, 'total', total, 'neta', neta,
                                                                 'total_antes', total_antes) order by total desc, propiedad), '[]'::jsonb)
                      from props),
    'sin_venta', (select coalesce(jsonb_agg(jsonb_build_object('producto', s.nombre, 'imagen', coalesce(nullif(s.nombre_imagen, ''), s.nombre),
                                                               'propiedad', s.propiedad, 'ultima_venta', s.ultima)
                                            order by s.ultima nulls first, s.nombre), '[]'::jsonb)
                    from (select * from sin order by ultima nulls first, nombre limit 50) s),
    'sin_venta_total', (select count(*) from sin),
    'meses', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'total', total, 'neta', neta,
                                                           'ventas', ventas) order by mes), '[]'::jsonb) from meses),
    'meses_propiedad', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'propiedad', propiedad,
                                                                     'total', total, 'neta', neta) order by mes, propiedad), '[]'::jsonb)
                          from meses_prop),
    'pendientes', jsonb_build_object(
        'prestamos', v_prestamos,
        'garantias', (select jsonb_build_object(
                         'monto', coalesce(sum(round((d.cantidad - d.cantidad_devuelta) * d.subtotal / nullif(d.cantidad, 0), 2)), 0),
                         'cantidad', count(distinct g.id))
                        from public.garantias g
                        join public.detalle_garantias d on d.garantia_id = g.id
                       where g.estado in ('pendiente', 'parcial') and d.cantidad_devuelta < d.cantidad)),
    'meta', coalesce((select valor from public.configuracion where clave = 'meta_mensual'), '{"general": 0, "propiedades": {}}'::jsonb)
  ) into v_res;

  return v_res;
end $$;

-- ---------------------------------------------------------------------
-- Meta mensual (solo administrador). p_propiedades: {"Tienda": 20000, ...}
-- 0 o vacío = sin meta.
-- ---------------------------------------------------------------------
create or replace function public.guardar_meta_mensual(p_general numeric, p_propiedades jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_props jsonb := '{}'::jsonb;
  k text;
  v jsonb;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede definir la meta' using errcode = '42501';
  end if;
  if p_general is null or p_general < 0 then
    raise exception 'La meta no puede ser negativa';
  end if;
  for k, v in select * from jsonb_each(coalesce(p_propiedades, '{}'::jsonb)) loop
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0 then
      raise exception 'La meta de "%" no es válida', k;
    end if;
    if (v #>> '{}')::numeric > 0 then
      v_props := v_props || jsonb_build_object(k, round((v #>> '{}')::numeric, 2));
    end if;
  end loop;

  insert into public.configuracion (clave, valor, updated_at)
  values ('meta_mensual', jsonb_build_object('general', round(p_general, 2), 'propiedades', v_props), now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now();

  return (select valor from public.configuracion where clave = 'meta_mensual');
end $$;

revoke all on function public.reporte_mensual(date, date, text, integer, date) from public, anon;
revoke all on function public.guardar_meta_mensual(numeric, jsonb) from public, anon;
grant execute on function public.reporte_mensual(date, date, text, integer, date) to authenticated;
grant execute on function public.guardar_meta_mensual(numeric, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
