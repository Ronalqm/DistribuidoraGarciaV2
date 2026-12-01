-- =====================================================================
-- GARANTIAS: solo productos registrados y monto manual
-- (ejecutar una vez, despues de la_clave_db_completa.sql. Se puede repetir.)
--
-- * Si el producto escrito no existe, ya NO se crea un envase nuevo: se
--   rechaza la garantia. Debe ser un producto registrado y retornable.
-- * El monto de cada garantia ya no se guarda como monto fijo del producto.
-- * v_garantias_app suma el producto, su imagen y sus Unidades por paquete,
--   para mostrar "1 caja + 3 botellas" y la foto en la lista.
-- * Cada garantia guarda las unidades por paquete del producto en ese momento
--   (detalle_garantias.unidades_por_caja). Las antiguas quedan en NULL: se
--   registraron contando cajas, y la app las muestra como cajas.
-- * Se elimina productos.unidades_por_caja (ya no se usa).
-- * editar_garantia: el administrador corrige una garantia pendiente. Cada
--   edicion queda en movimientos_garantias (tipo 'ajuste') con lo que habia antes.
-- * El monto de una garantia puede ser 0 (envase prestado sin dinero de por medio).
-- * devolver_garantia_parcial: devuelve una parte de los envases (o todos). La
--   garantia queda 'parcial' hasta que se devuelve todo. Se devuelve el dinero
--   proporcional; en la ultima devolucion, exactamente lo que falta.
-- =====================================================================
begin;

alter table public.detalle_garantias add column if not exists unidades_por_caja integer;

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
  v_por_caja  integer;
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
      -- Solo productos ya registrados (sin distinguir mayusculas)
      select id, nombre, retornable, monto_garantia
        into pr
        from public.productos
       where lower(nombre) = lower(v_nom) and activo
       order by retornable desc, created_at
       limit 1;
      if not found then
        raise exception 'El producto "%" no está registrado. Elige uno de la lista.', v_nom;
      end if;
    else
      raise exception 'Indique el producto de la garantia';
    end if;

    if not pr.retornable then
      raise exception '"%" no es un producto retornable', pr.nombre;
    end if;

    -- Unidades por paquete del producto en este momento (queda guardado en la garantia)
    v_por_caja := round(coalesce(
    (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id and pe.activo),
    (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id),
    1))::integer;

    -- Monto: por unidad (monto_unitario), total de la linea (monto) o el del producto
    if nullif(it->>'monto', '') is not null then
      v_sub     := round((it->>'monto')::numeric, 2);
      v_monto_u := round(v_sub / v_cant, 2);
    else
      -- Sin monto escrito y sin monto fijo en el producto: se pide (0 escrito sí vale)
      if nullif(it->>'monto_unitario', '') is null and coalesce(pr.monto_garantia, 0) = 0 then
        raise exception 'Defina el monto de garantia de "%"', pr.nombre;
      end if;
      v_monto_u := coalesce(nullif(it->>'monto_unitario', '')::numeric, pr.monto_garantia);
      v_sub     := round(v_cant * coalesce(v_monto_u, 0), 2);
    end if;
    -- El monto puede ser 0 (envase prestado sin dinero), pero no negativo
    if v_monto_u is null or v_monto_u < 0 or v_sub < 0 then
      raise exception 'El monto de garantia de "%" no puede ser negativo', pr.nombre;
    end if;

    -- El monto es de cada garantia: no se guarda como valor fijo del producto

    insert into public.detalle_garantias
      (garantia_id, producto_id, nombre_producto, cantidad, monto_unitario, subtotal, unidades_por_caja)
    values
      (v_garantia, pr.id, pr.nombre, v_cant, v_monto_u, v_sub, v_por_caja)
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
  -- Devoluciones parciales: cuánto ya se devolvió (envases y dinero)
  dg.cantidad_devuelta,
  coalesce((select sum(m.monto) from public.movimientos_garantias m
             where m.detalle_garantia_id = dg.id and m.tipo = 'devolucion'), 0) as monto_devuelto,
  g.estado                                            as estado_detalle
