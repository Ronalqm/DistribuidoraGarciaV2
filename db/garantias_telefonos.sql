-- =====================================================================
-- GARANTÍAS: UNO O MÁS NÚMEROS DE CELULAR
-- (ejecutar después de permisos_tablas.sql. Se puede repetir.)
--
-- La app guarda los números juntos en la misma columna "celular",
-- separados por coma: "70000000, 71111111". Las funciones de garantías no
-- cambian; solo hace falta que la columna admita más de 30 caracteres.
--
-- Postgres no deja ampliar una columna que usa una vista, así que las vistas
-- que la usan (v_garantias_app y v_garantias_pendientes) se guardan tal como
-- están, se borran y se vuelven a crear idénticas, con sus mismos permisos.
-- =====================================================================
begin;

do $$
declare
  v_vistas  text[] := array['v_garantias_app', 'v_garantias_pendientes'];
  v_nombre  text;
  v_def     text;
  v_opc     text[];
  v_guardadas jsonb := '[]'::jsonb;
  r         jsonb;
begin
  -- Ya ampliadas: no hay nada que hacer
  if (select character_maximum_length from information_schema.columns
       where table_schema = 'public' and table_name = 'garantias' and column_name = 'celular') >= 200
     and (select character_maximum_length from information_schema.columns
       where table_schema = 'public' and table_name = 'clientes' and column_name = 'celular') >= 200 then
    raise notice 'Las columnas ya admiten varios números';
    return;
  end if;

  -- 1. Guardar la definición de cada vista
  foreach v_nombre in array v_vistas loop
    select pg_get_viewdef(c.oid, true), c.reloptions into v_def, v_opc
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = v_nombre and c.relkind = 'v';
    if v_def is not null then
      v_guardadas := v_guardadas || jsonb_build_object('nombre', v_nombre, 'def', v_def,
                                                       'opc', coalesce(array_to_string(v_opc, ', '), ''));
    end if;
  end loop;

  -- 2. Borrarlas, ampliar las columnas y 3. volver a crearlas
  for r in select * from jsonb_array_elements(v_guardadas) loop
    execute format('drop view public.%I', r->>'nombre');
  end loop;

  alter table public.garantias alter column celular type varchar(200);
  alter table public.clientes  alter column celular type varchar(200);

  for r in select * from jsonb_array_elements(v_guardadas) loop
    execute format('create view public.%I %s as %s',
                   r->>'nombre',
                   case when r->>'opc' <> '' then 'with (' || (r->>'opc') || ')' else '' end,
                   r->>'def');
    -- Mismos permisos que dejan los demás SQL: solo usuarios con sesión
    execute format('revoke all on public.%I from anon', r->>'nombre');
    execute format('grant select on public.%I to authenticated', r->>'nombre');
    execute format('grant all on public.%I to service_role', r->>'nombre');
  end loop;
end $$;

commit;

-- Comprobación: las dos deben decir 200
select table_name, character_maximum_length
  from information_schema.columns
 where table_schema = 'public' and column_name = 'celular' and table_name in ('garantias', 'clientes')
 order by 1;
