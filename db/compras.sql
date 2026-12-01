-- =====================================================================
-- COMPRAS EN DOS PASOS
-- (ejecutar después de la_clave_db_completa.sql. Se puede repetir.)
--
-- 1. registrar_compra_monto: se anota la compra solo con su MONTO TOTAL
--    (proveedor opcional, fecha y nota). Queda 'pendiente' de ingreso.
-- 2. ingresar_compra: más tarde se detalla qué productos llegaron, cuántos
--    y cuánto costó cada línea. La compra pasa a 'recibida':
--      * con el control de stock activo, suma el stock al inventario;
--      * siempre actualiza el costo de referencia de cada producto (el
--        "precio de agarre" que usan los reportes para la ganancia).
--
-- compras.total    = monto pagado (lo que se anotó en el paso 1)
-- compras.subtotal = suma de las líneas ingresadas (paso 2). Puede no
--                    coincidir con el total (flete, bolsas, redondeo...).
--
-- Anular: anular_compra (ya existía, solo administrador). Si la compra ya
-- había sumado stock, lo descuenta.
-- Permisos: registran e ingresan administrador y encargado; el supervisor
-- solo consulta.
-- =====================================================================
begin;

alter table public.compras add column if not exists fecha_ingreso   timestamptz;
alter table public.compras add column if not exists usuario_ingreso uuid references public.perfiles(id);
create index if not exists idx_compras_estado_fecha on public.compras (estado, fecha desc);

-- ---------------------------------------------------------------------
-- 1. Anotar una compra con su monto total
-- ---------------------------------------------------------------------
create or replace function public.registrar_compra_monto(
  p_total numeric,
  p_proveedor text default null,
  p_fecha date default null,
  p_observaciones text default null,
  p_codigo text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_hoy       date := (now() at time zone 'America/La_Paz')::date;
  v_fecha     date := coalesce(p_fecha, (now() at time zone 'America/La_Paz')::date);
  v_total     numeric(12,2) := round(p_total, 2);
  v_nombre    text := nullif(trim(p_proveedor), '');
  v_proveedor uuid;
  v_almacen   uuid := public.almacen_principal();
  v_codigo    text := nullif(trim(p_codigo), '');
  v_ex        record;
  v_id        uuid;
begin
  if not public.es_gestor() then
    raise exception 'Solo el administrador o el encargado registran compras' using errcode = '42501';
  end if;
  if v_total is null or v_total <= 0 then
    raise exception 'El monto de la compra debe ser mayor que cero';
  end if;
  if v_fecha > v_hoy then
    raise exception 'La fecha de la compra no puede ser posterior a hoy';
  end if;
  if v_fecha < v_hoy - 366 then
    raise exception 'La fecha de la compra es de hace más de un año';
  end if;
  if v_almacen is null then
    raise exception 'Almacen no valido';
  end if;

  -- Código generado por la app (permite reintentar sin duplicar)
  if v_codigo is not null and v_codigo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'Codigo de compra invalido';
  end if;
  if v_codigo is null then
    v_codigo := public.generar_codigo('C');
  end if;
  select id, total, usuario_id into v_ex from public.compras where codigo = v_codigo;
  if found then
    if v_ex.usuario_id = auth.uid() then
      return jsonb_build_object('id', v_ex.id, 'codigo', v_codigo, 'total', v_ex.total, 'existente', true);
    end if;
    v_codigo := v_codigo || '-' || lpad((nextval('public.seq_codigos') % 1000)::text, 3, '0');
  end if;

  -- Proveedor por nombre (sin distinguir mayúsculas); se crea si no existe
  if v_nombre is not null then
    select id into v_proveedor from public.proveedores
     where activo and lower(nombre) = lower(v_nombre)
     order by created_at limit 1;
    if v_proveedor is null then
      insert into public.proveedores (nombre) values (v_nombre) returning id into v_proveedor;
    end if;
  end if;

  insert into public.compras (codigo, proveedor_id, usuario_id, almacen_id, fecha, subtotal, total, estado, observaciones)
  values (v_codigo, v_proveedor, auth.uid(), v_almacen,
          -- Hoy: la hora real. Otro día: mediodía de ese día (hora de Bolivia)
          case when v_fecha = v_hoy then now() else (v_fecha + time '12:00') at time zone 'America/La_Paz' end,
          0, v_total, 'pendiente', nullif(trim(p_observaciones), ''))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'total', v_total);
end $$;

