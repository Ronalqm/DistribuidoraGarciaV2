# Copia de la app para una NUEVA TIENDA

Este proyecto es una **copia** (hecha el 2026-11-26 y sincronizada por última vez el
2026-11-26 con la **v3.2.2**: menú con perfil y submenú de sesión) de la app de *Distribuidora La Clave*,
que está en `C:\Users\KradAce\Desktop\Sources\app-tienda`. **No tocar el original.**
El objetivo es adaptar esta copia para **otra tienda**: otro nombre, otro logo y
**otro proyecto de Supabase** (base de datos propia, nada compartido con La Clave).

El dueño habla español: toda la interfaz, los mensajes y los comentarios van en español.

---

## Estado de la adaptación (actualizar al avanzar)

- [ ] 0. Pedir al usuario los datos de la tienda nueva (ver "Datos que hay que pedir")
- [ ] 1. Crear el proyecto de Supabase nuevo y configurar `js/supabase-config.js`
- [ ] 2. Configurar Auth y ejecutar los SQL **en orden** (ver "Base de datos")
- [ ] 3. Crear el usuario administrador
- [ ] 4. Cambiar nombre, logo y textos de la tienda (ver "Qué cambiar de marca")
- [ ] 5. Cambiar el nombre de caché del service worker y reiniciar la versión
- [ ] 6. Vaciar `Imagenes productos/` (son fotos de La Clave) y cargar las nuevas
- [ ] 7. Borrar los respaldos viejos `bk/` y `js/bk/` (no se usan)
- [ ] 8. Cargar propiedades, categorías y productos desde la vista Productos — o importarlos (y las ventas viejas) desde Google Sheets con `importar/importar_sheets.py` (instrucciones en su cabecera; genera SQL para el SQL Editor, probado el 2026-11-30 en Postgres local). Los CSV y `importar/sql/` tienen datos del negocio: no publicarlos (hay `.gitignore`)
- [ ] 9. `git init` (repositorio nuevo, sin el historial de La Clave) y publicar

---

## Datos que hay que pedir antes de empezar

