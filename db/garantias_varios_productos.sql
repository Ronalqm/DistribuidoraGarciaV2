-- =====================================================================
-- GARANTÍAS: UNO O MÁS PRODUCTOS EN UNA SOLA GARANTÍA
-- (ejecutar después de garantias_telefonos.sql. Se puede repetir.)
--
-- registrar_garantia ya acepta varios productos (p_items). Aquí se agrega:
--   * detalle_garantias.anulado: un producto quitado al editar no se borra
--     (sus movimientos no se pueden borrar), queda anulado y con
--     cantidad_devuelta = cantidad, así ningún reporte lo cuenta como pendiente.
--   * v_garantias_app: sin las líneas anuladas y con la columna detalle_id.
--   * devolver_garantia_items: devolver por producto (todo o una parte).
--   * editar_garantia_items: editar garante, celulares y la lista de productos.
-- =====================================================================
begin;

alter table public.detalle_garantias add column if not exists anulado boolean not null default false;

-- Misma vista de siempre: sin líneas anuladas y con detalle_id al final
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
  case when g.estado = 'devuelto' then 'Devuelto' else 'Pendiente' end as estado,
  dg.producto_id,
  coalesce(nullif(p.nombre_imagen, ''), p.nombre, dg.nombre_producto) as nombre_imagen,
  coalesce(
           (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = dg.producto_id and pe.activo),
           (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = dg.producto_id),
           1)::numeric as unidades_paquete,
  dg.unidades_por_caja                                as unidades_por_caja_registro,
  dg.cantidad_devuelta,
  coalesce((select sum(m.monto) from public.movimientos_garantias m
             where m.detalle_garantia_id = dg.id and m.tipo = 'devolucion'), 0) as monto_devuelto,
  g.estado                                            as estado_detalle,
  dg.id                                               as detalle_id
from public.garantias g
join public.detalle_garantias dg on dg.garantia_id = g.id
left join public.clientes cl     on cl.id = g.cliente_id
left join public.productos p     on p.id = dg.producto_id
where g.estado <> 'anulada' and not dg.anulado;

revoke all on public.v_garantias_app from anon;
grant select on public.v_garantias_app to authenticated;
grant all on public.v_garantias_app to service_role;

