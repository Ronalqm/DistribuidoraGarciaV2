-- =====================================================================
-- DASHBOARD (ejecutar despues de la_clave_db_completa.sql y
-- correcciones_ventas.sql). Supabase > SQL Editor. Se puede repetir.
--
-- dashboard_resumen(p_dias, p_meses) devuelve en una sola consulta:
--   dias        : venta de cada dia de los ultimos p_dias (con ceros)
--   anterior    : total y dias con venta de los p_dias anteriores (para comparar)
--   semana      : total por dia de la semana y cuantas veces aparece ese dia
--   top         : 5 productos con mas unidades vendidas, su tamano de paquete
--                 y sus unidades del periodo anterior
--   propiedades : venta de cada propiedad en el mes en curso (del 1 a hoy)
--                 y en los mismos dias del mes anterior (para comparar)
--   sin_venta   : productos disponibles sin ventas en el periodo, con su
--                 ultima venta (los 50 mas antiguos) y cuantos son en total
--   meses       : venta y ganancia neta (venta - agarre) de los ultimos p_meses
--   meses_propiedad : lo mismo, separado por propiedad (filtro del grafico "por mes")
-- Respeta el RLS: un vendedor ve solo sus ventas; supervisor+ ve todas.
-- No cuenta ventas ni productos anulados. Fechas en hora de Bolivia.
-- =====================================================================
begin;