| Dato | Dónde se usa hoy (valor de La Clave) |
|---|---|
| Nombre de la tienda y nombre corto | "Distribuidora La Clave" / "La Clave" (ver lista de archivos abajo) |
| Logo (PNG cuadrado, fondo blanco) | `image/logo-256.png`, `image/Logo-T.png`, `image/Logo.png`, `image/Logo-claro.jpeg` |
| WhatsApp de pedidos del catálogo público | `59168266950` en `index.html` (línea ~955) y `js/index.js` (línea ~114) |
| País / prefijo de WhatsApp | `591` (Bolivia) en `numeroWhatsapp()` de `js/garantias.js` y `telefonoWhatsapp()` de `js/nota.js` |
| Moneda | "Bs" en todos los `js/*.js` (funciones `bs()`), locale `es-BO` |
| Zona horaria | `America/La_Paz` en casi todos los `db/*.sql` |
| % de ganancia estimada | `PORCENTAJE_GANANCIA = 0.03` en `js/reportes.js` y `js/dashboard.js` |
| Textos de la nota (ticket 80 mm) | "¡Gracias por su compra!", etc. en `js/nota.js` |
| Color de marca (opcional) | `--app-brand` (Garcia: #2563eb azul; La Clave era #ff8c00 naranja) en `css/tema.css`, `--primary-color`/`--brand` en `index.html`, `--naranja*` en `css/garantias.css`; `theme_color` en `manifest.json` |

Si la tienda nueva también es de Bolivia, moneda, prefijo y zona horaria quedan igual.

---

## Arquitectura

- **PWA estática** (HTML + CSS + JS sin compilación) + **Supabase** (Postgres, Auth, RPC, RLS).
- No hay Node en esta máquina; Python sí. Se prueba con Postgres local y Chrome sin pantalla (ver "Pruebas").
- `js/data.js`: capa de datos `window.Datos` (todas las llamadas a Supabase). Errores de red → excepción; rechazos del servidor → `ErrorDatos` o `{ success:false, message }`.
- `js/tema.js`: tema claro/oscuro, `icono('nombre')` (Bootstrap Icons por acción) y `Sensacion` (vibración/sonido).
- `js/cabecera.js`: cabecera y menú comunes (enlaces y tema). Al final del menú va el perfil del usuario (iniciales, nombre, correo, rol vía `Datos.miPerfil()` → `perfiles` + `mi_rol()`, guardado en sessionStorage `perfil_menu`); al tocarlo se despliega el submenú con Bloquear y Cerrar sesión. Vibración y sonido ya no están en el menú (quedan con sus valores por defecto en `Sensacion`).
- `css/tema.css`: colores (`--app-*`, claro y oscuro) y **sistema de botones** `.boton` + `.boton-principal` (verde, confirmar) / `-marca` (naranja, abrir) / `-info` (azul suave) / `-neutro` / `-peligro-suave` / `-peligro` / `-oscuro` / `-whatsapp`, tamaños `-grande` `-chico` `-icono`.
- `sw.js`: service worker; precarga todos los archivos de `ARCHIVOS_APP`. **Al agregar un archivo nuevo, sumarlo ahí.**

| Vista | HTML | JS | CSS | SQL que necesita |
|---|---|---|---|---|
| Login / catálogo público | `index.html` | `js/index.js` | (en el HTML) | `la_clave_db_completa.sql` |
| Punto de venta | `pos.html` | `js/pos.js` | (en el HTML) | `cliente_venta.sql`, `pos_rapido.sql`, `prestamos.sql` |
| Productos | `productos.html` | `js/productos.js` | (en el HTML) | `productos.sql` |
| Reporte del día | `reportes.html` | `js/reportes.js` | (en el HTML) | `correcciones_ventas.sql`, `mover_venta.sql`, `cliente_venta.sql` |
| Reporte mensual | `dashboard.html` | `js/dashboard.js` | `css/reporte_mensual.css` | `reporte_mensual.sql` |
| Historial y notas | `historial.html` | `js/historial.js` | (en el HTML) | `cliente_venta.sql` |
| Garantías | `garantias.html` | `js/garantias.js` | `css/garantias.css` | `garantias.sql`, `garantias_telefonos.sql`, `garantias_varios_productos.sql` |
| Préstamos | `prestamos.html` | `js/prestamos.js` | `css/garantias.css` + `css/prestamos.css` | `prestamos.sql` |
| Compras | `compras.html` | `js/compras.js` | `garantias.css` + `prestamos.css` + `compras.css` | `compras.sql` |
| Nota 80 mm (venta / garantía / préstamo) | `nota.html` | `js/nota.js` + `js/pdf.js` | `css/nota.css` | — |

`db/dashboard.sql` (función `dashboard_resumen`) quedó de la versión anterior del Reporte mensual: ya no la usa la app, pero no estorba.

---

## Base de datos (Supabase nuevo)

1. Crear proyecto en Supabase. En **Project Settings > API Keys** copiar la URL y la llave **publishable** (`sb_publishable_…`, o la `anon` legacy) a `js/supabase-config.js`. El archivo copiado trae la `anon` del proyecto de La Clave: hay que reemplazarla.
   - **NUNCA** poner la `service_role` ni la `sb_secret_…` en el front: saltan todo el RLS. La Clave la tuvo por error (se corrigió en la v3.2.1 y hubo que rotarla). Antes de publicar, decodificar el JWT y confirmar `role = anon`, sin imprimir el valor. **Nunca imprimir claves** en la conversación.
2. **Authentication > Providers > Email**: desactivar "Allow new users to sign up". Los usuarios se crean en **Authentication > Users**.
3. **SQL Editor**: ejecutar estos archivos **en este orden** (verificado el 2026-11-26 sobre una base vacía; todos se pueden repetir):

   | # | Archivo | Qué agrega |
   |---|---|---|
   | 1 | `db/la_clave_db_completa.sql` | Tablas, stock, ventas, compras, garantías, RLS, roles |
   | 2 | `db/correcciones_ventas.sql` | Anular/editar líneas de venta, auditoría, `reporte_dia` |
   | 3 | `db/productos.sql` | Alta/edición de productos (`guardar_producto`) |
   | 4 | `db/garantias.sql` | Garantías: monto 0, devolución parcial, edición |
   | 5 | `db/dashboard.sql` | (versión anterior del reporte mensual; opcional) |
   | 6 | `db/mover_venta.sql` | Cambiar la fecha de una venta |
   | 7 | `db/prestamos.sql` | Préstamos (pagar/devolver por partes) |
   | 8 | `db/compras.sql` | Compras en dos pasos (monto, luego ingreso) |
   | 9 | `db/cliente_venta.sql` | Nombre del cliente en la venta (S/N). **Redefine `reporte_dia`: si se re-ejecuta el #2, volver a ejecutar este** |
   | 10 | `db/pos_rapido.sql` | Más vendidos y aviso de agarre en el POS |
   | 11 | `db/reporte_mensual.sql` | Reporte mensual, meta mensual |
   | 12 | `db/permisos_tablas.sql` | **Obligatorio en proyectos nuevos de Supabase**: ya no dan permisos de tablas por defecto a `authenticated` (La Clave sí los tenía). Sin esto el login falla con "No tienes permiso para esta operación". Repetir si se agrega una tabla |
   | 13 | `db/garantias_telefonos.sql` | Garantías con **uno o más celulares**: amplía `garantias.celular` y `clientes.celular` a 200 (rehace `v_garantias_app` y `v_garantias_pendientes` iguales). La app guarda los números en ese campo separados por coma ("70000000, 71111111"); las funciones no cambian. Hasta 5 números (`MAX_TELEFONOS` en `js/garantias.js`) |
   | 14 | `db/garantias_varios_productos.sql` | Garantías con **uno o más productos** (hasta 10, `MAX_PRODUCTOS`): columna `detalle_garantias.anulado` (un producto quitado al editar queda anulado con `cantidad_devuelta = cantidad`, porque sus movimientos no se borran), `v_garantias_app` sin anulados y con `detalle_id`, `devolver_garantia_items` (devolver por producto, idempotente por `pendiente`) y `editar_garantia_items` (admin; agrega/corrige/quita productos). Sin este SQL la app sigue funcionando con garantías de un producto |

   El archivo #1 tiene el nombre "la_clave" pero sirve para cualquier tienda (se puede renombrar; su cabecera dice "DISTRIBUIDORA LA CLAVE").
4. **Administrador** (reemplazar el correo), en el SQL Editor:
   ```sql
   update public.perfiles
      set rol_id = (select id from public.roles where nombre = 'administrador'), activo = true
    where id = (select id from auth.users where email = 'CORREO_DEL_DUEÑO');
   ```
   Otros usuarios nacen como `vendedor` inactivo: `update public.perfiles set activo = true where id = (select id from auth.users where email = '...');`
   Roles: `administrador` (todo), `encargado` (productos, compras, inventario), `supervisor` (ve reportes), `vendedor`.
5. **Control de stock** viene **apagado** (las ventas no descuentan inventario). Encenderlo solo después de cargar el stock inicial: `select public.activar_control_stock(true);` (como admin) — instrucciones al final de `la_clave_db_completa.sql`, secciones (d) y (d2).

---

## Qué cambiar de marca

Archivos con "La Clave" / "Distribuidora La Clave" (buscar con Grep, sin contar `bk/` y `js/bk/`):
`compras.html, dashboard.html, garantias.html, index.html, manifest.json, nota.html, pos.html, prestamos.html, productos.html, reportes.html, sw.js, js/cabecera.js, js/dashboard.js, js/data.js, js/nota.js, db/la_clave_db_completa.sql` (los `<title>`, la cabecera "Distribuidora La Clave", el ticket, el resumen compartido del reporte mensual, el texto de WhatsApp).

- `manifest.json`: `name`, `short_name`, iconos, `theme_color`.
- `index.html`: catálogo público (portada, número de WhatsApp de pedidos, textos).
- `sw.js`: `CACHE_NAME = 'distribuidora-clave-vX.Y.Z'` → **cambiar el prefijo** (por ejemplo `tienda-nueva-v1.0.0`) para que las dos apps no compartan caché en un mismo teléfono.
- `js/index.js`: `CURRENT_APP_VERSION` → reiniciar a `"1.0.0"` (junto con el de `sw.js`).
- `localStorage`: las claves (`theme`, `pref_vibracion`, `reporte_mensual_filtros`, `historialVentas`, …) son por dominio; si las dos tiendas se publican en el **mismo dominio**, conviene prefijarlas.

---

## Convenciones (aprendidas con el dueño)

- **Cada cambio que llega a los teléfonos sube la versión**: `CACHE_NAME` en `sw.js` y `CURRENT_APP_VERSION` en `js/index.js` (los dos iguales).
- **No hacer commit** salvo que el usuario lo pida.
- Montos que escribe el usuario: campos de **texto** con `inputmode="decimal"`, aceptan coma o punto, hasta 2 decimales (`leerMonto` / `limpiarMonto`); los campos `type="number"` rechazan la coma del teclado en español.
- Botones: siempre con fondo (sistema `.boton`), un ícono por acción con `icono('nombre')` en JS o `<i class="bi bi-...">` en HTML.
- Celular primero: probar en 320, 360 y 390 px, con letra grande; nada debe desbordar.
- Operaciones con mala señal: códigos generados por la app (`V-…`, `P-…`, `C-…`, `OP-…`) para que reintentar no duplique.
- Preferir cambios mínimos y explicar en español al terminar.
- Los archivos mezclan finales de línea CRLF/LF: al parchear con Python, leer bytes, normalizar a `\n`, y volver a escribir respetando el original. Los heredoc de bash con comillas complejas fallan: escribir los scripts a un archivo con Write.

---

## Pruebas (cómo se hizo en el proyecto original)

- **Postgres local 17**: `"/c/Program Files/PostgreSQL/17/bin"`, cluster en el scratchpad de la sesión (`initdb`), puerto 55439. Se carga un `stub_supabase.sql` (roles `anon`/`authenticated`, esquema `auth`, `auth.uid()` leyendo `current_setting('test.uid')`) y después los SQL en el orden de arriba. Pruebas con funciones `pg_temp.t(nombre, condición)` y `pg_temp.err(nombre, consulta, texto_esperado)`.
- **UI**: Chrome sin pantalla (`C:/Program Files/Google/Chrome/Application/chrome.exe --headless=new`) + servidor `http.server` de Python que sirve cada vista con un `window.Datos` simulado; las pruebas corren en iframes y devuelven `PASS/FAIL`. Servir `.html` como `text/html` y `.svg` como `image/svg+xml`.
- Esos archivos de prueba quedaron en el scratchpad de la sesión original (temporal); si hacen falta, rehacerlos con este mismo esquema.
