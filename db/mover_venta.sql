-- =====================================================================
-- CAMBIAR LA FECHA DE UNA VENTA (ejecutar despues de correcciones_ventas.sql)
-- Supabase > SQL Editor. Se puede volver a ejecutar sin danar datos.
--
-- Caso: una venta registrada pasada la medianoche (ej. 00:20 del dia 20)
-- que pertenece a la jornada anterior (dia 19).
--
-- mover_venta(p_venta_id, p_fecha, p_motivo) pasa la venta al dia elegido
-- a las 23:59:59 (hora de Bolivia), asi queda como la ultima venta de esa
-- jornada. El codigo de la venta no cambia. Solo administrador; queda en
-- correcciones_venta con la fecha anterior, la nueva, quien y por que.
-- =====================================================================
begin;

-- Nueva accion en el registro de correcciones
alter table public.correcciones_venta drop constraint if exists correcciones_venta_accion_check;
alter table public.correcciones_venta add constraint correcciones_venta_accion_check
  check (accion in ('anular_venta', 'anular_linea', 'editar_linea', 'mover_fecha'));

create or replace function public.mover_venta(p_venta_id uuid, p_fecha date, p_motivo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v        public.ventas%rowtype;
  v_motivo text;
  v_hoy    date := (now() at time zone 'America/La_Paz')::date;
  v_antes  date;
  v_nueva  timestamptz;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede cambiar la fecha de una venta' using errcode = '42501';
  end if;

  v_motivo := public._motivo_correccion(p_motivo);

  if p_fecha is null then
    raise exception 'Elige la nueva fecha de la venta';
  end if;
  if p_fecha > v_hoy then
    raise exception 'La nueva fecha no puede ser posterior a hoy';
  end if;

  select * into v from public.ventas where id = p_venta_id for update;
  if not found then
    raise exception 'Venta no encontrada';
  end if;
  if v.estado <> 'completada' then
    raise exception 'La venta esta %; solo se puede mover una venta completada', v.estado;
  end if;

  v_antes := (v.fecha at time zone 'America/La_Paz')::date;
  if v_antes = p_fecha then
    raise exception 'La venta ya figura en esa fecha';
  end if;

  v_nueva := (p_fecha + time '23:59:59') at time zone 'America/La_Paz';

  update public.ventas
     set fecha = v_nueva,
         observaciones = concat_ws(E'\n', observaciones,
           'FECHA CAMBIADA: ' || to_char(v.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI')
           || ' -> ' || to_char(p_fecha, 'DD/MM/YYYY') || '. ' || v_motivo)
   where id = p_venta_id;

  -- Los pagos de la venta pasan a la misma fecha (cuadre de caja del dia correcto)
  perform set_config('app.correccion_venta', 'on', true);
  update public.pagos set fecha = v_nueva where venta_id = p_venta_id;

  insert into public.correcciones_venta (venta_id, accion, antes, despues, motivo, usuario_id)
  values (p_venta_id, 'mover_fecha',
          jsonb_build_object('fecha', v.fecha),
          jsonb_build_object('fecha', v_nueva),
          v_motivo, auth.uid());

  return jsonb_build_object('fecha', to_char(p_fecha, 'YYYY-MM-DD'));
end $$;

revoke all on function public.mover_venta(uuid, date, text) from public, anon;
grant execute on function public.mover_venta(uuid, date, text) to authenticated;

commit;

notify pgrst, 'reload schema';