-- ---------------------------------------------------------------------
-- Devolver por producto
-- p_items: [{ detalle_id, cantidad, pendiente }]
--   cantidad:  envases que devuelve ahora de ese producto (0 = nada)
--   pendiente: lo que la app cree que falta de ese producto. Si no coincide,
--              la devolución ya se hizo (reintento por mala señal) y no se repite.
-- ---------------------------------------------------------------------
create or replace function public.devolver_garantia_items(p_codigo text, p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g          public.garantias%rowtype;
  d          public.detalle_garantias%rowtype;
  it         jsonb;
  v_cant     numeric;
  v_pend     numeric;
  v_previo   numeric;
  v_monto    numeric(12,2);
  v_total    numeric(12,2) := 0;
  v_algo     boolean := false;
  v_estado   text;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Indica qué productos se devuelven';
  end if;

  select * into g from public.garantias where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Garantía no encontrada';
  end if;
  if g.estado = 'anulada' then
    raise exception 'La garantía está anulada';
  end if;

  -- 1. Revisar todo antes de tocar nada
  for it in select * from jsonb_array_elements(p_items) loop
    select * into d from public.detalle_garantias
     where id = nullif(it->>'detalle_id', '')::uuid and garantia_id = g.id and not anulado
     for update;
    if not found then
      raise exception 'Un producto no pertenece a esta garantía. Actualiza la lista.';
    end if;
    v_pend := d.cantidad - d.cantidad_devuelta;
    -- Reintento: lo que falta ya no es lo que la app tenía
    if g.estado = 'devuelto' or (nullif(it->>'pendiente', '') is not null and v_pend <> (it->>'pendiente')::numeric) then
      return jsonb_build_object('codigo', g.codigo, 'estado', g.estado, 'existente', true);
    end if;
    v_cant := coalesce(nullif(it->>'cantidad', '')::numeric, 0);
    if v_cant < 0 or v_cant <> trunc(v_cant) then
      raise exception 'La cantidad a devolver de "%" debe ser un número entero', d.nombre_producto;
    end if;
    if v_cant > v_pend then
      raise exception 'De "%" solo faltan % por devolver', d.nombre_producto, trim_scale(v_pend);
    end if;
    if v_cant > 0 then v_algo := true; end if;
  end loop;

  if not v_algo then
    raise exception 'Escribe cuántos envases devuelve';
  end if;

  -- 2. Devolver
  for it in select * from jsonb_array_elements(p_items) loop
    v_cant := coalesce(nullif(it->>'cantidad', '')::numeric, 0);
    continue when v_cant = 0;
    select * into d from public.detalle_garantias where id = (it->>'detalle_id')::uuid;
    v_pend := d.cantidad - d.cantidad_devuelta;

    select coalesce(sum(monto), 0) into v_previo
      from public.movimientos_garantias
     where detalle_garantia_id = d.id and tipo = 'devolucion';

    -- Dinero: proporcional; si devuelve todo lo que falta, exactamente el resto
    v_monto := case when v_cant = v_pend then greatest(d.subtotal - v_previo, 0)
                    else round(d.subtotal * v_cant / d.cantidad, 2) end;

    update public.detalle_garantias set cantidad_devuelta = cantidad_devuelta + v_cant where id = d.id;

    insert into public.movimientos_garantias
      (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
    values
      (g.id, d.id, 'devolucion', v_cant, v_monto, auth.uid(),
       case when v_cant = v_pend then 'Devolución final' else 'Devolución parcial' end);

    v_total := v_total + v_monto;
  end loop;

  v_estado := case
    when not exists (select 1 from public.detalle_garantias
                      where garantia_id = g.id and not anulado and cantidad_devuelta < cantidad) then 'devuelto'
    else 'parcial' end;
  update public.garantias set estado = v_estado where id = g.id;

  return jsonb_build_object('codigo', g.codigo, 'estado', v_estado, 'monto_devuelto', v_total);
end $$;

-- ---------------------------------------------------------------------
-- Editar una garantía pendiente sin devoluciones (solo administrador)
-- p_datos: { garante, celular?, items: [{ detalle_id?, producto_id, cantidad, monto }] }
--   Con detalle_id se corrige ese producto; sin detalle_id se agrega uno
--   nuevo; los que no vienen se quitan (quedan anulados).
-- ---------------------------------------------------------------------
create or replace function public.editar_garantia_items(p_codigo text, p_datos jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g          public.garantias%rowtype;
  d          public.detalle_garantias%rowtype;
  pr         record;
  it         jsonb;
  v_items    jsonb   := p_datos->'items';
  v_nombre   text    := nullif(trim(p_datos->>'garante'), '');
  v_celular  text    := nullif(trim(p_datos->>'celular'), '');
  v_cliente  uuid;
  v_det      uuid;
  v_cant     numeric;
  v_monto    numeric(12,2);
  v_por_caja integer;
  v_usados   uuid[]  := '{}';
  v_total    numeric(12,2);
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede editar garantías' using errcode = '42501';
  end if;

  select * into g from public.garantias where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Garantía no encontrada';
  end if;
  if g.estado <> 'pendiente' or exists (select 1 from public.detalle_garantias
                                         where garantia_id = g.id and not anulado and cantidad_devuelta > 0) then
    raise exception 'Solo se pueden editar garantías pendientes, sin devoluciones';
  end if;
  if v_nombre is null then
    raise exception 'Escribe el nombre del garante';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'La garantía debe tener al menos un producto';
  end if;

  for it in select * from jsonb_array_elements(v_items) loop
    v_cant  := nullif(it->>'cantidad', '')::numeric;
    v_monto := round(nullif(it->>'monto', '')::numeric, 2);
    if v_cant is null or v_cant <= 0 or v_cant <> trunc(v_cant) then
      raise exception 'La cantidad debe ser un número entero mayor que cero';
    end if;
    if v_monto is null or v_monto < 0 then
      raise exception 'El monto de garantía no puede ser negativo';
    end if;

    select id, nombre, retornable into pr
      from public.productos where id = nullif(it->>'producto_id', '')::uuid and activo;
    if not found then
      raise exception 'Un producto no existe o está inactivo';
    end if;
    if not pr.retornable then
      raise exception '"%" no es un producto retornable', pr.nombre;
    end if;

    v_por_caja := round(coalesce(
      (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id and pe.activo),
      (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id),
      1))::integer;

    v_det := nullif(it->>'detalle_id', '')::uuid;
    if v_det is null then
      -- Reintento por mala señal: si ya se agregó una línea igual, se reutiliza
      select id into v_det from public.detalle_garantias
       where garantia_id = g.id and not anulado and not (id = any(v_usados))
         and producto_id = pr.id and cantidad = v_cant and subtotal = v_monto
         and not exists (select 1 from jsonb_array_elements(v_items) x
                          where nullif(x->>'detalle_id', '')::uuid = detalle_garantias.id)
       limit 1;
    end if;

    if v_det is null then
      insert into public.detalle_garantias
        (garantia_id, producto_id, nombre_producto, cantidad, monto_unitario, subtotal, unidades_por_caja)
      values
        (g.id, pr.id, pr.nombre, v_cant, round(v_monto / v_cant, 2), v_monto, v_por_caja)
      returning id into v_det;
      insert into public.movimientos_garantias
        (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
      values
        (g.id, v_det, 'entrega', v_cant, v_monto, auth.uid(), 'Agregado al editar');
    else
      select * into d from public.detalle_garantias
       where id = v_det and garantia_id = g.id and not anulado for update;
      if not found then
        raise exception 'Un producto ya no pertenece a esta garantía. Actualiza la lista.';
      end if;
      if v_det = any(v_usados) then
        raise exception 'Un producto está repetido en la lista';
      end if;
      if d.producto_id <> pr.id or d.cantidad <> v_cant or d.subtotal <> v_monto then
        update public.detalle_garantias
           set producto_id = pr.id, nombre_producto = pr.nombre, cantidad = v_cant,
               monto_unitario = round(v_monto / v_cant, 2), subtotal = v_monto,
               unidades_por_caja = v_por_caja
         where id = d.id;
        insert into public.movimientos_garantias
          (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
        values
          (g.id, d.id, 'ajuste', v_cant, v_monto, auth.uid(),
           format('Editada. Antes: %s, cantidad %s (caja de %s), Bs %s',
                  d.nombre_producto, trim_scale(d.cantidad), coalesce(d.unidades_por_caja::text, 'sin dato'), d.subtotal));
      end if;
    end if;
    v_usados := v_usados || v_det;
  end loop;

  -- Productos quitados: quedan anulados (sus movimientos no se pueden borrar)
  for d in select * from public.detalle_garantias
            where garantia_id = g.id and not anulado and not (id = any(v_usados)) for update loop
    update public.detalle_garantias set anulado = true, cantidad_devuelta = cantidad where id = d.id;
    insert into public.movimientos_garantias
      (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
    values
      (g.id, d.id, 'ajuste', d.cantidad, 0, auth.uid(),
       format('Quitado al editar: %s, cantidad %s, Bs %s', d.nombre_producto, trim_scale(d.cantidad), d.subtotal));
  end loop;

  -- Garante: el mismo criterio que registrar_garantia (nombre + celular)
  select id into v_cliente
    from public.clientes
   where activo and lower(nombre) = lower(v_nombre) and coalesce(celular, '') = coalesce(v_celular, '')
   limit 1;
  if v_cliente is null then
    insert into public.clientes (nombre, celular) values (v_nombre, v_celular) returning id into v_cliente;
  end if;

  select coalesce(sum(subtotal), 0) into v_total
    from public.detalle_garantias where garantia_id = g.id and not anulado;

  update public.garantias
     set cliente_id = v_cliente, celular = v_celular, monto_total = v_total
   where id = g.id;

  return jsonb_build_object('codigo', g.codigo, 'monto_total', v_total);
end $$;

revoke all on function public.devolver_garantia_items(text, jsonb) from public, anon;
grant execute on function public.devolver_garantia_items(text, jsonb) to authenticated;
revoke all on function public.editar_garantia_items(text, jsonb) from public, anon;
grant execute on function public.editar_garantia_items(text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
