// =============================================================================
// Capa de datos: reemplaza al Google Apps Script por Supabase.
// Devuelve objetos con la misma forma que antes, para tocar lo mínimo la UI.
//
// Convención de errores (la UI ya distingue ambos casos):
//  - Error de RED / timeout  -> se LANZA una excepción (name 'AbortError' si timeout).
//  - Rechazo del servidor (datos inválidos, sin permiso...) -> se devuelve
//    { success:false, message } o se lanza ErrorDatos (según la función).
// =============================================================================
(function () {
    'use strict';

    class ErrorDatos extends Error {}

    const configurado =
        window.SUPABASE_URL && !/TU-PROYECTO/.test(window.SUPABASE_URL) &&
        window.SUPABASE_ANON_KEY && !/TU-ANON/.test(window.SUPABASE_ANON_KEY);

    let cliente = null;
    function db() {
        if (cliente) return cliente;
        if (!configurado) throw new ErrorDatos('Falta configurar js/supabase-config.js (URL y anon key de Supabase).');
        if (!window.supabase || !window.supabase.createClient) throw new Error('No se cargó la librería de Supabase (¿sin conexión?).');
        cliente = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
            auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage }
        });
        return cliente;
    }

    // Un error "sin código/estado" proviene del fetch (red caída); uno con código
    // viene de PostgREST/Postgres (el servidor SÍ respondió).
    function esErrorDeRed(error) {
        if (!error) return false;
        if (error.name === 'AbortError') return true;
        const sinCodigo = !error.code && !error.status;
        return sinCodigo || /failed to fetch|networkerror|load failed|network request/i.test(String(error.message));
    }

    function lanzarSiError(error) {
        if (!error) return;
        if (esErrorDeRed(error)) {
            const e = new Error(error.message || 'Sin conexión con el servidor.');
            e.name = error.name === 'AbortError' ? 'AbortError' : 'ErrorRed';
            throw e;
        }
        throw new ErrorDatos(limpiarMensaje(error));
    }

    function limpiarMensaje(error) {
        const m = String((error && error.message) || 'Error desconocido');
        if (/permission denied|row-level security|No autorizado/i.test(m)) {
            return 'No tienes permiso para esta operación.';
        }
        return m;
    }

    // Aplica un tiempo máximo a una consulta (la consulta se aborta de verdad).
    async function conTimeout(builder, ms) {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), ms || 15000);
        try {
            const r = await builder.abortSignal(controller.signal);
            if (controller.signal.aborted) {
                throw new DOMException('Tiempo agotado', 'AbortError');
            }
            return r;
        } catch (e) {
            if (controller.signal.aborted) throw new DOMException('Tiempo agotado', 'AbortError');
            throw e;
        } finally {
            clearTimeout(t);
        }
    }

    async function ejecutar(builder, ms) {
        const { data, error } = await conTimeout(builder, ms);
        lanzarSiError(error);
        return data;
    }

    const num = v => (v === null || v === undefined ? 0 : Number(v));

    // ------------------------------------------------------------------ sesión
    async function sesionActual() {
        const { data } = await db().auth.getSession();
        return data && data.session ? data.session : null;
    }

    // ------------------------------------------------------- PIN por dispositivo
    // El PIN solo abre la app en este dispositivo; la cuenta sigue siendo la de
    // Supabase. Se guarda como hash con sal y nunca sale del navegador.
    const CLAVE_PIN = 'pin_local';                    // localStorage: { userId, sal, hash, iteraciones, intentos }
    const CLAVE_DESBLOQUEO = 'pos_desbloqueado';      // sessionStorage: se pierde al cerrar la app
    const CLAVE_PUEDE_CREAR = 'pin_puede_crear';      // sessionStorage: se acaba de validar la contraseña
    const ITERACIONES_PIN = 150000;
    const MAX_INTENTOS_PIN = 5;

    const aBase64 = bytes => btoa(String.fromCharCode(...bytes));
    const desdeBase64 = texto => Uint8Array.from(atob(texto), c => c.charCodeAt(0));

    function leerPin() {
        try { return JSON.parse(localStorage.getItem(CLAVE_PIN)); } catch (e) { return null; }
    }

    function guardarPin(registro) {
        localStorage.setItem(CLAVE_PIN, JSON.stringify(registro));
    }

    async function derivarPin(pin, salBase64, iteraciones) {
        if (!window.crypto || !window.crypto.subtle) {
            throw new ErrorDatos('El PIN necesita que la app se abra por HTTPS.');
        }
        const clave = await crypto.subtle.importKey(
            'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']
        );
        const bits = await crypto.subtle.deriveBits(
            { name: 'PBKDF2', hash: 'SHA-256', salt: desdeBase64(salBase64), iterations: iteraciones },
            clave,
            256
        );
        return aBase64(new Uint8Array(bits));
    }

    // 'login' | 'crear-pin' | 'pin' | 'desbloqueado'
    async function estadoAcceso() {
        const sesion = await sesionActual();
        if (!sesion) return 'login';

        const registro = leerPin();
        if (registro && registro.userId === sesion.user.id) {
            return sessionStorage.getItem(CLAVE_DESBLOQUEO) === sesion.user.id ? 'desbloqueado' : 'pin';
        }
        // Un PIN nuevo solo se puede crear justo después de validar la contraseña.
        return sessionStorage.getItem(CLAVE_PUEDE_CREAR) === sesion.user.id ? 'crear-pin' : 'login';
    }

    async function crearPin(pin) {
        const sesion = await sesionActual();
        if (!sesion || sessionStorage.getItem(CLAVE_PUEDE_CREAR) !== sesion.user.id) {
            throw new ErrorDatos('Vuelve a ingresar con tu correo y contraseña.');
        }
        if (!/^\d{6}$/.test(pin)) throw new ErrorDatos('El PIN debe tener 6 dígitos.');

        const sal = aBase64(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await derivarPin(pin, sal, ITERACIONES_PIN);
        guardarPin({ userId: sesion.user.id, sal, hash, iteraciones: ITERACIONES_PIN, intentos: 0 });
        sessionStorage.removeItem(CLAVE_PUEDE_CREAR);
        sessionStorage.setItem(CLAVE_DESBLOQUEO, sesion.user.id);
    }

    // Devuelve { ok:true } | { ok:false, restantes } | { ok:false, bloqueado:true }
    async function verificarPin(pin) {
        const sesion = await sesionActual();
        const registro = leerPin();
        if (!sesion || !registro || registro.userId !== sesion.user.id) {
            return { ok: false, bloqueado: true };
        }

        // Se cuenta antes de comprobar: cerrar la pestaña no devuelve el intento.
        registro.intentos = (registro.intentos || 0) + 1;
        guardarPin(registro);

        const hash = await derivarPin(pin, registro.sal, registro.iteraciones);
        if (hash === registro.hash) {
            registro.intentos = 0;
            guardarPin(registro);
            sessionStorage.setItem(CLAVE_DESBLOQUEO, sesion.user.id);
            return { ok: true };
        }

        if (registro.intentos >= MAX_INTENTOS_PIN) {
            await cerrarSesion();
            return { ok: false, bloqueado: true };
        }
        return { ok: false, restantes: MAX_INTENTOS_PIN - registro.intentos };
    }

    // ---------------------------------------------- huella / Face ID (WebAuthn)
    // Igual que el PIN, es un desbloqueo local de este celular: la llave queda en
    // el teléfono y solo confirma que quien lo usa es su dueño. La sesión de
    // Supabase sigue siendo la que da acceso a los datos.
    // navigator.credentials se llama sin esperas previas: Safari exige que la
    // llamada venga directamente de un toque del usuario.

    const bytesAleatorios = n => crypto.getRandomValues(new Uint8Array(n));

    function esMovil() {
        return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    }

    async function biometriaDisponible() {
        if (!window.PublicKeyCredential || !navigator.credentials || !esMovil()) return false;
        try {
            return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
        } catch (e) {
            return false;
        }
    }

    // Se ofrece una sola vez por PIN: si se responde "Ahora no" no se vuelve a preguntar.
    async function debeOfrecerBiometria() {
        const registro = leerPin();
        if (!registro || registro.biometria !== undefined) return false;
        return biometriaDisponible();
    }

    function biometriaActiva() {
        const registro = leerPin();
        return Boolean(registro && registro.biometria && registro.biometria.id);
    }

    async function activarBiometria() {
        const registro = leerPin();
        if (!registro || sessionStorage.getItem(CLAVE_DESBLOQUEO) !== registro.userId) {
            throw new ErrorDatos('Primero ingresa con tu PIN.');
        }

        const credencial = await navigator.credentials.create({
            publicKey: {
                challenge: bytesAleatorios(32),
                rp: { name: 'Distribuidora Garcia' },
                user: { id: bytesAleatorios(16), name: 'POS Garcia', displayName: 'POS Garcia' },
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
                authenticatorSelection: {
                    authenticatorAttachment: 'platform',
                    userVerification: 'required',
                    residentKey: 'discouraged'
                },
                attestation: 'none',
                timeout: 60000
            }
        });

        const actual = leerPin();
        if (!actual || actual.userId !== registro.userId) {
            throw new ErrorDatos('Vuelve a ingresar con tu PIN.');
        }
        actual.biometria = { id: aBase64(new Uint8Array(credencial.rawId)) };
        guardarPin(actual);
    }

    function rechazarBiometria() {
        const registro = leerPin();
        if (!registro) return;
        registro.biometria = false;
        guardarPin(registro);
    }

    // Devuelve { ok:true } | { ok:false, cancelado } | { ok:false, bloqueado:true }
    async function desbloquearConBiometria() {
        const registro = leerPin();
        if (!registro || !registro.biometria || !registro.biometria.id) return { ok: false };

        try {
            await navigator.credentials.get({
                publicKey: {
                    challenge: bytesAleatorios(32),
                    allowCredentials: [{ type: 'public-key', id: desdeBase64(registro.biometria.id) }],
                    userVerification: 'required',
                    timeout: 60000
                }
            });
        } catch (e) {
            // NotAllowedError: la persona canceló o el navegador pidió un toque antes
            return { ok: false, cancelado: Boolean(e && e.name === 'NotAllowedError') };
        }

        const sesion = await sesionActual();
        if (!sesion || sesion.user.id !== registro.userId) return { ok: false, bloqueado: true };

        registro.intentos = 0;
        guardarPin(registro);
        sessionStorage.setItem(CLAVE_DESBLOQUEO, registro.userId);
        return { ok: true };
    }

    // Vuelve a pedir el PIN sin cerrar la sesión de Supabase.
    function bloquear() {
        sessionStorage.removeItem(CLAVE_DESBLOQUEO);
    }

    // Redirige al inicio si no hay sesión o la app sigue bloqueada.
    // Úsalo al comienzo de cada página protegida.
    async function requerirSesion() {
        const irAlInicio = () => {
            window.location.replace('./index.html');
            return new Promise(() => {});   // detiene la página mientras redirige
        };

        // Comprobación inmediata, para que la página no llegue a mostrarse
        if (!sessionStorage.getItem(CLAVE_DESBLOQUEO)) return irAlInicio();

        let s = null;
        try { s = await sesionActual(); } catch (e) { s = null; }
        if (!s || sessionStorage.getItem(CLAVE_DESBLOQUEO) !== s.user.id) return irAlInicio();
        return s;
    }

    async function iniciarSesion(email, password) {
        const { data, error } = await db().auth.signInWithPassword({ email: String(email).trim(), password });
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            throw new ErrorDatos(/invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.' : error.message);
        }
        // Debe ser un usuario activo del negocio (perfil activo)
        const { data: perfil, error: e2 } = await db().from('perfiles').select('activo, nombre').eq('id', data.user.id).maybeSingle();
        if (e2) lanzarSiError(e2);
        if (!perfil || !perfil.activo) {
            await db().auth.signOut();
            throw new ErrorDatos('Tu usuario aún no fue activado por el administrador.');
        }

        // Con la contraseña correcta no hace falta además el PIN que ya existía.
        const registro = leerPin();
        const pinConfigurado = Boolean(registro && registro.userId === data.user.id);
        if (pinConfigurado) {
            registro.intentos = 0;
            guardarPin(registro);
            sessionStorage.setItem(CLAVE_DESBLOQUEO, data.user.id);
        } else {
            sessionStorage.setItem(CLAVE_PUEDE_CREAR, data.user.id);
        }

        return { usuario: data.user, nombre: perfil.nombre, pinConfigurado };
    }

    // Datos del usuario para el menú. Se guardan en la pestaña para no
    // consultarlos en cada vista.
    const CLAVE_PERFIL = 'perfil_menu';
    async function miPerfil() {
        const sesion = await sesionActual();
        if (!sesion) return null;
        try {
            const guardado = JSON.parse(sessionStorage.getItem(CLAVE_PERFIL));
            if (guardado && guardado.id === sesion.user.id) return guardado;
        } catch (e) { /* se vuelve a pedir */ }

        const [perfil, rol] = await Promise.all([
            ejecutar(db().from('perfiles').select('nombre').eq('id', sesion.user.id).maybeSingle(), 10000),
            ejecutar(db().rpc('mi_rol'), 10000)
        ]);
        const datos = {
            id: sesion.user.id,
            nombre: (perfil && perfil.nombre) || '',
            rol: rol || '',
            correo: sesion.user.email || ''
        };
        try { sessionStorage.setItem(CLAVE_PERFIL, JSON.stringify(datos)); } catch (e) { /* sin recuerdo */ }
        return datos;
    }

    // Cierra la sesión solo en este dispositivo y borra su PIN.
    async function cerrarSesion() {
        localStorage.removeItem(CLAVE_PIN);
        sessionStorage.removeItem(CLAVE_DESBLOQUEO);
        sessionStorage.removeItem(CLAVE_PUEDE_CREAR);
        sessionStorage.removeItem(CLAVE_PERFIL);

        try {
            await Promise.race([
                db().auth.signOut({ scope: 'local' }),
                new Promise(resolver => setTimeout(resolver, 4000))
            ]);
        } catch (e) { /* sin conexión: la sesión local se borra abajo */ }

        // signOut no borra la sesión guardada si falla la red, y sin esto se podría
        // crear un PIN nuevo tras agotar los intentos en modo avión.
        Object.keys(localStorage)
            .filter(clave => /^sb-.+-auth-token/.test(clave))
            .forEach(clave => localStorage.removeItem(clave));
    }

    // ----------------------------------------------------------------- catálogo
    // Catálogo PÚBLICO (sin sesión, sin costos).
    async function catalogoPublico() {
        const data = await ejecutar(db().rpc('catalogo_publico'));
        return (data || []).map(r => ({
            'Nombre': r.nombre,
            'Categoria': r.categoria || '',
            'Precio venta': num(r.precio_venta),
            'Descuento maximo': num(r.descuento_maximo),
            'Precio Venta Unidad': num(r.precio_venta_unidad),
            'Descuento maximo unidad': num(r.descuento_maximo_unidad),
            'Nro unidades': num(r.nro_unidades) || 1,
            'nro unidades': num(r.nro_unidades) || 1,
            'Nombre imagen': r.nombre_imagen || r.nombre,
            'Palabras Clave': r.palabras_clave || '',
            'Disponible': Number(r.disponible) ? 1 : 0
        }));
    }

    // Catálogo del POS: una fila por producto (pivot de sus presentaciones).
    async function productosPos() {
        const data = await ejecutar(db().from('v_productos_pos').select('*').order('categoria').order('producto').limit(5000));
        const porProducto = new Map();
        (data || []).forEach(r => {
            let p = porProducto.get(r.producto_id);
            if (!p) { p = { filas: [] }; porProducto.set(r.producto_id, p); }
            p.filas.push(r);
        });

        const salida = [];
        porProducto.forEach(({ filas }) => {
            const paquete = filas.slice().sort((a, b) => num(b.unidades_base) - num(a.unidades_base))[0];
            const unidad = paquete.unidades_base > 1
                ? filas.find(f => Number(f.unidades_base) === 1) : null;
            // Un retornable sin precio no se vende (solo sirve para garantías)
            if (paquete.retornable && num(paquete.precio_venta) <= 0) return;
            salida.push({
                'Nombre': paquete.producto,
                'propiedad': paquete.propietario || '',
                'Categoria': paquete.categoria || '',
                'Precio venta': num(paquete.precio_venta),
                'Descuento maximo': num(paquete.precio_minimo),
                'Precio Venta Unidad': unidad ? num(unidad.precio_venta) : 0,
                'Descuento maximo unidad': unidad ? num(unidad.precio_minimo) : 0,
                'nro unidades': num(paquete.unidades_base) || 1,
                'Nombre imagen': paquete.nombre_imagen || paquete.producto,
                'Palabras Clave': Array.isArray(paquete.palabras_clave) ? paquete.palabras_clave.join(', ') : '',
                'Disponible': paquete.disponible ? 1 : 0,
                '_idProducto': paquete.producto_id,
                '_idPaquete': paquete.presentacion_id,
                '_idUnidad': unidad ? unidad.presentacion_id : null
            });
        });
        return salida;
    }

    // ---------------------------------------------------------- productos (admin)
    // Lista completa para el módulo Productos, incluidos los inactivos.
    // Paquete = presentación activa con más unidades; Unidad = la de 1 unidad
    // (solo si el paquete trae más de una). Igual que el POS y el catálogo.
    async function productosAdmin() {
        const data = await ejecutar(
            db().from('productos')
                .select('*, categorias(nombre), propietarios(nombre), ' +
                        'presentaciones(id, unidades_base, precio_venta, descuento_maximo, activo)')
                .order('nombre')
                .limit(2000),
            20000);

        return (data || []).map(p => {
            const todas = p.presentaciones || [];
            const activas = todas.filter(x => x.activo);
            const paquete = activas.slice().sort((a, b) => num(b.unidades_base) - num(a.unidades_base))[0] || null;
            const unidad = paquete && num(paquete.unidades_base) > 1
                ? activas.find(x => num(x.unidades_base) === 1) || null
                : null;
            return {
                id: p.id,
                nombre: p.nombre,
                categoria: (p.categorias && p.categorias.nombre) || '',
                propietario: (p.propietarios && p.propietarios.nombre) || '',
                disponible: Boolean(p.disponible),
                activo: Boolean(p.activo),
                retornable: Boolean(p.retornable),
                nombreImagen: p.nombre_imagen || '',
                palabrasClave: Array.isArray(p.palabras_clave) ? p.palabras_clave.join(', ') : '',
                // Sin presentación activa: envase retornable que no se vende
                seVende: Boolean(paquete),
                // Un envase que no se vende guarda sus unidades en una presentación inactiva
                nroUnidades: paquete ? num(paquete.unidades_base) : Math.max(1, ...todas.map(x => num(x.unidades_base))),
                precioPaquete: paquete ? num(paquete.precio_venta) : null,
                minimoPaquete: paquete ? num(paquete.descuento_maximo) : null,
                precioUnidad: unidad ? num(unidad.precio_venta) : null,
                minimoUnidad: unidad ? num(unidad.descuento_maximo) : null,
                // Precio de agarre del paquete (la base lo guarda por unidad)
                costoPaquete: Math.round(num(p.costo_referencia_unidad) * (paquete ? num(paquete.unidades_base) : 1) * 100) / 100
            };
        });
    }

    // Más vendidos (ids de producto) y, solo para administrador/encargado, el agarre
    // de cada presentación. Ver db/pos_rapido.sql. null si aún no se ejecutó.
    async function posExtras() {
        try {
            return await ejecutar(db().rpc('pos_extras', { p_dias: 30, p_limite: 8 }), 15000);
        } catch (error) {
            console.warn('Más vendidos no disponible (¿falta db/pos_rapido.sql?):', error.message);
            return null;
        }
    }

    async function esAdmin() {
        return (await ejecutar(db().rpc('es_admin'), 10000)) === true;
    }

    async function guardarProducto(datos) {
        return ejecutar(db().rpc('guardar_producto', { p_datos: datos }), 20000);
    }

    async function cambiarEstadoProducto(id, { disponible = null, activo = null } = {}) {
        await ejecutar(db().rpc('cambiar_estado_producto', {
            p_id: id, p_disponible: disponible, p_activo: activo
        }), 15000);
    }

    // ------------------------------------------------------------------ ventas
    // detalle: [{ presentacionId, cantidad, precio, proporcional }]
    // nombreCliente: opcional; vacío = 'S/N' (ver db/cliente_venta.sql)
    async function registrarVenta(codigoVenta, detalle, nombreCliente) {
        const items = detalle.map(i => ({
            presentacion_id: i.presentacionId,
            cantidad: i.cantidad,
            precio_unitario: i.precio,
            proporcional: Boolean(i.proporcional)
        }));
        const falta = items.find(i => !i.presentacion_id);
        if (falta) return { success: false, message: 'Un producto del carrito no tiene presentación válida. Recarga la página.' };

        let { data, error } = await conTimeout(db().rpc('registrar_venta', {
            p_items: items, p_codigo: codigoVenta, p_nombre_cliente: (nombreCliente || '').trim() || null
        }), 20000);

        // Si todavía no se ejecutó db/cliente_venta.sql, la venta se registra igual (sin nombre)
        if (error && !esErrorDeRed(error) && /registrar_venta/.test(String(error.message)) &&
            /schema cache|does not exist|could not find/i.test(String(error.message))) {
            console.warn('Falta ejecutar db/cliente_venta.sql: la venta se guarda sin el nombre del cliente.');
            ({ data, error } = await conTimeout(db().rpc('crear_venta', {
                p_items: items, p_codigo: codigoVenta
            }), 20000));
        }

        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            return { success: false, message: limpiarMensaje(error) };
        }
        return { success: true, codigoVenta: data.codigo, total: data.total, existente: Boolean(data.existente) };
    }

    // ----------------------------------------------------------------- compras
    // Ver db/compras.sql. Paso 1: solo el monto. Paso 2: los productos que llegaron.
    async function esGestor() {
        return (await ejecutar(db().rpc('es_gestor'), 10000)) === true;
    }

    // d: { codigo, total, proveedor, fecha ('AAAA-MM-DD'), observaciones }
    async function registrarCompra(d) {
        const { data, error } = await conTimeout(db().rpc('registrar_compra_monto', {
            p_total: d.total,
            p_proveedor: d.proveedor || null,
            p_fecha: d.fecha || null,
            p_observaciones: d.observaciones || null,
            p_codigo: d.codigo
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            return { success: false, message: limpiarMensaje(error) };
        }
        return { success: true, codigo: data.codigo, existente: Boolean(data.existente) };
    }

    async function compraExiste(codigo) {
        const data = await ejecutar(db().from('compras').select('codigo').eq('codigo', codigo).limit(1), 10000);
        return Array.isArray(data) && data.length > 0;
    }

    // estado: 'pendiente' (por ingresar) | 'recibida' (ingresadas)
    async function compras(estado) {
        const data = await ejecutar(
            db().from('v_compras_app').select('*').eq('estado', estado)
                .order('fecha', { ascending: false }).limit(estado === 'pendiente' ? 1000 : 300), 20000);
        return (data || []).map(r => ({
            codigo: r.codigo,
            fecha: r.fecha_texto,
            dia: r.dia,
            proveedor: r.proveedor || '',
            total: num(r.total),
            subtotal: num(r.subtotal),
            estado: r.estado,
            observaciones: r.observaciones || '',
            fechaIngreso: r.fecha_ingreso_texto || '',
            registradoPor: r.registrado_por || '',
            items: (r.items || []).map(i => ({
                producto: i.producto,
                presentacion: i.presentacion,
                cantidad: num(i.cantidad),
                unidadesBase: num(i.unidades_base) || 1,
                costoTotal: num(i.costo_total),
                imagen: i.imagen || i.producto
            }))
        }));
    }

    // Monto comprado en el mes actual (compras no anuladas), para el resumen
    async function comprasDelMes(desdeClave) {
        const data = await ejecutar(
            db().from('v_compras_app').select('total').neq('estado', 'anulada').gte('dia', desdeClave).limit(5000), 20000);
        return (data || []).reduce((suma, r) => suma + num(r.total), 0);
    }

    async function proveedores() {
        const data = await ejecutar(db().from('proveedores').select('nombre').eq('activo', true).order('nombre').limit(500), 15000);
        return (data || []).map(p => p.nombre);
    }

    // Productos para el ingreso: una fila por producto con su paquete y su unidad
    async function productosCompra() {
        const data = await ejecutar(db().from('v_productos_pos').select('*').order('producto').limit(5000), 20000);
        const porProducto = new Map();
        (data || []).forEach(r => {
            if (!porProducto.has(r.producto_id)) porProducto.set(r.producto_id, []);
            porProducto.get(r.producto_id).push(r);
        });
        return [...porProducto.values()].map(filas => {
            const paquete = filas.slice().sort((a, b) => num(b.unidades_base) - num(a.unidades_base))[0];
            const unidad = num(paquete.unidades_base) > 1 ? filas.find(f => num(f.unidades_base) === 1) : null;
            return {
                id: paquete.producto_id,
                nombre: paquete.producto,
                imagen: paquete.nombre_imagen || paquete.producto,
                propiedad: paquete.propietario || '',
                porPaquete: num(paquete.unidades_base) || 1,
                idPaquete: paquete.presentacion_id,
                nombrePaquete: paquete.presentacion || 'Paquete',
                idUnidad: unidad ? unidad.presentacion_id : null
            };
        });
    }

    // items: [{ presentacion_id, cantidad, costo_total }]
    async function ingresarCompra(codigo, items) {
        return ejecutar(db().rpc('ingresar_compra', { p_codigo: codigo, p_items: items }), 25000);
    }

    async function anularCompra(codigo, motivo) {
        return ejecutar(db().rpc('anular_compra_codigo', { p_codigo: codigo, p_motivo: motivo }), 20000);
    }

    // ---------------------------------------------------------------- préstamos
    // Mismo detalle que registrarVenta. persona: { nombre, celular, observaciones }
    async function registrarPrestamo(codigo, detalle, persona) {
        const items = detalle.map(i => ({
            presentacion_id: i.presentacionId,
            cantidad: i.cantidad,
            precio_unitario: i.precio,
            proporcional: Boolean(i.proporcional)
        }));
        if (items.some(i => !i.presentacion_id)) {
            return { success: false, message: 'Un producto del carrito no tiene presentación válida. Recarga la página.' };
        }
        const { data, error } = await conTimeout(db().rpc('registrar_prestamo', {
            p_items: items,
            p_nombre: persona.nombre,
            p_celular: persona.celular || null,
            p_observaciones: persona.observaciones || null,
            p_codigo: codigo
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            return { success: false, message: limpiarMensaje(error) };
        }
        return { success: true, codigo: data.codigo, total: num(data.total), existente: Boolean(data.existente) };
    }

    async function prestamoExiste(codigo) {
        const data = await ejecutar(db().from('prestamos').select('codigo').eq('codigo', codigo).limit(1), 10000);
        return Array.isArray(data) && data.length > 0;
    }

    // estado: 'pendiente' | 'cerrado' (pagado, devuelto o mixto). Ver db/prestamos.sql
    async function prestamos(estado) {
        let consulta = db().from('v_prestamos_app').select('*');
        consulta = estado === 'pendiente'
            ? consulta.eq('estado', 'pendiente').order('fecha', { ascending: false }).limit(1000)
            : consulta.in('estado', ['pagado', 'devuelto', 'mixto']).order('fecha_cierre', { ascending: false }).limit(200);
        const data = await ejecutar(consulta, 20000);
        return (data || []).map(r => ({
            codigo: r.codigo,
            fecha: r.fecha_texto,
            fechaIso: r.fecha,
            nombre: r.nombre,
            celular: r.celular || '',
            total: num(r.total),
            estado: r.estado,
            fechaCierre: r.fecha_cierre_texto || '',
            ventaCodigo: r.venta_codigo || '',
            ventas: r.ventas || [],
            // Si aún no se actualizó la base (versión sin partes), todo lo abierto está pendiente
            montoPendiente: r.monto_pendiente == null ? (r.estado === 'pendiente' ? num(r.total) : 0) : num(r.monto_pendiente),
            montoPagado: num(r.monto_pagado),
            observaciones: r.observaciones || '',
            items: (r.items || []).map(i => ({
                detalleId: i.detalle_id || null,
                pagado: num(i.pagado),
                devuelto: num(i.devuelto),
                pendiente: i.pendiente == null ? (r.estado === 'pendiente' ? num(i.cantidad) : 0) : num(i.pendiente),
                producto: i.producto,
                presentacion: i.presentacion,
                cantidad: num(i.cantidad),
                unidadesBase: num(i.unidades_base) || 1,
                precio: num(i.precio),
                total: num(i.total),
                imagen: i.imagen || i.producto
            }))
        }));
    }

    // lineas: [{ detalle_id, pagar, devolver }]; clave: código de la operación (reintentos sin duplicar)
    async function resolverPrestamo(codigo, lineas, clave) {
        return ejecutar(db().rpc('resolver_prestamo', { p_codigo: codigo, p_lineas: lineas, p_clave: clave }), 25000);
    }

    async function cobrarPrestamo(codigo) {
        return ejecutar(db().rpc('cobrar_prestamo', { p_codigo: codigo }), 25000);
    }

    async function devolverPrestamo(codigo) {
        return ejecutar(db().rpc('devolver_prestamo', { p_codigo: codigo }), 20000);
    }

    async function anularPrestamo(codigo, motivo) {
        return ejecutar(db().rpc('anular_prestamo', { p_codigo: codigo, p_motivo: motivo }), 20000);
    }

    async function ventaExiste(codigo) {
        const data = await ejecutar(db().from('ventas').select('codigo').eq('codigo', codigo).limit(1), 10000);
        return Array.isArray(data) && data.length > 0;
    }

    // Historial plano (formato anterior). Máx. 1000 filas más recientes.
    async function historial() {
        const data = await ejecutar(
            db().from('v_historial_app').select('*').order('fecha', { ascending: false }).limit(1000), 20000);
        return (data || []).slice().reverse().map(r => ({
            codigoVenta: r.codigo,
            fecha: r.fecha_texto,
            propiedad: r.propietario,
            detalleTexto: r.detalle_texto,
            cantidad: num(r.cantidad),
            precioUnitario: num(r.precio_unitario),
            total: num(r.total),
            cliente: r.nombre_cliente || ''
        }));
    }

    // Sin fecha: último día con ventas. Con fecha: 'AAAA-MM-DD'.
    // Resumen del dashboard: últimos 30 días y últimos 6 meses (ver db/dashboard.sql)
    async function dashboardResumen() {
        return ejecutar(db().rpc('dashboard_resumen', { p_dias: 30, p_meses: 6 }), 20000);
    }

    // Reporte mensual (db/reporte_mensual.sql). Fechas 'AAAA-MM-DD'; propiedad '' = todas.
    async function reporteMensual({ desde, hasta, propiedad = '', compararDesde = null, meses = 6 }) {
        return ejecutar(db().rpc('reporte_mensual', {
            p_desde: desde, p_hasta: hasta, p_propiedad: propiedad || null,
            p_meses: meses, p_comparar_desde: compararDesde
        }), 25000);
    }

    // Meta mensual (solo administrador): general y por propiedad { "Tienda": 20000 }
    async function guardarMetaMensual(general, propiedades) {
        return ejecutar(db().rpc('guardar_meta_mensual', { p_general: general, p_propiedades: propiedades || {} }), 15000);
    }

    async function reporteDia(claveFecha) {
        const data = await ejecutar(db().rpc('reporte_dia', claveFecha ? { p_fecha: claveFecha } : {}), 20000);
        return data;
    }

    // Correcciones de ventas (solo administrador; ver db/correcciones_ventas.sql)
    // Pasa la venta a otro día (ver db/mover_venta.sql); claveFecha = 'YYYY-MM-DD'
    async function moverVenta(ventaId, claveFecha, motivo) {
        return ejecutar(db().rpc('mover_venta', { p_venta_id: ventaId, p_fecha: claveFecha, p_motivo: motivo }), 20000);
    }

    async function anularVenta(ventaId, motivo) {
        await ejecutar(db().rpc('anular_venta', { p_venta_id: ventaId, p_motivo: motivo }), 20000);
    }

    async function anularLineaVenta(detalleId, motivo) {
        return ejecutar(db().rpc('anular_linea_venta', { p_detalle_id: detalleId, p_motivo: motivo }), 20000);
    }

    async function editarLineaVenta(detalleId, cantidad, precio, motivo) {
        return ejecutar(db().rpc('editar_linea_venta', {
            p_detalle_id: detalleId, p_cantidad: cantidad, p_precio: precio, p_motivo: motivo
        }), 20000);
    }

    // Rango con un día de margen a cada lado de 'AAAA-MM-DD', para no perder filas
    // por la zona horaria. Quien llama filtra el día exacto con fecha_texto.
    function rangoAlrededor(claveFecha) {
        const [anio, mes, dia] = claveFecha.split('-').map(Number);
        return {
            desde: new Date(anio, mes - 1, dia - 1).toISOString(),
            hasta: new Date(anio, mes - 1, dia + 2).toISOString()
        };
    }

    // --------------------------------------------------------------- garantías
    const mapGarantia = r => ({
        'Código garantía': r.codigo,
        'Fecha': r.fecha_texto,
        'Producto': r.producto,
        'Garante': r.garante,
        'Celular': r.celular,
        'Cantidad': num(r.cantidad),
        'Monto garantía': num(r.monto),
        'Estado': r.estado,
        // Columnas nuevas de db/garantias.sql (si aún no se ejecutó, quedan los valores por defecto)
        'ProductoId': r.producto_id || null,
        'Imagen': r.nombre_imagen || r.producto,
        'UnidadesPaquete': num(r.unidades_paquete) || 1,
        // Unidades por paquete guardadas al registrar; null = garantía antigua, contada en cajas
        'UnidadesCajaRegistro': r.unidades_por_caja_registro == null ? null : num(r.unidades_por_caja_registro),
        // Devoluciones parciales (db/garantias.sql): envases y dinero ya devueltos
        'Devuelto': num(r.cantidad_devuelta),
        'MontoDevuelto': num(r.monto_devuelto),
        'EstadoDetalle': r.estado_detalle || '',
        // Id de la línea (db/garantias_varios_productos.sql): una garantía puede tener varios productos
        'DetalleId': r.detalle_id || null
    });

    // Solo las garantías por devolver (la vista Garantías no muestra las devueltas)
    async function garantiasPendientes() {
        const data = await ejecutar(
            db().from('v_garantias_app').select('*').eq('estado', 'Pendiente')
                .order('fecha', { ascending: false }).limit(1000), 20000);
        return (data || []).map(mapGarantia);
    }

    async function garantias() {
        const data = await ejecutar(
            db().from('v_garantias_app').select('*').order('fecha', { ascending: false }).limit(1000), 20000);
        return (data || []).map(mapGarantia);
    }

    async function garantiasPorFecha(claveFecha) {
        const { desde, hasta } = rangoAlrededor(claveFecha);
        const data = await ejecutar(
            db().from('v_garantias_app').select('*')
                .gte('fecha', desde).lt('fecha', hasta)
                .order('fecha', { ascending: false }).limit(1000), 20000);
        return (data || []).map(mapGarantia);
    }

    // Productos retornables activos, para el autocompletado de Garantías
    async function productosRetornables() {
        const data = await ejecutar(
            db().from('productos').select('id, nombre, nombre_imagen, presentaciones(unidades_base, activo)')
                .eq('retornable', true).eq('activo', true)
                .order('nombre').limit(1000),
            15000);
        // unidadesPaquete: las Unidades por paquete del producto (botellas por caja).
        // La presentación activa más grande; si es un envase que no se vende, la inactiva.
        return (data || []).map(p => {
            const todas = p.presentaciones || [];
            const activas = todas.filter(x => x.activo);
            const base = activas.length ? activas : todas;
            return {
                id: p.id,
                nombre: p.nombre,
                imagen: p.nombre_imagen || p.nombre,
                unidadesPaquete: Math.max(1, ...base.map(x => num(x.unidades_base)))
            };
        });
    }

    async function registrarGarantia(d) {
        // Se manda el monto TOTAL de la línea (como lo digita el usuario)
        const { data, error } = await conTimeout(db().rpc('registrar_garantia', {
            // Con producto_id la base usa ese producto exacto. El monto es el que
            // escribió la persona: no se toma de la ficha del producto.
            // d.items: uno o más productos [{ producto, productoId, cantidad, monto }]
            p_items: (d.items || [d]).map(it => ({
                producto: it.producto, producto_id: it.productoId || null, cantidad: it.cantidad, monto: it.monto
            })),
            p_nombre: d.garante,
            p_celular: d.celular || null,
            p_codigo: d.codigoGarantia
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            return { success: false, mensaje: limpiarMensaje(error) };
        }
        return { success: true, codigo: data.codigo, existente: Boolean(data.existente) };
    }

    async function garantiaExiste(codigo) {
        const data = await ejecutar(db().from('garantias').select('codigo').eq('codigo', codigo).limit(1), 10000);
        return Array.isArray(data) && data.length > 0;
    }

    // Corrige una garantía pendiente (solo administrador). cantidad va en botellas/unidades.
    async function editarGarantia(codigo, datos) {
        return ejecutar(db().rpc('editar_garantia', { p_codigo: codigo, p_datos: datos }), 20000);
    }

    // Devuelve una parte de los envases (o todos). pendiente: lo que la app cree que
    // falta; si ya no coincide, el servidor no repite la devolución (reintentos).
    async function devolverGarantiaParcial(codigo, cantidad, pendiente) {
        const { data, error } = await conTimeout(db().rpc('devolver_garantia_parcial', {
            p_codigo: codigo, p_cantidad: cantidad, p_pendiente: pendiente
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            const mensaje = String(error.message || '');
            if (/devolver_garantia_parcial/.test(mensaje) && /schema cache|does not exist|could not find/i.test(mensaje)) {
                return { success: false, faltaSql: true, mensaje: 'Falta actualizar la base de datos: ejecuta db/garantias.sql en Supabase.' };
            }
            return { success: false, mensaje: limpiarMensaje(error) };
        }
        return { success: true, ...data };
    }

    // Sin db/garantias_varios_productos.sql en Supabase, la función no existe
    const faltaSqlVarios = error => /_items/.test(String(error.message || '')) &&
        /schema cache|does not exist|could not find/i.test(String(error.message || ''));

    // Devuelve por producto: items [{ detalle_id, cantidad, pendiente }]. Con un
    // pendiente que ya no coincide, el servidor no repite la devolución (reintentos).
    async function devolverGarantiaItems(codigo, items) {
        const { data, error } = await conTimeout(db().rpc('devolver_garantia_items', {
            p_codigo: codigo, p_items: items
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            if (faltaSqlVarios(error)) {
                return { success: false, faltaSql: true, mensaje: 'Falta actualizar la base de datos: ejecuta db/garantias_varios_productos.sql en Supabase.' };
            }
            return { success: false, mensaje: limpiarMensaje(error) };
        }
        return { success: true, ...data };
    }

    // Corrige garante, celulares y productos de una garantía pendiente (solo administrador).
    // datos: { garante, celular, items: [{ detalle_id?, producto_id, cantidad, monto }] }
    async function editarGarantiaItems(codigo, datos) {
        const { data, error } = await conTimeout(db().rpc('editar_garantia_items', {
            p_codigo: codigo, p_datos: datos
        }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            if (faltaSqlVarios(error)) {
                throw new ErrorDatos('Falta actualizar la base de datos: ejecuta db/garantias_varios_productos.sql en Supabase.');
            }
            throw new ErrorDatos(limpiarMensaje(error));
        }
        return data;
    }

    async function devolverGarantia(codigo) {
        const { data, error } = await conTimeout(db().rpc('devolver_garantia_codigo', { p_codigo: codigo }), 20000);
        if (error) {
            if (esErrorDeRed(error)) lanzarSiError(error);
            return { success: false, mensaje: limpiarMensaje(error) };
        }
        return data || { success: true };
    }

    window.Datos = {
        ErrorDatos, configurado,
        requerirSesion, sesionActual, miPerfil, iniciarSesion, cerrarSesion,
        estadoAcceso, crearPin, verificarPin, bloquear,
        biometriaDisponible, debeOfrecerBiometria, biometriaActiva,
        activarBiometria, rechazarBiometria, desbloquearConBiometria,
        catalogoPublico, productosPos, posExtras,
        productosAdmin, esAdmin, guardarProducto, cambiarEstadoProducto,
        registrarVenta, ventaExiste, historial, reporteDia, dashboardResumen, reporteMensual, guardarMetaMensual,
        anularVenta, anularLineaVenta, editarLineaVenta, moverVenta,
        esGestor, registrarCompra, compraExiste, compras, comprasDelMes, proveedores, productosCompra, ingresarCompra, anularCompra,
        registrarPrestamo, prestamoExiste, prestamos, resolverPrestamo, cobrarPrestamo, devolverPrestamo, anularPrestamo,
        garantias, garantiasPendientes, garantiasPorFecha, productosRetornables, registrarGarantia, garantiaExiste, editarGarantia, devolverGarantia, devolverGarantiaParcial,
        devolverGarantiaItems, editarGarantiaItems
    };
})();