create or replace function public.dashboard_resumen(p_dias integer default 30, p_meses integer default 6)
returns jsonb
language plpgsql stable
set search_path = public, pg_temp
as $$
declare
  v_hoy       date := (now() at time zone 'America/La_Paz')::date;
  v_dias      integer := least(greatest(coalesce(p_dias, 30), 1), 366);
  v_meses     integer := least(greatest(coalesce(p_meses, 6), 1), 24);
  v_desde     date;
  v_ant_desde date;
  v_mes_desde date;
  v_mes_ini   date;
  v_mant_ini  date;
  v_mant_fin  date;
  v_res       jsonb;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  v_desde     := v_hoy - (v_dias - 1);
  v_ant_desde := v_desde - v_dias;
  v_mes_desde := (date_trunc('month', v_hoy) - make_interval(months => v_meses - 1))::date;
  -- Mes en curso y los mismos dias del mes anterior (ej. 1-19 nov vs 1-19 oct)
  v_mes_ini   := date_trunc('month', v_hoy)::date;
  v_mant_ini  := (v_mes_ini - interval '1 month')::date;
  v_mant_fin  := least(v_mant_ini + (v_hoy - v_mes_ini), v_mes_ini - 1);

  with l as (
    select (v.fecha at time zone 'America/La_Paz')::date              as dia,
           d.producto_id,
           d.nombre_producto,
           -- la propiedad guardada en la venta; si no hay, la actual del producto
           coalesce(nullif(d.nombre_propietario, ''), o.nombre, 'Sin propiedad') as propiedad,
           d.cantidad * d.unidades_base                                as unidades,
           d.total,
           d.total - round(d.cantidad * d.costo_unitario, 2)            as neta
      from public.ventas v
      join public.detalle_ventas d on d.venta_id = v.id
      left join public.productos pr on pr.id = d.producto_id
      left join public.propietarios o on o.id = pr.propietario_id
     where v.estado = 'completada'
       and not d.anulado
       and (v.fecha at time zone 'America/La_Paz')::date >= least(v_ant_desde, v_mes_desde, v_mant_ini)
  ),
  actual as (select * from l where l.dia >= v_desde),
  previo as (select * from l where l.dia >= v_ant_desde and l.dia < v_desde),
  dias as (
    select g::date as dia,
           coalesce((select sum(a.total) from actual a where a.dia = g::date), 0) as total
      from generate_series(v_desde, v_hoy, interval '1 day') g
  ),
  top as (
    select a.producto_id,
           max(a.nombre_producto) as producto,
           sum(a.unidades)        as unidades,
           sum(a.total)           as total
      from actual a
     group by a.producto_id
     order by sum(a.unidades) desc, sum(a.total) desc
     limit 5
  ),
  props as (
    select p.propiedad,
           coalesce((select sum(m.total) from l m where m.propiedad = p.propiedad and m.dia >= v_mes_ini), 0) as total,
           coalesce((select sum(m.total) from l m where m.propiedad = p.propiedad
                      and m.dia between v_mant_ini and v_mant_fin), 0) as total_antes
      from (select distinct m.propiedad from l m where m.dia >= v_mant_ini) p
  ),
  -- Productos que se pueden vender (disponibles, con precio) y no se vendieron
  sin as (
    select p.id, p.nombre, p.nombre_imagen, o.nombre as propiedad,
           (select max((v.fecha at time zone 'America/La_Paz')::date)
              from public.detalle_ventas d
              join public.ventas v on v.id = d.venta_id
             where d.producto_id = p.id and v.estado = 'completada' and not d.anulado) as ultima
      from public.productos p
      left join public.propietarios o on o.id = p.propietario_id
     where p.activo and p.disponible
       and exists (select 1 from public.presentaciones pe
                    where pe.producto_id = p.id and pe.activo and pe.precio_venta > 0)
       and not exists (select 1 from actual a where a.producto_id = p.id)
  ),
  meses as (
    select g::date as mes,
           coalesce((select sum(l.total) from l where date_trunc('month', l.dia) = g), 0) as total,
           coalesce((select sum(l.neta)  from l where date_trunc('month', l.dia) = g), 0) as neta
      from generate_series(v_mes_desde::timestamp, date_trunc('month', v_hoy::timestamp), interval '1 month') g
  ),
  -- Venta y ganancia de cada mes por propiedad (solo los meses con venta)
  meses_prop as (
    select date_trunc('month', l.dia)::date as mes, l.propiedad,
           sum(l.total) as total, sum(l.neta) as neta
      from l
     where l.dia >= v_mes_desde
     group by 1, 2
  )
  select jsonb_build_object(
    'desde', to_char(v_desde, 'YYYY-MM-DD'),
    'hasta', to_char(v_hoy, 'YYYY-MM-DD'),
    'dias', (select coalesce(jsonb_agg(jsonb_build_object('fecha', to_char(dia, 'YYYY-MM-DD'), 'total', total) order by dia), '[]'::jsonb) from dias),
    'anterior', (select jsonb_build_object(
                   'desde', to_char(v_ant_desde, 'YYYY-MM-DD'),
                   'hasta', to_char(v_desde - 1, 'YYYY-MM-DD'),
                   'total', coalesce(sum(b.total), 0),
                   'dias_con_venta', count(distinct b.dia))
                   from previo b),
    -- isodow: 1 = lunes ... 7 = domingo
    'semana', (select coalesce(jsonb_agg(jsonb_build_object('dia', s.dow, 'total', s.total, 'veces', s.veces) order by s.dow), '[]'::jsonb)
                 from (select extract(isodow from dia)::int as dow, sum(total) as total, count(*) as veces
                         from dias group by 1) s),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
                     'producto', t.producto,
                     'unidades', t.unidades,
                     'total', t.total,
                     'unidades_antes', coalesce((select sum(b.unidades) from previo b where b.producto_id = t.producto_id), 0),
                     -- tamano de paquete actual: presentacion activa mas grande (o la inactiva de un envase)
                     'por_paquete', coalesce(
                        (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = t.producto_id and pe.activo),
                        (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = t.producto_id),
                        1)
                   ) order by t.unidades desc, t.total desc), '[]'::jsonb) from top t),
    'mes_propiedades', jsonb_build_object(
                       'desde', to_char(v_mes_ini, 'YYYY-MM-DD'), 'hasta', to_char(v_hoy, 'YYYY-MM-DD'),
                       'antes_desde', to_char(v_mant_ini, 'YYYY-MM-DD'), 'antes_hasta', to_char(v_mant_fin, 'YYYY-MM-DD')),
    'propiedades', (select coalesce(jsonb_agg(jsonb_build_object(
                       'propiedad', p.propiedad, 'total', p.total, 'total_antes', p.total_antes)
                       order by p.total desc, p.propiedad), '[]'::jsonb) from props p),
    'sin_venta', (select coalesce(jsonb_agg(jsonb_build_object(
                     'producto', s.nombre,
                     'imagen', coalesce(nullif(s.nombre_imagen, ''), s.nombre),
                     'propiedad', s.propiedad,
                     'ultima_venta', to_char(s.ultima, 'YYYY-MM-DD'))
                     order by s.ultima nulls first, s.nombre), '[]'::jsonb)
                    from (select * from sin order by ultima nulls first, nombre limit 50) s),
    'sin_venta_total', (select count(*) from sin),
    'meses', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'total', total, 'neta', neta) order by mes), '[]'::jsonb) from meses),
    'meses_propiedad', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'propiedad', propiedad,
                                                                     'total', total, 'neta', neta) order by mes, propiedad), '[]'::jsonb)
                          from meses_prop)
  ) into v_res;

  return v_res;
end $$;

revoke all on function public.dashboard_resumen(integer, integer) from public, anon;
grant execute on function public.dashboard_resumen(integer, integer) to authenticated;

commit;

notify pgrst, 'reload schema';
