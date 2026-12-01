-- =====================================================================
-- PUNTO DE VENTA RÁPIDO (ejecutar después de correcciones_ventas.sql.
-- Se puede repetir.)
--
-- pos_extras(p_dias, p_limite) devuelve en una sola consulta:
--   mas_vendidos : los productos que más veces se vendieron en los últimos
--                  p_dias (para mostrarlos primero en el Punto de venta).
--                  Cuenta ventas de toda la tienda, pero no devuelve montos.
--   costos       : precio de agarre de cada presentación, SOLO para el
--                  administrador y el encargado (aviso de venta bajo costo).
--                  Para los demás usuarios, lista vacía.
-- =====================================================================
begin;

create or replace function public.pos_extras(p_dias integer default 30, p_limite integer default 8)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_dias   integer := least(greatest(coalesce(p_dias, 30), 1), 365);
  v_limite integer := least(greatest(coalesce(p_limite, 8), 1), 24);
  v_desde  date := (now() at time zone 'America/La_Paz')::date - (v_dias - 1);
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'mas_vendidos', (
      select coalesce(jsonb_agg(t.producto_id order by t.veces desc, t.unidades desc), '[]'::jsonb)
        from (
          select d.producto_id, count(distinct v.id) as veces, sum(d.cantidad * d.unidades_base) as unidades
            from public.detalle_ventas d
            join public.ventas v on v.id = d.venta_id
            join public.productos p on p.id = d.producto_id
           where v.estado = 'completada'
             and not d.anulado
             and p.activo
             and (v.fecha at time zone 'America/La_Paz')::date >= v_desde
           group by d.producto_id
           order by count(distinct v.id) desc, sum(d.cantidad * d.unidades_base) desc
           limit v_limite
        ) t),
    'costos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'presentacion_id', pe.id,
               'costo', round(p.costo_referencia_unidad * pe.unidades_base, 2))), '[]'::jsonb)
        from public.presentaciones pe
        join public.productos p on p.id = pe.producto_id
       where public.es_gestor()
         and pe.activo and p.activo
         and p.costo_referencia_unidad > 0)
  );
end $$;

revoke all on function public.pos_extras(integer, integer) from public, anon;
grant execute on function public.pos_extras(integer, integer) to authenticated;

commit;

notify pgrst, 'reload schema';
