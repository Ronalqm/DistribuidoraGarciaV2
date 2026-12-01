-- =====================================================================
-- PERMISOS DE TABLAS PARA PROYECTOS NUEVOS DE SUPABASE
-- ---------------------------------------------------------------------
-- Los proyectos de Supabase creados recientemente ya NO dan por defecto
-- permisos sobre las tablas del esquema public a los roles de la API.
-- El proyecto de La Clave sí los tenía, por eso los demás SQL no los
-- otorgan. Sin esto, al iniciar sesión sale:
--   "No tienes permiso para esta operación." (permission denied for table perfiles)
--
-- Deja la misma seguridad que el proyecto original:
--   - authenticated: leer/escribir tablas y vistas; quién ve o cambia qué
--     fila lo deciden las políticas RLS que ya crearon los otros SQL.
--   - anon (sin sesión): ninguna tabla; solo la función catalogo_publico().
--
-- Ejecutar DESPUÉS de los 11 archivos. Se puede repetir sin problema.
-- Si más adelante se agrega una tabla nueva, volver a ejecutarlo.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

-- Tablas y vistas
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on all tables in schema public from anon;
grant all on all tables in schema public to service_role;

-- Secuencias (por si alguna tabla usa serial/identity)
grant usage, select on all sequences in schema public to authenticated;
grant all on all sequences in schema public to service_role;

-- Comprobación: debe mostrar DELETE, INSERT, SELECT, UPDATE
select privilege_type
  from information_schema.role_table_grants
 where grantee = 'authenticated' and table_schema = 'public' and table_name = 'perfiles'
 order by 1;