from public.garantias g
join public.detalle_garantias dg on dg.garantia_id = g.id
left join public.clientes cl     on cl.id = g.cliente_id
left join public.productos p     on p.id = dg.producto_id
where g.estado <> 'anulada';

-- ---------------------------------------------------------------------
-- Editar una garantia pendiente (solo administrador)
-- p_datos: { producto_id?, garante, celular?, cantidad (en botellas/unidades), monto }
-- ---------------------------------------------------------------------
create or replace function public.editar_garantia(p_codigo text, p_datos jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g          public.garantias%rowtype;
  d          public.detalle_garantias%rowtype;
  pr         record;
  v_cliente  uuid;
  v_nombre   text    := nullif(trim(p_datos->>'garante'), '');
  v_celular  text    := nullif(trim(p_datos->>'celular'), '');
  v_cant     numeric := nullif(p_datos->>'cantidad', '')::numeric;
  v_monto    numeric := round(nullif(p_datos->>'monto', '')::numeric, 2);
  v_prod     uuid    := nullif(p_datos->>'producto_id', '')::uuid;
  v_por_caja integer;
  v_lineas   integer;
  v_antes    text;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede editar garantías' using errcode = '42501';
  end if;

  select * into g from public.garantias where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Garantía no encontrada';
  end if;
  if g.estado <> 'pendiente' then
    raise exception 'Solo se pueden editar garantías pendientes';
  end if;

  select count(*) into v_lineas from public.detalle_garantias where garantia_id = g.id;
  if v_lineas <> 1 then
    raise exception 'Esta garantía tiene varios productos y no se puede editar aquí';
  end if;
  select * into d from public.detalle_garantias where garantia_id = g.id;
  if d.cantidad_devuelta > 0 then
    raise exception 'Esta garantía ya tiene devoluciones y no se puede editar';
  end if;

  if v_nombre is null then
    raise exception 'Escribe el nombre del garante';
  end if;
  if v_cant is null or v_cant <= 0 or v_cant <> trunc(v_cant) then
    raise exception 'La cantidad debe ser un número entero mayor que cero';
  end if;
  if v_monto is null or v_monto < 0 then
    raise exception 'El monto de garantía no puede ser negativo';
  end if;

  select id, nombre, retornable into pr
    from public.productos
   where id = coalesce(v_prod, d.producto_id) and activo;
  if not found then
    raise exception 'El producto no existe o está inactivo';
  end if;
  if not pr.retornable then
    raise exception '"%" no es un producto retornable', pr.nombre;
  end if;

  v_por_caja := round(coalesce(
    (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id and pe.activo),
    (select max(pe.unidades_base) from public.presentaciones pe where pe.producto_id = pr.id),
    1))::integer;

  -- Garante: el mismo criterio que registrar_garantia (nombre + celular)
  select id into v_cliente
    from public.clientes
   where activo and lower(nombre) = lower(v_nombre) and coalesce(celular, '') = coalesce(v_celular, '')
   limit 1;
  if v_cliente is null then
    insert into public.clientes (nombre, celular) values (v_nombre, v_celular) returning id into v_cliente;
  end if;

  v_antes := format('Editada. Antes: %s, cantidad %s (caja de %s), Bs %s, garante %s %s',
                    d.nombre_producto, trim_scale(d.cantidad), coalesce(d.unidades_por_caja::text, 'sin dato'),
                    d.subtotal, coalesce((select nombre from public.clientes where id = g.cliente_id), '-'),
                    coalesce(g.celular, ''));

  update public.detalle_garantias
     set producto_id = pr.id,
         nombre_producto = pr.nombre,
         cantidad = v_cant,
         monto_unitario = round(v_monto / v_cant, 2),
         subtotal = v_monto,
         unidades_por_caja = v_por_caja
   where id = d.id;

  update public.garantias
     set cliente_id = v_cliente, celular = v_celular, monto_total = v_monto
   where id = g.id;

  insert into public.movimientos_garantias
    (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
  values
    (g.id, d.id, 'ajuste', v_cant, v_monto, auth.uid(), v_antes);

  return jsonb_build_object('codigo', g.codigo);
end $$;

-- ---------------------------------------------------------------------
-- Devolver una parte de los envases (o todos)
-- p_cantidad:  envases que devuelve ahora (en la misma unidad que se registró)
-- p_pendiente: lo que la app cree que falta devolver. Si no coincide, la
--              devolución ya se hizo (reintento por mala señal) y no se repite.
-- ---------------------------------------------------------------------
create or replace function public.devolver_garantia_parcial(p_codigo text, p_cantidad numeric, p_pendiente numeric default null)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  g          public.garantias%rowtype;
  d          public.detalle_garantias%rowtype;
  v_lineas   integer;
  v_pend     numeric;
  v_previo   numeric;
  v_monto    numeric(12,2);
  v_estado   text;
begin
  if not public.es_staff() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into g from public.garantias where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Garantía no encontrada';
  end if;
  if g.estado = 'anulada' then
    raise exception 'La garantía está anulada';
  end if;

  select count(*) into v_lineas from public.detalle_garantias where garantia_id = g.id;
  if v_lineas <> 1 then
    raise exception 'Esta garantía tiene varios productos: devuélvela completa';
  end if;
  select * into d from public.detalle_garantias where garantia_id = g.id for update;
  v_pend := d.cantidad - d.cantidad_devuelta;

  -- Reintento: lo que falta ya no es lo que la app tenía, la devolución ya se hizo
  if g.estado = 'devuelto' or (p_pendiente is not null and v_pend <> p_pendiente) then
    return jsonb_build_object('codigo', g.codigo, 'estado', g.estado, 'pendiente', v_pend,
                              'cantidad_devuelta', d.cantidad_devuelta, 'existente', true);
  end if;

  if p_cantidad is null or p_cantidad <= 0 or p_cantidad <> trunc(p_cantidad) then
    raise exception 'La cantidad a devolver debe ser un número entero mayor que cero';
  end if;
  if p_cantidad > v_pend then
    raise exception 'Solo faltan % por devolver', trim_scale(v_pend);
  end if;

  select coalesce(sum(monto), 0) into v_previo
    from public.movimientos_garantias
   where detalle_garantia_id = d.id and tipo = 'devolucion';

  -- Dinero a devolver: proporcional; si devuelve todo lo que falta, exactamente el resto
  v_monto := case when p_cantidad = v_pend then greatest(d.subtotal - v_previo, 0)
                  else round(d.subtotal * p_cantidad / d.cantidad, 2) end;

  update public.detalle_garantias set cantidad_devuelta = cantidad_devuelta + p_cantidad where id = d.id;

  insert into public.movimientos_garantias
    (garantia_id, detalle_garantia_id, tipo, cantidad, monto, usuario_id, observaciones)
  values
    (g.id, d.id, 'devolucion', p_cantidad, v_monto, auth.uid(),
     case when p_cantidad = v_pend then 'Devolución final' else 'Devolución parcial' end);

  v_estado := case when p_cantidad = v_pend then 'devuelto' else 'parcial' end;
  update public.garantias set estado = v_estado where id = g.id;

  return jsonb_build_object('codigo', g.codigo, 'estado', v_estado,
                            'pendiente', v_pend - p_cantidad,
                            'cantidad_devuelta', d.cantidad_devuelta + p_cantidad,
                            'monto_devuelto', v_monto);
end $$;

revoke all on function public.devolver_garantia_parcial(text, numeric, numeric) from public, anon;
grant execute on function public.devolver_garantia_parcial(text, numeric, numeric) to authenticated;

revoke all on function public.editar_garantia(text, jsonb) from public, anon;
grant execute on function public.editar_garantia(text, jsonb) to authenticated;

-- Ya no se usa: las garantias toman las Unidades por paquete del producto
alter table public.productos drop column if exists unidades_por_caja;

commit;

notify pgrst, 'reload schema';