-- ---------------------------------------------------------------------
-- 2. Ingresar los productos de una compra anotada
-- p_items: [{ presentacion_id, cantidad, costo_total }]
--   cantidad    = cuántas presentaciones llegaron (ej. 10 paquetes)
--   costo_total = cuánto costó esa línea completa (ej. Bs 300 por los 10)
-- ---------------------------------------------------------------------
create or replace function public.ingresar_compra(p_codigo text, p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  c        public.compras%rowtype;
  d        public.detalle_compras%rowtype;
  it       jsonb;
  pr       record;
  v_cant   numeric(12,3);
  v_costo  numeric(12,2);
  v_suma   numeric(12,2) := 0;
  v_lineas integer := 0;
begin
  if not public.es_gestor() then
    raise exception 'Solo el administrador o el encargado ingresan compras' using errcode = '42501';
  end if;

  select * into c from public.compras where codigo = trim(p_codigo) for update;
  if not found then
    raise exception 'Compra no encontrada';
  end if;
  if c.estado = 'recibida' then
    -- reintento (se perdió la respuesta): no se ingresa dos veces
    return jsonb_build_object('codigo', c.codigo, 'subtotal', c.subtotal, 'total', c.total, 'existente', true);
  end if;
  if c.estado <> 'pendiente' then
    raise exception 'La compra está anulada';
  end if;
  if exists (select 1 from public.detalle_compras where compra_id = c.id) then
    raise exception 'Esta compra ya tiene productos cargados';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Agrega al menos un producto';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    v_cant  := nullif(it->>'cantidad', '')::numeric;
    v_costo := round(nullif(it->>'costo_total', '')::numeric, 2);
    if v_cant is null or v_cant <= 0 or v_cant <> trunc(v_cant) then
      raise exception 'La cantidad debe ser un número entero mayor que cero';
    end if;
    if v_costo is null or v_costo < 0 then
      raise exception 'Indica el costo de cada producto';
    end if;

    select pe.id as presentacion_id, pe.producto_id, pe.nombre as presentacion,
           pe.unidades_base, p.nombre as producto
      into pr
      from public.presentaciones pe
      join public.productos p on p.id = pe.producto_id
     where pe.id = nullif(it->>'presentacion_id', '')::uuid and p.activo;
    if not found then
      raise exception 'El producto no existe o está inactivo';
    end if;

    -- Con la compra todavía pendiente, el trigger no mueve stock: se hace abajo
    insert into public.detalle_compras
      (compra_id, producto_id, presentacion_id, nombre_producto, nombre_presentacion,
       cantidad, unidades_base, costo_unitario, subtotal)
    values
      (c.id, pr.producto_id, pr.presentacion_id, pr.producto, pr.presentacion,
       v_cant, pr.unidades_base, round(v_costo / (v_cant * pr.unidades_base), 4), v_costo);

    v_suma := v_suma + v_costo;
    v_lineas := v_lineas + 1;
  end loop;

  update public.compras
     set estado = 'recibida', subtotal = v_suma,
         fecha_ingreso = now(), usuario_ingreso = auth.uid()
   where id = c.id;
  c.estado := 'recibida';

  -- Entrada de stock (si el control está activo) y nuevo costo de referencia
  for d in select * from public.detalle_compras where compra_id = c.id loop
    perform public._entrada_compra(d, c);
  end loop;

  return jsonb_build_object('codigo', c.codigo, 'subtotal', v_suma, 'total', c.total,
                            'lineas', v_lineas, 'stock', public.control_stock_activo());
end $$;

-- Anular por código (envuelve anular_compra, que solo usa el administrador)
create or replace function public.anular_compra_codigo(p_codigo text, p_motivo text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Escribe el motivo de la anulación';
  end if;
  select id into v_id from public.compras where codigo = trim(p_codigo);
  if not found then
    raise exception 'Compra no encontrada';
  end if;
  perform public.anular_compra(v_id, trim(p_motivo));
  return jsonb_build_object('codigo', trim(p_codigo));
end $$;

-- ---------------------------------------------------------------------
-- Vista para la app
-- ---------------------------------------------------------------------
drop view if exists public.v_compras_app;
create view public.v_compras_app
with (security_invoker = true) as
select
  c.codigo,
  c.fecha,
  to_char(c.fecha at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_texto,
  to_char(c.fecha at time zone 'America/La_Paz', 'YYYY-MM-DD') as dia,
  coalesce(pv.nombre, '') as proveedor,
  c.total,
  c.subtotal,
  c.estado,
  coalesce(c.observaciones, '') as observaciones,
  to_char(c.fecha_ingreso at time zone 'America/La_Paz', 'DD/MM/YYYY HH24:MI:SS') as fecha_ingreso_texto,
  coalesce(trim(concat_ws(' ', pf.nombre, pf.apellido)), '') as registrado_por,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'producto', d.nombre_producto,
             'presentacion', d.nombre_presentacion,
             'cantidad', d.cantidad,
             'unidades_base', d.unidades_base,
             'costo_total', d.subtotal,
             'imagen', coalesce(nullif(p.nombre_imagen, ''), p.nombre, d.nombre_producto))
             order by d.nombre_producto)
      from public.detalle_compras d
      left join public.productos p on p.id = d.producto_id
     where d.compra_id = c.id), '[]'::jsonb) as items
from public.compras c
left join public.proveedores pv on pv.id = c.proveedor_id
left join public.perfiles pf on pf.id = c.usuario_id;

revoke all on public.v_compras_app from anon;
grant select on public.v_compras_app to authenticated;

revoke all on function public.registrar_compra_monto(numeric, text, date, text, text) from public, anon;
revoke all on function public.ingresar_compra(text, jsonb) from public, anon;
revoke all on function public.anular_compra_codigo(text, text) from public, anon;
grant execute on function public.registrar_compra_monto(numeric, text, date, text, text) to authenticated;
grant execute on function public.ingresar_compra(text, jsonb) to authenticated;
grant execute on function public.anular_compra_codigo(text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
