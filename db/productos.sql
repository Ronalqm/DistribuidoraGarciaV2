-- =====================================================================
-- MODULO PRODUCTOS (ejecutar una vez, despues de la_clave_db_completa.sql
-- y correcciones_ventas.sql). Supabase > SQL Editor. Se puede repetir.
--
-- * Solo el administrador modifica el catalogo (productos, presentaciones,
--   categorias y propiedades). Antes podia tambien el encargado.
-- * guardar_producto: crea o edita un producto con sus precios de Paquete y
--   Unidad en una sola transaccion.
-- * cambiar_estado_producto: marca Disponible / Sin stock, o desactiva.
-- * Un retornable puede no venderse (envase): se guarda sin precios.
-- * Un envase guarda sus Unidades por paquete en una presentacion inactiva
--   (sin precio). Garantias las usa para contar cajas y botellas.
--
-- Convencion que usan el POS y el catalogo: la presentacion activa con mas
-- unidades es el "Paquete"; la de 1 unidad (si el paquete tiene mas de 1) es
-- la "Unidad". presentaciones.descuento_maximo funciona como PRECIO MINIMO.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Solo el administrador escribe el catalogo
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['propietarios','categorias','productos','presentaciones'] loop
    execute format('drop policy if exists "%1$s_insert" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_update" on public.%1$s', t);
    execute format('create policy "%1$s_insert" on public.%1$s for insert to authenticated with check ((select public.es_admin()))', t);
    execute format('create policy "%1$s_update" on public.%1$s for update to authenticated using ((select public.es_admin())) with check ((select public.es_admin()))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. Crear o editar un producto
--    p_datos: { id?, nombre, categoria?, propietario?, nombre_imagen?,
--               palabras_clave? (texto separado por comas), disponible?,
--               retornable?, monto_garantia?, nro_unidades,
--               costo_paquete? (precio de agarre del paquete; vacio = sin cambio),
--               precio_paquete, minimo_paquete,
--               precio_unidad?, minimo_unidad? }
-- ---------------------------------------------------------------------
create or replace function public.guardar_producto(p_datos jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_id          uuid    := nullif(p_datos->>'id', '')::uuid;
  v_nombre      text    := nullif(trim(p_datos->>'nombre'), '');
  v_categoria   text    := nullif(trim(p_datos->>'categoria'), '');
  v_propietario text    := nullif(trim(p_datos->>'propietario'), '');
  v_imagen      text    := nullif(trim(p_datos->>'nombre_imagen'), '');
  v_claves      text[]  := array(
                             select trim(x) from unnest(string_to_array(coalesce(p_datos->>'palabras_clave', ''), ',')) x
                              where trim(x) <> '');
  v_disponible  boolean := coalesce((p_datos->>'disponible')::boolean, true);
  v_retornable  boolean := coalesce((p_datos->>'retornable')::boolean, false);
  v_garantia    numeric := coalesce(nullif(p_datos->>'monto_garantia', '')::numeric, 0);
  v_nro         numeric := nullif(p_datos->>'nro_unidades', '')::numeric;
  v_pk_precio   numeric := nullif(p_datos->>'precio_paquete', '')::numeric;
  v_pk_min      numeric := nullif(p_datos->>'minimo_paquete', '')::numeric;
  v_un_precio   numeric := nullif(p_datos->>'precio_unidad', '')::numeric;
  v_un_min      numeric := nullif(p_datos->>'minimo_unidad', '')::numeric;
  v_costo       numeric := nullif(p_datos->>'costo_paquete', '')::numeric;
  v_costo_un    numeric;
  v_sin_venta   boolean;
  v_cat_id      bigint;
  v_prop_id     uuid;
  v_pk          uuid;
  v_un          uuid;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede modificar productos' using errcode = '42501';
  end if;

  -- Validaciones (mensajes pensados para mostrarse tal cual en la app)
  if v_nombre is null then
    raise exception 'Escribe el nombre del producto';
  end if;
  -- Un retornable sin ningun precio es un envase que no se vende
  v_sin_venta := v_retornable and v_pk_precio is null and v_pk_min is null
                 and v_un_precio is null and v_un_min is null;

  if not v_sin_venta then
    if v_nro is null or v_nro < 1 or v_nro <> trunc(v_nro) then
      raise exception 'Las unidades por paquete deben ser un número entero mayor que cero';
    end if;
    if v_pk_precio is null or v_pk_precio <= 0 then
      raise exception 'El precio del paquete debe ser mayor que cero';
    end if;
    if v_pk_min is null or v_pk_min <= 0 or v_pk_min > v_pk_precio then
      raise exception 'El precio mínimo del paquete debe ser mayor que cero y no superar su precio';
    end if;
    if v_nro = 1 then
      v_un_precio := null;   -- sin paquete, no hay venta por unidad aparte
    end if;
    if v_un_precio is not null then
      if v_un_precio <= 0 then
        raise exception 'El precio por unidad debe ser mayor que cero';
      end if;
      if v_un_min is null or v_un_min <= 0 or v_un_min > v_un_precio then
        raise exception 'El precio mínimo por unidad debe ser mayor que cero y no superar su precio';
      end if;
    end if;
  end if;
  if v_sin_venta and v_nro is not null and (v_nro < 1 or v_nro <> trunc(v_nro)) then
    raise exception 'Las unidades por paquete deben ser un número entero mayor que cero';
  end if;
  if v_garantia < 0 then
    raise exception 'El monto de garantía no puede ser negativo';
  end if;
  if v_costo is not null then
    if v_costo < 0 then
      raise exception 'El precio de agarre no puede ser negativo';
    end if;
    -- La base guarda el costo por unidad; la app lo maneja por paquete
    v_costo_un := round(v_costo / v_nro, 4);
  end if;

  -- Categoria y propiedad por nombre (se crean si no existen)
  if v_categoria is not null then
    select id into v_cat_id from public.categorias where lower(nombre) = lower(v_categoria) limit 1;
    if v_cat_id is null then
      insert into public.categorias (nombre) values (v_categoria) returning id into v_cat_id;
    end if;
  end if;
  if v_propietario is not null then
    select id into v_prop_id from public.propietarios where lower(nombre) = lower(v_propietario) limit 1;
    if v_prop_id is null then
      insert into public.propietarios (nombre) values (v_propietario) returning id into v_prop_id;
    end if;
  end if;

  -- Producto
  begin
    if v_id is null then
      insert into public.productos
        (nombre, categoria_id, propietario_id, nombre_imagen, palabras_clave, disponible, retornable, monto_garantia,
         costo_referencia_unidad)
      values
        (v_nombre, v_cat_id, v_prop_id, v_imagen, v_claves, v_disponible, v_retornable, v_garantia,
         coalesce(v_costo_un, 0))
      returning id into v_id;
    else
      update public.productos
         set nombre = v_nombre, categoria_id = v_cat_id, propietario_id = v_prop_id,
             nombre_imagen = v_imagen, palabras_clave = v_claves, disponible = v_disponible,
             retornable = v_retornable, monto_garantia = v_garantia,
             costo_referencia_unidad = coalesce(v_costo_un, costo_referencia_unidad)
       where id = v_id;
      if not found then
        raise exception 'Producto no encontrado';
      end if;
    end if;
  exception when unique_violation then
    raise exception 'Ya existe un producto llamado "%" en esa propiedad', v_nombre;
  end;

  if v_sin_venta then
    -- Envase que no se vende: sus unidades por paquete quedan en una presentacion
    -- inactiva y sin precio, que no aparece en el POS ni en el catalogo
    select id into v_pk from public.presentaciones
     where producto_id = v_id order by activo desc, unidades_base desc limit 1;
    if v_pk is null then
      insert into public.presentaciones (producto_id, nombre, unidades_base, precio_venta, descuento_maximo, activo)
      values (v_id, 'Paquete', coalesce(v_nro, 1), 0, 0, false);
    else
      update public.presentaciones
         set unidades_base = coalesce(v_nro, unidades_base), activo = false
       where id = v_pk;
    end if;
    update public.presentaciones set activo = false where producto_id = v_id and activo;
    return jsonb_build_object('id', v_id);
  end if;

  -- Paquete: la presentacion activa con mas unidades
  select id into v_pk from public.presentaciones
   where producto_id = v_id and activo order by unidades_base desc limit 1;
  if v_pk is null then
    select id into v_pk from public.presentaciones where producto_id = v_id and nombre = 'Paquete' limit 1;
  end if;
  if v_pk is null then
    insert into public.presentaciones (producto_id, nombre, unidades_base, precio_venta, descuento_maximo)
    values (v_id, 'Paquete', v_nro, v_pk_precio, v_pk_min)
    returning id into v_pk;
  else
    update public.presentaciones
       set unidades_base = v_nro, precio_venta = v_pk_precio, descuento_maximo = v_pk_min, activo = true
     where id = v_pk;
  end if;

  -- Unidad: la de 1 unidad, solo si el paquete trae mas de una
  select id into v_un from public.presentaciones
   where producto_id = v_id and id <> v_pk and unidades_base = 1
   order by activo desc limit 1;

  if v_un_precio is not null then
    if v_un is null then
      select id into v_un from public.presentaciones
       where producto_id = v_id and id <> v_pk and nombre = 'Unidad' limit 1;
    end if;
    if v_un is null then
      insert into public.presentaciones (producto_id, nombre, unidades_base, precio_venta, descuento_maximo)
      values (v_id, 'Unidad', 1, v_un_precio, v_un_min);
    else
      update public.presentaciones
         set unidades_base = 1, precio_venta = v_un_precio, descuento_maximo = v_un_min, activo = true
       where id = v_un;
    end if;
  else
    -- Sin precio por unidad: se deja de vender suelto (no se borra: hay ventas que la usan)
    update public.presentaciones
       set activo = false
     where producto_id = v_id and id <> v_pk and unidades_base = 1 and activo;
  end if;

  return jsonb_build_object('id', v_id);
end $$;

-- ---------------------------------------------------------------------
-- 3. Disponible / Sin stock y activar / desactivar
-- ---------------------------------------------------------------------
create or replace function public.cambiar_estado_producto(
  p_id uuid, p_disponible boolean default null, p_activo boolean default null
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede modificar productos' using errcode = '42501';
  end if;

  update public.productos
     set disponible = coalesce(p_disponible, disponible),
         activo     = coalesce(p_activo, activo)
   where id = p_id;

  if not found then
    raise exception 'Producto no encontrado';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Permisos
-- ---------------------------------------------------------------------
revoke all on function public.guardar_producto(jsonb) from public, anon;
revoke all on function public.cambiar_estado_producto(uuid, boolean, boolean) from public, anon;
grant execute on function public.guardar_producto(jsonb) to authenticated;
grant execute on function public.cambiar_estado_producto(uuid, boolean, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
