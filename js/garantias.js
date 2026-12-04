'use strict';

// Validación de sesión (Supabase Auth)
Datos.requerirSesion();

// Tiempos y reintentos pensados para conexiones lentas o inestables.
// Google Apps Script puede tardar bastante en responder (arranque en frío),
// por eso las escrituras tienen más margen que las lecturas.
const TIMEOUT_LECTURA_MS = 20000;
const TIMEOUT_ESCRITURA_MS = 30000;
const MAX_INTENTOS_LECTURA = 3;
const MAX_INTENTOS_ESCRITURA = 3;
const ESPERA_REINTENTO_MS = [0, 1500, 4000]; // espera antes del intento 1, 2 y 3

// Estado de la vista
let garantias = [];
let registrandoGarantia = false;
let garantiaPendienteDevolucion = null;
let botonDevolucionPendiente = null;
let cargandoGarantias = false;
let recargaPendiente = false;
let esAdminGarantias = false;   // solo el administrador ve "Editar"

// Tras registrar o devolver con éxito, la página se recarga al cerrar el mensaje de resultado.
let recargarPaginaAlCerrar = false;

// Registro que se envió pero cuya confirmación no llegó (conexión caída o lenta).
// Guarda el código para reutilizarlo y NO duplicar la garantía al reintentar.
let envioPendiente = null; // { codigo, firma }

// Elementos del formulario
const formGarantia = document.getElementById('formGarantia');
const inputGarante = document.getElementById('inputGarante');
const listaProductosGarantia = document.getElementById('productosGarantia');   // una línea por producto
const btnRegistrarGarantia = document.getElementById('btnRegistrarGarantia');
const mensajeGarantias = document.getElementById('mensajeGarantias');

// Elementos de la lista
const listaGarantias = document.getElementById('listaGarantias');
const contadorGarantias = document.getElementById('contadorGarantias');
const inputBuscarGarantia = document.getElementById('inputBuscarGarantia');
const btnLimpiarBusqueda = document.getElementById('btnLimpiarBusqueda');
const estadoCarga = document.getElementById('estadoCarga');

const montoRetenido = document.getElementById('montoRetenido');

// Modal de confirmación
const elementoModalConfirmacion = document.getElementById('modalConfirmacionGarantia');
const modalConfirmacion = new bootstrap.Modal(elementoModalConfirmacion);
const btnConfirmarDevolucion = document.getElementById('btnConfirmarDevolucion');
const tituloConfirmacion = document.getElementById('tituloConfirmacion');
const mensajeConfirmacion = document.getElementById('mensajeConfirmacion');

// Modal de resultado
const elementoModalResultado = document.getElementById('modalResultadoGarantia');
const modalResultado = new bootstrap.Modal(elementoModalResultado);
const resultadoIcono = document.getElementById('resultadoIcono');
const resultadoTitulo = document.getElementById('resultadoTitulo');
const resultadoMensaje = document.getElementById('resultadoMensaje');

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

// Error que el servidor devolvió de forma explícita (datos rechazados, etc.).
// Reintentar no ayuda, así que estos errores NO se reintentan.
class ErrorServidor extends Error {}

function esperar(ms) {
    return new Promise(resolver => setTimeout(resolver, ms));
}

function generarCodigoGarantia() {
    const fecha = new Date();
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    const horas = String(fecha.getHours()).padStart(2, '0');
    const minutos = String(fecha.getMinutes()).padStart(2, '0');
    const segundos = String(fecha.getSeconds()).padStart(2, '0');
    const aleatorio = Math.floor(Math.random() * 900 + 100);

    return `G-${anio}${mes}${dia}-${horas}${minutos}${segundos}-${aleatorio}`;
}

function escaparHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

function mostrarMensaje(texto, tipo = 'error') {
    mensajeGarantias.textContent = texto;
    mensajeGarantias.className = `mensaje ${tipo}`;
    mensajeGarantias.hidden = false;
    mensajeGarantias.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function limpiarMensaje() {
    mensajeGarantias.hidden = true;
    mensajeGarantias.textContent = '';
    mensajeGarantias.className = 'mensaje';
}

// Nota de la garantía recién registrada: se ofrece en el modal de resultado
let notaPendiente = null;
const btnVerNotaGarantia = document.getElementById('btnVerNotaGarantia');

function mostrarResultado(titulo, mensaje, tipo = 'exito') {
    if (tipo === 'exito') window.Sensacion?.exito();
    else if (tipo === 'error') window.Sensacion?.error();
    btnVerNotaGarantia.hidden = !notaPendiente;
    resultadoTitulo.textContent = titulo;
    resultadoMensaje.textContent = mensaje;

    if (tipo === 'error') {
        resultadoIcono.className = 'modal-icono error';
        resultadoIcono.innerHTML = '<i class="bi bi-x-circle"></i>';
    } else {
        resultadoIcono.className = 'modal-icono exito';
        resultadoIcono.innerHTML = '<i class="bi bi-check-circle"></i>';
    }

    modalResultado.show();
}

// Cierra el modal de confirmación y, cuando termina de cerrarse, muestra el resultado.
// (Bootstrap ignora un show() mientras otro modal aún se está cerrando.)
function mostrarResultadoTrasCerrarConfirmacion(titulo, mensaje, tipo) {
    elementoModalConfirmacion.addEventListener(
        'hidden.bs.modal',
        () => mostrarResultado(titulo, mensaje, tipo),
        { once: true }
    );
    modalConfirmacion.hide();
}

function normalizarTexto(valor) {
    return String(valor ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .trim();
}

function obtenerCampo(garantia, ...nombres) {
    for (const nombre of nombres) {
        if (garantia[nombre] !== undefined && garantia[nombre] !== null) {
            return garantia[nombre];
        }
    }

    return '';
}

// Montos en Bs: "12,5" o "12.50", hasta 2 decimales; 0 también vale. NaN si no es válido.
// (Campos de texto: en un celular en español el teclado escribe coma.)
function leerMonto(texto) {
    const t = String(texto ?? '').trim().replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

function limpiarMonto(valor) {
    let t = String(valor ?? '').replace(/[^\d.,]/g, '');
    const i = t.search(/[.,]/);
    if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/[.,]/g, '').slice(0, 2);
    return t;
}

const montoComoTexto = valor => String(Math.round((Number(valor) || 0) * 100) / 100).replace('.', ',');

document.addEventListener('input', evento => {
    const campo = evento.target.closest('.campo-monto');
    if (!campo) return;
    const limpio = limpiarMonto(campo.value);
    if (limpio !== campo.value) campo.value = limpio;
});

// Número de WhatsApp con el código de Bolivia (+591): "70000000" -> "59170000000"
function numeroWhatsapp(celular) {
    let digitos = String(celular || '').replace(/\D/g, '').replace(/^00/, '');
    if (digitos.startsWith('591') && digitos.length > 8) return digitos;
    digitos = digitos.replace(/^0+/, '');
    return digitos ? '591' + digitos : '';
}

// -----------------------------------------------------------------------------
// Uno o más números de celular por garantía. Se guardan juntos en el mismo
// campo, separados por coma: "70000000, 71111111".
// -----------------------------------------------------------------------------
const MAX_TELEFONOS = 5;
const listaTelefonosGarantia = document.getElementById('telefonosGarantia');
const listaTelefonosEditar = document.getElementById('telefonosEditar');

function separarTelefonos(texto) {
    return String(texto || '').split(/[,;/]+/).map(t => t.trim()).filter(Boolean);
}

function filaTelefonoExtra(valor = '') {
    const fila = document.createElement('div');
    fila.className = 'fila-telefono';
    fila.innerHTML = `
        <input type="tel" maxlength="20" inputmode="tel" autocomplete="off"
               placeholder="Otro número" aria-label="Otro número de celular">
        <button type="button" class="boton boton-peligro-suave boton-icono quitar-telefono"
                aria-label="Quitar este número">${icono('cerrar')}</button>`;
    fila.querySelector('input').value = valor;
    return fila;
}

function actualizarBotonAgregarTelefono(lista) {
    const boton = document.querySelector(`.agregar-telefono[data-lista="${lista.id}"]`);
    if (boton) boton.hidden = lista.querySelectorAll('input').length >= MAX_TELEFONOS;
}

// Deja la lista con los números de "texto" (el primero en el campo fijo)
function ponerTelefonos(lista, texto) {
    lista.querySelectorAll('.fila-telefono').forEach(fila => fila.remove());
    const numeros = separarTelefonos(texto);
    lista.querySelector('input').value = numeros[0] || '';
    numeros.slice(1, MAX_TELEFONOS).forEach(numero => lista.appendChild(filaTelefonoExtra(numero)));
    actualizarBotonAgregarTelefono(lista);
}

// Revisa los números escritos: { texto, cantidad } para guardar, o { error }
function leerTelefonos(lista) {
    const numeros = [...lista.querySelectorAll('input')].map(input => input.value.trim()).filter(Boolean);
    for (const numero of numeros) {
        const digitos = numero.replace(/\D/g, '');
        if (/[^\d\s+().-]/.test(numero) || digitos.length < 7 || digitos.length > 15) {
            return { error: `Revisa el número "${numero}": escribe solo dígitos, por ejemplo 70000000.` };
        }
    }
    const unicos = [...new Set(numeros)];
    return { texto: unicos.join(', '), cantidad: unicos.length };
}

document.addEventListener('click', evento => {
    const agregar = evento.target.closest('.agregar-telefono');
    if (agregar) {
        const lista = document.getElementById(agregar.dataset.lista);
        if (lista.querySelectorAll('input').length >= MAX_TELEFONOS) return;
        const fila = filaTelefonoExtra();
        lista.appendChild(fila);
        fila.querySelector('input').focus();
        actualizarBotonAgregarTelefono(lista);
        return;
    }
    const quitar = evento.target.closest('.quitar-telefono');
    if (quitar) {
        const lista = quitar.closest('.lista-telefonos');
        quitar.closest('.fila-telefono').remove();
        actualizarBotonAgregarTelefono(lista);
        lista.querySelector('input').focus();
    }
});

// Un enlace de WhatsApp por número
function enlacesTelefonos(celular) {
    const numeros = separarTelefonos(celular);
    if (!numeros.length) return '<strong>No registrado</strong>';
    return `<div class="tg-telefonos">${numeros.map(numero => {
        const whatsapp = numeroWhatsapp(numero);
        return whatsapp
            ? `<a class="tg-whatsapp" href="https://wa.me/${escaparHTML(whatsapp)}" target="_blank" rel="noopener"
                  aria-label="Escribir o llamar por WhatsApp al ${escaparHTML(numero)}">${escaparHTML(numero)} <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>`
            : `<strong>${escaparHTML(numero)}</strong>`;
    }).join('')}</div>`;
}

function obtenerEstado(garantia) {
    const estado = String(obtenerCampo(garantia, 'Estado', 'estado') || 'Pendiente');
    return estado.trim().toLowerCase() === 'devuelto' ? 'Devuelto' : 'Pendiente';
}

const codigoDe = fila => String(obtenerCampo(fila, 'Código garantía', 'codigoGarantia', 'codigo'));

// Una línea (producto) de la garantía, a partir de una fila de la vista
function lineaDesdeFila(fila) {
    const cantidad = Number(obtenerCampo(fila, 'Cantidad', 'cantidad')) || 0;
    const devuelto = Number(fila.Devuelto) || 0;
    const producto = obtenerCampo(fila, 'Producto', 'producto') || 'Sin producto';
    return {
        fila,
        detalleId: fila.DetalleId || null,
        producto,
        productoId: fila.ProductoId || null,
        imagen: obtenerCampo(fila, 'Imagen') || producto,
        cantidad,
        devuelto,
        pendiente: Math.max(cantidad - devuelto, 0),
        monto: Number(obtenerCampo(fila, 'Monto garantía', 'monto', 'Monto', 'montoGarantia')) || 0,
        montoDevuelto: Number(fila.MontoDevuelto) || 0,
        porCajaProducto: Number(obtenerCampo(fila, 'UnidadesPaquete')) || 1,
        registro: fila.UnidadesCajaRegistro ?? null
    };
}

// La vista trae una fila por producto: se juntan por código en una garantía con sus líneas
function agruparGarantias(filas) {
    const grupos = new Map();
    for (const fila of filas) {
        const codigo = codigoDe(fila);
        if (!grupos.has(codigo)) {
            grupos.set(codigo, {
                codigo,
                fecha: obtenerCampo(fila, 'Fecha', 'fecha'),
                garante: obtenerCampo(fila, 'Garante', 'garante') || '',
                celular: String(obtenerCampo(fila, 'Celular', 'celular', 'Número de celular', 'numeroCelular') || ''),
                estado: obtenerEstado(fila),
                lineas: []
            });
        }
        grupos.get(codigo).lineas.push(lineaDesdeFila(fila));
    }
    for (const grupo of grupos.values()) {
        grupo.lineas.sort((a, b) => a.producto.localeCompare(b.producto, 'es'));
        grupo.monto = grupo.lineas.reduce((suma, l) => suma + l.monto, 0);
        grupo.montoDevuelto = grupo.lineas.reduce((suma, l) => suma + l.montoDevuelto, 0);
        grupo.conDevoluciones = grupo.lineas.some(l => l.devuelto > 0);
    }
    return [...grupos.values()];
}

function buscarGrupo(codigo) {
    return agruparGarantias(garantias.filter(fila => codigoDe(fila) === String(codigo)))[0] || null;
}

function formatearMonto(monto) {
    const numero = Number(monto);

    if (!Number.isFinite(numero)) {
        return `Bs ${escaparHTML(monto || '0')}`;
    }

    return `Bs ${numero.toLocaleString('es-BO', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
}

function formatearFecha(fecha) {
    if (!fecha) return 'Sin fecha';

    const valor = String(fecha).trim();
    let fechaObjeto;

    // Las fechas ISO de Google Sheets pueden llegar como texto o como fecha.
    if (/^\d{4}-\d{2}-\d{2}/.test(valor)) {
        fechaObjeto = new Date(valor);
    } else {
        const coincidencia = valor.match(
            /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(.+))?$/
        );

        if (coincidencia) {
            fechaObjeto = new Date(
                Number(coincidencia[3]),
                Number(coincidencia[2]) - 1,
                Number(coincidencia[1])
            );

            if (coincidencia[4]) {
                const hora = new Date(`${coincidencia[3]}-${coincidencia[2]}-${coincidencia[1]}T${coincidencia[4]}`);
                if (!Number.isNaN(hora.getTime())) fechaObjeto = hora;
            }
        } else {
            fechaObjeto = new Date(valor);
        }
    }

    if (Number.isNaN(fechaObjeto.getTime())) return escaparHTML(valor);

    return fechaObjeto.toLocaleString('es-BO', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function textoErrorConexion(error) {
    if (error?.name === 'AbortError') {
        return 'La conexión está muy lenta y el servidor no respondió a tiempo.';
    }

    return 'No se pudo conectar con el servidor. Revisa tu conexión a internet.';
}

// -----------------------------------------------------------------------------
// Comunicación con el servidor (con reintentos)
// -----------------------------------------------------------------------------

async function enviarPost(datos) {
    try {
        let resultado;
        if (datos.tipo === 'garantia') {
            resultado = await Datos.registrarGarantia(datos);
        } else if (datos.tipo === 'actualizarGarantia') {
            resultado = await Datos.devolverGarantia(datos.codigoGarantia);
        } else if (datos.tipo === 'devolverItems') {
            resultado = await devolverItems(datos);
        } else {
            throw new ErrorServidor('Operación desconocida.');
        }

        if (resultado?.success === false || resultado?.error) {
            throw new ErrorServidor(
                resultado.mensaje || resultado.error || 'El servidor rechazó la operación.'
            );
        }
        return resultado;
    } catch (error) {
        // Rechazo explícito del servidor: no se reintenta
        if (error instanceof Datos.ErrorDatos) throw new ErrorServidor(error.message);
        throw error;
    }
}

// Devolución por producto. Si Supabase aún no tiene db/garantias_varios_productos.sql
// (o la lista no trae el id de cada línea), las garantías de un solo producto y las
// devoluciones completas siguen funcionando con las funciones anteriores.
async function devolverItems(datos) {
    const { codigoGarantia: codigo, items } = datos;
    let resultado = null;
    if (items.every(item => item.detalle_id)) {
        resultado = await Datos.devolverGarantiaItems(codigo, items);
        if (!resultado?.faltaSql) return resultado;
    }
    const todo = items.every(item => item.cantidad === item.pendiente);
    if (datos.unaLinea) {
        const [item] = items;
        resultado = await Datos.devolverGarantiaParcial(codigo, item.cantidad, item.pendiente);
        if (resultado?.faltaSql && todo) resultado = await Datos.devolverGarantia(codigo);
        return resultado;
    }
    if (todo) return Datos.devolverGarantia(codigo);
    throw new ErrorServidor('Para devolver una parte de una garantía con varios productos falta ejecutar db/garantias_varios_productos.sql en Supabase.');
}

// Para operaciones que se pueden repetir sin efectos secundarios
// (por ejemplo, marcar una garantía como devuelta).
async function enviarPostConReintentos(datos, alReintentar) {
    let ultimoError;

    for (let intento = 1; intento <= MAX_INTENTOS_ESCRITURA; intento++) {
        if (intento > 1) {
            alReintentar?.(intento);
            await esperar(ESPERA_REINTENTO_MS[intento - 1]);
        }

        try {
            return await enviarPost(datos);
        } catch (error) {
            if (error instanceof ErrorServidor) throw error;
            ultimoError = error;
        }
    }

    throw ultimoError;
}

async function verificarGarantiaRegistrada(codigoGarantia) {
    return { existe: await Datos.garantiaExiste(codigoGarantia) };
}

// Registra una garantía sin duplicarla aunque la conexión falle a mitad de camino.
//
// Si un envío falla por timeout o corte de red, el servidor pudo haberlo recibido
// igual. Antes de reenviar se consulta por el código: si ya existe, se da por
// registrado; si no se puede confirmar, no se reenvía (evita duplicados).
async function registrarGarantiaConReintentos(datos, { verificarPrimero = false, alReintentar } = {}) {
    let ultimoError = null;

    for (let intento = 1; intento <= MAX_INTENTOS_ESCRITURA; intento++) {
        if (intento > 1 || verificarPrimero) {
            if (intento > 1) {
                alReintentar?.(intento);
                await esperar(ESPERA_REINTENTO_MS[intento - 1]);
            }

            try {
                const verificacion = await verificarGarantiaRegistrada(datos.codigoGarantia);
                if (verificacion?.existe) return { recuperado: true };
            } catch (error) {
                ultimoError = error;
                continue; // sin poder confirmar, no se vuelve a enviar
            }
        }

        try {
            await enviarPost(datos);
            return { recuperado: false };
        } catch (error) {
            if (error instanceof ErrorServidor) throw error;
            ultimoError = error;
        }
    }

    throw ultimoError || new Error('No se pudo registrar la garantía.');
}

// -----------------------------------------------------------------------------
// Carga y renderizado
// -----------------------------------------------------------------------------

async function obtenerGarantiasConReintentos() {
    let ultimoError;

    for (let intento = 1; intento <= MAX_INTENTOS_LECTURA; intento++) {
        if (intento > 1) await esperar(ESPERA_REINTENTO_MS[intento - 1]);

        try {
            const datos = await Datos.garantiasPendientes();

            if (!Array.isArray(datos)) {
                throw new ErrorServidor('La respuesta del servidor no tiene el formato esperado.');
            }

            return datos;
        } catch (error) {
            if (error instanceof ErrorServidor) throw error;
            if (error instanceof Datos.ErrorDatos) throw new ErrorServidor(error.message);
            ultimoError = error;
        }
    }

    throw ultimoError;
}

// silencioso = true: refresco en segundo plano. No borra la lista ni muestra
// errores; si falla, se conservan los datos que ya estaban en pantalla.
async function cargarGarantias({ silencioso = false } = {}) {
    if (cargandoGarantias) {
        if (silencioso) recargaPendiente = true;
        return;
    }

    cargandoGarantias = true;

    if (!silencioso) {
        estadoCarga.hidden = false;
        listaGarantias.innerHTML = '';
    }

    try {
        garantias = await obtenerGarantiasConReintentos();
        actualizarContadores();
        renderizarGarantias();
    } catch (error) {
        console.error('Error al cargar garantías:', error);

        if (silencioso) return;

        listaGarantias.innerHTML = `
            <div class="estado-vacio">
                <i class="bi bi-exclamation-triangle"></i>
                <h4>No se pudieron cargar las garantías</h4>
                <p>${escaparHTML(
                    error instanceof ErrorServidor
                        ? error.message
                        : `${textoErrorConexion(error)}`
                )}</p>
                <button type="button" class="boton boton-neutro mt-3" id="btnReintentarGarantias">
                    ${icono('reintentar')} Reintentar
                </button>
            </div>`;

        document.getElementById('btnReintentarGarantias')
            ?.addEventListener('click', () => cargarGarantias());
    } finally {
        estadoCarga.hidden = true;
        cargandoGarantias = false;

        if (recargaPendiente) {
            recargaPendiente = false;
            cargarGarantias({ silencioso: true });
        }
    }
}

function actualizarContadores() {
    const pendientes = agruparGarantias(garantias).filter(g => g.estado === 'Pendiente');
    const total = pendientes.reduce((suma, g) =>
        suma + g.lineas.reduce((s, l) => s + Math.max(l.monto - l.montoDevuelto, 0), 0), 0);

    contadorGarantias.textContent = pendientes.length;
    montoRetenido.textContent = pendientes.length ? `${formatearMonto(total)} en garantía` : '';
}

function renderizarGarantias() {
    const busqueda = normalizarTexto(inputBuscarGarantia.value);

    const filtradas = agruparGarantias(garantias).filter(grupo => {
        // Solo pendientes: una devuelta desaparece de la lista al marcarla
        if (grupo.estado !== 'Pendiente') return false;

        if (!busqueda) return true;

        // Busca en los datos de la garantía y en todos sus productos
        const campos = [grupo.codigo, grupo.garante, grupo.celular, grupo.fecha, grupo.monto,
            ...grupo.lineas.flatMap(l => [l.producto, l.cantidad, l.monto])];

        return campos.some(campo => normalizarTexto(campo).includes(busqueda));
    });

    if (filtradas.length === 0) {
        listaGarantias.innerHTML = `
            <div class="estado-vacio">
                <i class="bi ${busqueda ? 'bi-search' : 'bi-check2-circle'}"></i>
                <h4>${busqueda ? 'No se encontraron garantías' : 'No hay garantías pendientes'}</h4>
                <p>${busqueda ? 'Prueba con otro nombre, producto o celular.' : 'Todo lo prestado ya fue devuelto.'}</p>
                ${busqueda
                    ? `<button type="button" class="boton boton-neutro" data-vacio="limpiar">${icono('cerrar')} Limpiar búsqueda</button>`
                    : `<button type="button" class="boton boton-principal" data-vacio="registrar">${icono('garantia')} Registrar una garantía</button>`}
            </div>`;
        return;
    }

    listaGarantias.innerHTML = filtradas.map(crearTarjetaGarantia).join('');
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// "1 caja + 3 botellas" a partir del total de botellas y de cuántas trae una caja
function describirCantidad(total, porCaja) {
    const botellas = Number(total) || 0;
    const tamano = Number(porCaja) || 1;
    if (tamano <= 1) return plural(botellas, 'unidad', 'unidades');

    const cajas = Math.floor(botellas / tamano);
    const sueltas = Math.round((botellas - cajas * tamano) * 1000) / 1000;
    const partes = [];
    if (cajas) partes.push(plural(cajas, 'caja', 'cajas'));
    if (sueltas) partes.push(plural(sueltas, 'botella', 'botellas'));
    return partes.join(' + ') || '0 botellas';
}

// Cómo leer la cantidad guardada: las garantías nuevas guardan botellas y sus
// botellas por caja; las antiguas (sin ese dato) se registraron contando cajas.
function cantidadGarantia(cantidad, porCajaRegistro, porCajaProducto) {
    if (porCajaRegistro !== null && porCajaRegistro !== undefined) {
        const tamano = Number(porCajaRegistro) || 1;
        return {
            texto: describirCantidad(cantidad, tamano),
            detalle: tamano > 1 && cantidad >= tamano ? `${plural(cantidad, 'botella', 'botellas')} en total · caja de ${tamano}` : ''
        };
    }
    return {
        texto: Number(porCajaProducto) > 1 ? plural(cantidad, 'caja', 'cajas') : plural(cantidad, 'unidad', 'unidades'),
        detalle: ''
    };
}

function fechaComoObjeto(valor) {
    const texto = String(valor || '').trim();
    const partes = texto.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    const fecha = partes
        ? new Date(+partes[3], +partes[2] - 1, +partes[1], +(partes[4] || 0), +(partes[5] || 0), +(partes[6] || 0))
        : new Date(texto);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
}

// "Hoy", "Ayer" o "Hace N días", para ver de un vistazo cuánto lleva prestado
function antiguedad(valor) {
    const fecha = fechaComoObjeto(valor);
    if (!fecha) return { texto: '', dias: 0 };
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const dia = new Date(fecha); dia.setHours(0, 0, 0, 0);
    const dias = Math.round((hoy - dia) / 86400000);
    return { dias, texto: dias <= 0 ? 'Hoy' : dias === 1 ? 'Ayer' : `Hace ${dias} días` };
}

// Verde hasta 3 días, ámbar de 4 a 7, rojo desde 8
function claseAntiguedad(dias) {
    return dias <= 3 ? 'reciente' : dias <= 7 ? 'media' : 'vieja';
}

function rutaImagenProducto(nombre) {
    return './Imagenes productos/' + encodeURIComponent(nombre) + '.jpg';
}

function fotoProducto(imagen, clase = 'tg-foto') {
    return `
                <div class="${clase}">
                    <img src="${escaparHTML(rutaImagenProducto(imagen))}" alt="" loading="lazy"
                         onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                    <i class="bi bi-box-seam" aria-hidden="true"></i>
                </div>`;
}

// Textos de cantidad de una línea: lo que falta, lo devuelto o el total
function detalleLinea(l) {
    const { texto: total, detalle: subTotal } = cantidadGarantia(l.cantidad, l.registro, l.porCajaProducto);
    if (l.cantidad > 0 && l.pendiente === 0) {
        return { completa: true, parcial: false, detalle: `Devuelto: ${total}`, subdetalle: '', monto: l.monto };
    }
    const parcial = l.devuelto > 0;
    return {
        completa: false,
        parcial,
        detalle: parcial ? `Faltan ${textoCantidad(l, l.pendiente)}` : total,
        subdetalle: parcial ? `Devolvió ${textoCantidad(l, l.devuelto)} de ${total}` : subTotal,
        monto: parcial ? Math.max(l.monto - l.montoDevuelto, 0) : l.monto
    };
}

// Un producto dentro de una garantía con varios
function lineaTarjeta(l) {
    const d = detalleLinea(l);
    return `
                <li class="tg-linea${d.completa ? ' completa' : ''}">
                    ${fotoProducto(l.imagen, 'tg-foto tg-linea-foto')}
                    <div class="tg-linea-texto">
                        <strong>${escaparHTML(l.producto)}</strong>
                        <span class="tg-linea-cantidad">${escaparHTML(d.detalle)}</span>
                        ${d.parcial ? `<span class="tg-parcial">${escaparHTML(d.subdetalle)}</span>` : ''}
                    </div>
                    <span class="tg-linea-monto">${formatearMonto(d.monto)}</span>
                </li>`;
}

function crearTarjetaGarantia(grupo) {
    const { codigo, lineas } = grupo;
    const garante = grupo.garante || 'Sin garante';
    const fecha = grupo.fecha;
    const varios = lineas.length > 1;
    const parcial = grupo.conDevoluciones;
    const porDevolver = lineas.reduce((suma, l) => suma + Math.max(l.monto - l.montoDevuelto, 0), 0);
    const montoMostrado = parcial ? porDevolver : grupo.monto;
    const tiempo = antiguedad(fecha);
    const puedeEditar = esAdminGarantias && !parcial;

    let cabecera;
    let cuerpo = '';
    if (varios) {
        const faltan = lineas.filter(l => l.pendiente > 0).length;
        cabecera = `
                <div class="tg-foto sin-foto tg-foto-varios"><i class="bi bi-boxes" aria-hidden="true"></i></div>
                <div class="tg-titulo">
                    <h4>${plural(lineas.length, 'producto', 'productos')}</h4>
                    <p class="tg-cantidad">${parcial
                        ? `Faltan envases de ${plural(faltan, 'producto', 'productos')}`
                        : 'En una sola garantía'}</p>
                </div>`;
        cuerpo = `<ul class="tg-lineas">${lineas.map(lineaTarjeta).join('')}</ul>`;
    } else {
        const l = lineas[0];
        const d = detalleLinea(l);
        cabecera = `
                ${fotoProducto(l.imagen)}
                <div class="tg-titulo">
                    <h4>${escaparHTML(l.producto)}</h4>
                    <p class="tg-cantidad">${escaparHTML(d.detalle)}</p>
                    ${d.subdetalle ? `<p class="${d.parcial ? 'tg-parcial' : 'tg-sub'}">${escaparHTML(d.subdetalle)}</p>` : ''}
                </div>`;
        if (d.parcial) {
            cuerpo = `
            <div class="avance" role="img" aria-label="Devuelto ${l.devuelto} de ${l.cantidad}">
                <div class="avance-barra">
                    <span class="devuelto" style="width: ${(l.devuelto / l.cantidad * 100).toFixed(1)}%"></span>
                    <span class="falta" style="width: ${(l.pendiente / l.cantidad * 100).toFixed(1)}%"></span>
                </div>
                <p class="avance-leyenda">
                    <span class="devuelto"><i></i> Devuelto <strong>${escaparHTML(textoCantidad(l, l.devuelto))}</strong></span>
                    <span class="falta"><i></i> Falta <strong>${escaparHTML(textoCantidad(l, l.pendiente))}</strong></span>
                </p>
            </div>`;
        }
    }

    return `
        <article class="tarjeta-garantia">
            <div class="tg-cabecera">
                ${cabecera}
                <div class="tg-monto">
                    <span>${parcial ? 'Por devolver' : (varios ? 'Total garantía' : 'Garantía')}</span>
                    <strong>${formatearMonto(montoMostrado)}</strong>
                    ${parcial ? `<small>de ${formatearMonto(grupo.monto)}</small>` : ''}
                </div>
            </div>

            ${cuerpo}

            <div class="tg-datos">
                <div class="tg-dato">
                    <span><i class="bi bi-person"></i> Garante</span>
                    <strong>${escaparHTML(garante)}</strong>
                </div>
                <div class="tg-dato">
                    <span><i class="bi bi-whatsapp"></i> WhatsApp</span>
                    ${enlacesTelefonos(grupo.celular)}
                </div>
            </div>

            <div class="tg-pie">
                <span><span class="tg-antiguedad ${claseAntiguedad(tiempo.dias)}"><i class="bi bi-clock" aria-hidden="true"></i> ${escaparHTML(tiempo.texto)}</span>
                    · ${escaparHTML(formatearFecha(fecha))}</span>
                <span class="tg-codigo">
                    ${escaparHTML(codigo || 'Sin código')}
                    ${codigo ? `<button type="button" class="boton boton-chico boton-info btn-nota-garantia" data-nota="${escaparHTML(codigo)}" aria-label="Ver nota de la garantía ${escaparHTML(codigo)}">
                        ${icono('nota')} Nota
                    </button>` : ''}
                </span>
            </div>

            <div class="${puedeEditar ? 'tg-acciones' : ''}">
                ${puedeEditar ? `
                    <button type="button" class="boton boton-info btn-editar-garantia" data-editar="${escaparHTML(codigo)}">
                        ${icono('editar')} Editar
                    </button>` : ''}
                <button type="button" class="boton boton-principal btn-devolver"
                        data-codigo="${escaparHTML(codigo)}">
                    ${icono('devolver')} Registrar devolución
                </button>
            </div>
        </article>`;
}

// Nota de garantía (ticket de 80 mm en nota.html?tipo=garantia)
function abrirNotaGarantia(datos) {
    sessionStorage.setItem('notaGarantia', JSON.stringify(datos));
    window.location.href = './nota.html?tipo=garantia';
}

function notaDesdeRegistro(grupo) {
    const items = grupo.lineas.map(l => ({
        producto: l.producto,
        cantidadTexto: cantidadGarantia(l.cantidad, l.registro, l.porCajaProducto).texto,
        monto: l.monto
    }));
    return {
        codigo: grupo.codigo,
        fecha: formatearFecha(grupo.fecha),
        garante: grupo.garante,
        celular: grupo.celular,
        monto: grupo.monto,
        items,
        // Formato anterior (un solo producto)
        producto: items.map(item => item.producto).join(', '),
        cantidadTexto: items.length === 1 ? items[0].cantidadTexto : plural(items.length, 'producto', 'productos')
    };
}

// Muestra la garantía recién registrada sin esperar a recargar toda la lista
// (con mala conexión esa recarga puede tardar o fallar). Una fila por producto.
function agregarGarantiaLocal(datos) {
    if (garantias.some(g => codigoDe(g) === datos.codigoGarantia)) return;

    const fecha = new Date().toISOString();
    garantias.unshift(...datos.items.map(item => ({
        'Código garantía': datos.codigoGarantia,
        'Producto': item.producto,
        'Garante': datos.garante,
        'Celular': datos.celular,
        'Cantidad': item.cantidad,
        'Monto garantía': item.monto,
        'UnidadesPaquete': item.unidadesPaquete,
        'UnidadesCajaRegistro': item.unidadesPaquete,
        'Imagen': item.imagen,
        'Fecha': fecha,
        'Estado': 'Pendiente'
    })));

    actualizarContadores();
    renderizarGarantias();
}

// -----------------------------------------------------------------------------
// Productos retornables: autocompletado del campo Producto
// -----------------------------------------------------------------------------

const CLAVE_RETORNABLES = 'garantias_retornables';
const listaRetornables = document.getElementById('listaRetornables');

let retornables = [];

function pintarRetornables() {
    listaRetornables.innerHTML = retornables.map(p => `
        <option value="${escaparHTML(p.nombre)}"></option>`
    ).join('');
}

function buscarRetornable(texto) {
    const nombre = normalizarTexto(texto);
    return nombre ? retornables.find(p => normalizarTexto(p.nombre) === nombre) || null : null;
}

// -----------------------------------------------------------------------------
// Uno o más productos por garantía: cada línea con producto, cantidad y monto.
// Se usa en el registro y en la ventana de edición.
// -----------------------------------------------------------------------------
const MAX_PRODUCTOS = 10;
let contadorLineas = 0;

// Unidades por paquete del producto = botellas por caja (1 = no se presta por caja)
const porCajaDe = producto => producto ? Number(producto.unidadesPaquete) || 1 : 1;

function crearLineaProducto() {
    const n = ++contadorLineas;
    const linea = document.createElement('div');
    linea.className = 'linea-producto';
    linea.innerHTML = `
        <div class="lp-cabecera">
            <label class="lp-numero" for="lpProducto${n}">Producto</label>
            <button type="button" class="boton boton-peligro-suave boton-chico quitar-producto">
                ${icono('cerrar')} Quitar
            </button>
        </div>
        <div class="campo">
            <input type="text" id="lpProducto${n}" class="lp-producto" placeholder="Busca el producto"
                   maxlength="200" list="listaRetornables" autocomplete="off">
            <p class="ayuda-campo lp-ayuda">Elige un producto retornable de la lista.</p>
        </div>
        <div class="lp-fila">
            <div class="campo lp-campo-cajas" hidden>
                <label for="lpCajas${n}" class="lp-etiqueta-cajas">Cajas</label>
                <input type="number" id="lpCajas${n}" class="lp-cajas" min="0" step="1" value="0" inputmode="numeric">
            </div>
            <div class="campo">
                <label for="lpUnidades${n}" class="lp-etiqueta-unidades">Unidades</label>
                <input type="number" id="lpUnidades${n}" class="lp-unidades" min="0" step="1" value="0" inputmode="numeric">
            </div>
            <div class="campo lp-campo-monto">
                <label for="lpMonto${n}">Monto de garantía</label>
                <div class="entrada-monto">
                    <span>Bs</span>
                    <input type="text" id="lpMonto${n}" class="lp-monto campo-monto"
                           inputmode="decimal" autocomplete="off" placeholder="0,00">
                </div>
            </div>
        </div>
        <p class="ayuda-campo lp-total"></p>`;
    return linea;
}

function totalLinea(linea) {
    const elegido = buscarRetornable(linea.querySelector('.lp-producto').value);
    const porCaja = porCajaDe(elegido);
    const cajas = porCaja > 1 ? Number(linea.querySelector('.lp-cajas').value || 0) : 0;
    const sueltas = Number(linea.querySelector('.lp-unidades').value || 0);
    return { elegido, porCaja, cajas, sueltas, total: cajas * porCaja + sueltas };
}

function actualizarLinea(linea) {
    const texto = linea.querySelector('.lp-producto').value.trim();
    const { elegido, porCaja, cajas, sueltas, total } = totalLinea(linea);
    const porCajas = porCaja > 1;

    const ayuda = linea.querySelector('.lp-ayuda');
    ayuda.textContent = !texto
        ? 'Elige un producto retornable de la lista.'
        : elegido ? 'Producto registrado.' : 'No está registrado: elige uno de la lista.';
    ayuda.classList.toggle('ayuda-error', Boolean(texto) && !elegido);

    linea.querySelector('.lp-campo-cajas').hidden = !porCajas;
    linea.querySelector('.lp-etiqueta-cajas').textContent = porCajas ? `Cajas de ${porCaja}` : 'Cajas';
    linea.querySelector('.lp-etiqueta-unidades').textContent = porCajas ? 'Botellas sueltas' : 'Unidades';

    const valido = Number.isInteger(cajas) && cajas >= 0 && Number.isInteger(sueltas) && sueltas >= 0;
    linea.querySelector('.lp-total').textContent = porCajas && valido && cajas > 0
        ? `Total: ${plural(total, 'botella', 'botellas')} (${describirCantidad(total, porCaja)})`
        : '';
}

// Números de línea, botones Quitar / Agregar y total de la garantía
function actualizarListaProductos(lista) {
    const lineas = [...lista.querySelectorAll('.linea-producto')];
    lineas.forEach((linea, i) => {
        linea.querySelector('.lp-numero').textContent = lineas.length > 1 ? `Producto ${i + 1}` : 'Producto';
        linea.querySelector('.quitar-producto').hidden = lineas.length === 1;
    });

    const agregar = document.querySelector(`.agregar-producto[data-lista="${lista.id}"]`);
    if (agregar) agregar.hidden = lineas.length >= MAX_PRODUCTOS;

    const total = document.querySelector(`.total-productos[data-total="${lista.id}"]`);
    if (total) {
        const montos = lineas.map(linea => leerMonto(linea.querySelector('.lp-monto').value));
        total.textContent = lineas.length > 1 && montos.every(Number.isFinite)
            ? `Total de la garantía: ${formatearMonto(montos.reduce((a, b) => a + b, 0))}`
            : '';
    }
}

// valores: { detalleId, producto, botellas, monto } (para editar); vacío = línea nueva
function agregarLineaProducto(lista, valores = {}) {
    const linea = crearLineaProducto();
    lista.appendChild(linea);
    if (valores.detalleId) linea.dataset.detalle = valores.detalleId;
    if (valores.producto) linea.querySelector('.lp-producto').value = valores.producto;
    if (valores.monto !== undefined) linea.querySelector('.lp-monto').value = montoComoTexto(valores.monto);
    if (valores.botellas !== undefined) {
        const porCaja = porCajaDe(buscarRetornable(valores.producto));
        const cajas = porCaja > 1 ? Math.floor(valores.botellas / porCaja) : 0;
        linea.querySelector('.lp-cajas').value = cajas;
        linea.querySelector('.lp-unidades').value = valores.botellas - cajas * porCaja;
    }
    actualizarLinea(linea);
    actualizarListaProductos(lista);
    return linea;
}

function ponerLineas(lista, valores) {
    lista.innerHTML = '';
    (valores.length ? valores : [{}]).forEach(v => agregarLineaProducto(lista, v));
}

// Revisa las líneas: { items } para guardar, o { error, campo }
function leerLineas(lista) {
    const lineas = [...lista.querySelectorAll('.linea-producto')];
    const items = [];

    for (const [i, linea] of lineas.entries()) {
        const aviso = texto => lineas.length > 1
            ? `Producto ${i + 1}: ${texto}`
            : texto.charAt(0).toUpperCase() + texto.slice(1);
        const campoProducto = linea.querySelector('.lp-producto');
        const campoCajas = linea.querySelector('.lp-cajas');
        const campoUnidades = linea.querySelector('.lp-unidades');
        const campoMonto = linea.querySelector('.lp-monto');
        const { elegido, porCaja, cajas, sueltas, total } = totalLinea(linea);
        const monto = leerMonto(campoMonto.value);
        const campoCantidad = porCaja > 1 ? campoCajas : campoUnidades;

        if (!campoProducto.value.trim()) {
            return { error: aviso('elige el producto de la lista.'), campo: campoProducto };
        }
        if (!elegido) {
            return {
                error: aviso(retornables.length
                    ? 'elige el producto de la lista: solo se aceptan productos registrados como retornables.'
                    : 'no se pudo cargar la lista de productos. Revisa tu conexión y vuelve a abrir Garantías.'),
                campo: campoProducto
            };
        }
        if (items.some(item => item.productoId === elegido.id)) {
            return { error: aviso(`"${elegido.nombre}" ya está en otra línea: suma las cantidades en una sola.`), campo: campoProducto };
        }
        if (!Number.isInteger(cajas) || cajas < 0 || !Number.isInteger(sueltas) || sueltas < 0) {
            return { error: aviso('las cajas y botellas deben ser números enteros, sin negativos.'), campo: campoCantidad };
        }
        if (total < 1) {
            return {
                error: aviso(porCaja > 1 ? 'indica al menos una caja o una botella.' : 'la cantidad debe ser mayor que cero.'),
                campo: campoCantidad
            };
        }
        if (!Number.isFinite(monto) || monto < 0) {
            return {
                error: aviso(campoMonto.value.trim()
                    ? 'escribe el monto como 150 o 150,50 (hasta 2 decimales).'
                    : 'escribe el monto de garantía. Si no se cobra nada, escribe 0.'),
                campo: campoMonto
            };
        }

        items.push({
            detalleId: linea.dataset.detalle || null,
            producto: elegido.nombre,
            productoId: elegido.id,
            imagen: elegido.imagen,
            unidadesPaquete: porCaja,
            cantidad: total,
            monto
        });
    }

    return { items };
}

document.addEventListener('click', evento => {
    const agregar = evento.target.closest('.agregar-producto');
    if (agregar) {
        const lista = document.getElementById(agregar.dataset.lista);
        if (lista.querySelectorAll('.linea-producto').length >= MAX_PRODUCTOS) return;
        agregarLineaProducto(lista).querySelector('.lp-producto').focus();
        return;
    }
    const quitar = evento.target.closest('.quitar-producto');
    if (quitar) {
        const lista = quitar.closest('.lista-productos');
        const linea = quitar.closest('.linea-producto');
        const vecina = linea.previousElementSibling || linea.nextElementSibling;
        linea.remove();
        actualizarListaProductos(lista);
        vecina?.querySelector('.lp-producto').focus();
    }
});

document.addEventListener('input', evento => {
    const linea = evento.target.closest('.linea-producto');
    if (!linea) return;
    actualizarLinea(linea);
    actualizarListaProductos(linea.closest('.lista-productos'));
});

// Lista guardada al instante (sirve con mala señal) y actualizada en segundo plano
async function cargarRetornables() {
    try {
        const guardados = JSON.parse(localStorage.getItem(CLAVE_RETORNABLES));
        if (Array.isArray(guardados)) {
            retornables = guardados;
            pintarRetornables();
        }
    } catch (error) { /* sin copia guardada */ }

    try {
        retornables = await Datos.productosRetornables();
        pintarRetornables();
        document.querySelectorAll('.linea-producto').forEach(actualizarLinea);
        try { localStorage.setItem(CLAVE_RETORNABLES, JSON.stringify(retornables)); } catch (error) { /* sin espacio */ }
    } catch (error) {
        console.error('No se pudieron cargar los productos retornables:', error);
    }
}

formGarantia.addEventListener('reset', () => setTimeout(() => {
    ponerLineas(listaProductosGarantia, []);
    ponerTelefonos(listaTelefonosGarantia, '');
}, 0));

cargarRetornables();
ponerLineas(listaProductosGarantia, []);

// -----------------------------------------------------------------------------
// Registro
// -----------------------------------------------------------------------------

formGarantia.addEventListener('submit', async evento => {
    evento.preventDefault();
    limpiarMensaje();

    if (registrandoGarantia) return;

    const garante = inputGarante.value.trim();
    const telefonos = leerTelefonos(listaTelefonosGarantia);
    const celular = telefonos.texto || '';
    const lineas = leerLineas(listaProductosGarantia);

    if (lineas.error) {
        mostrarMensaje(lineas.error);
        lineas.campo?.focus();
        return;
    }

    if (!garante || !celular) {
        mostrarMensaje(telefonos.error || 'Completa el garante y al menos un número de celular.');
        return;
    }

    if (telefonos.error) {
        mostrarMensaje(telefonos.error);
        return;
    }

    if (navigator.onLine === false) {
        mostrarMensaje('No hay conexión a internet. Tus datos siguen en el formulario: intenta de nuevo cuando vuelva la conexión.');
        return;
    }

    // Si el intento anterior quedó sin confirmar y los datos no cambiaron,
    // se reutiliza el mismo código (y se verifica antes de enviar).
    const { items } = lineas;
    const firma = JSON.stringify({ garante, celular, items: items.map(i => [i.productoId, i.cantidad, i.monto]) });
    const reutilizaEnvio = envioPendiente !== null && envioPendiente.firma === firma;
    const codigoGarantia = reutilizaEnvio ? envioPendiente.codigo : generarCodigoGarantia();
    const nombres = items.map(item => item.producto).join(', ');

    const datos = {
        tipo: 'garantia',
        codigoGarantia,
        garante,
        celular,
        items
    };

    registrandoGarantia = true;
    btnRegistrarGarantia.disabled = true;
    btnRegistrarGarantia.innerHTML =
        '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Registrando...';

    try {
        const { recuperado } = await registrarGarantiaConReintentos(datos, {
            verificarPrimero: reutilizaEnvio,
            alReintentar: intento => {
                btnRegistrarGarantia.innerHTML =
                    `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Reintentando (${intento}/${MAX_INTENTOS_ESCRITURA})...`;
                mostrarMensaje(
                    'La conexión está lenta o inestable. Reintentando sin duplicar el registro…',
                    'info'
                );
            }
        });

        envioPendiente = null;
        limpiarMensaje();

        formGarantia.reset();

        agregarGarantiaLocal(datos);
        const registrada = buscarGrupo(codigoGarantia);
        notaPendiente = registrada ? notaDesdeRegistro(registrada) : null;

        mostrarResultado(
            'Garantía registrada',
            recuperado
                ? `La garantía de "${nombres}" ya estaba guardada en el servidor. Código: ${codigoGarantia}.`
                : `Se registró correctamente la garantía de "${nombres}". Código: ${codigoGarantia}.`,
            'exito'
        );

        recargarPaginaAlCerrar = true;
    } catch (error) {
        console.error('Error al registrar garantía:', error);

        if (error instanceof ErrorServidor) {
            envioPendiente = null;
            mostrarMensaje(error.message || 'No se pudo registrar la garantía.');
        } else {
            // Puede que el servidor sí lo haya guardado: se recuerda el código.
            envioPendiente = { codigo: codigoGarantia, firma };
            mostrarMensaje(
                `${textoErrorConexion(error)} No se pudo confirmar el registro. ` +
                'Tus datos siguen en el formulario: pulsa "Registrar garantía" otra vez ' +
                '(primero se comprobará si ya se guardó, para no duplicarlo).'
            );
        }
    } finally {
        registrandoGarantia = false;
        btnRegistrarGarantia.disabled = false;
        btnRegistrarGarantia.innerHTML = `${icono('garantia')} Registrar garantía`;
    }
});

window.addEventListener('online', () => {
    if (envioPendiente && !registrandoGarantia) {
        mostrarMensaje(
            'La conexión volvió. Pulsa "Registrar garantía" para confirmar el registro pendiente.',
            'info'
        );
    }
});

// -----------------------------------------------------------------------------
// Devolución de garantía
// -----------------------------------------------------------------------------

// Devolución total o parcial: por cada producto se pregunta cuántos envases trae
// (por defecto, todo lo que falta) y se muestra cuánto dinero hay que devolver.
const dvLineas = document.getElementById('dvLineas');
const dvResumen = document.getElementById('dvResumen');
const dvError = document.getElementById('dvError');
let devolucion = null;   // { codigo, grupo, lineas: [línea + { tamano, elemento }] }

// Mismo criterio que la tarjeta: las garantías nuevas cuentan botellas (y cuántas trae
// una caja); las antiguas se registraron contando cajas o unidades.
function textoCantidad(d, n) {
    return cantidadGarantia(n, d.registro, d.porCajaProducto).texto;
}

const tamanoCaja = l => l.registro !== null ? (Number(l.registro) || 1) : 1;

function bloqueDevolucion(l, varios) {
    const bloque = document.createElement('div');
    bloque.className = 'dv-linea';
    const etiquetaUnidades = l.registro === null
        ? (l.porCajaProducto > 1 ? 'Cajas' : 'Unidades')
        : (l.tamano > 1 ? 'Botellas sueltas' : 'Unidades');
    const de = varios ? ` de ${escaparHTML(l.producto)}` : '';
    bloque.innerHTML = `
        ${varios ? `<p class="dv-linea-titulo"><strong>${escaparHTML(l.producto)}</strong>
            <span>Falta ${escaparHTML(textoCantidad(l, l.pendiente))}</span></p>` : ''}
        <div class="dv-fila">
            ${l.tamano > 1 ? `<label class="dv-campo">
                <span>Cajas</span>
                <input type="number" class="dv-cajas" min="0" step="1" inputmode="numeric" aria-label="Cajas${de}">
            </label>` : ''}
            <label class="dv-campo">
                <span>${etiquetaUnidades}</span>
                <input type="number" class="dv-unidades" min="0" step="1" inputmode="numeric" aria-label="${etiquetaUnidades}${de}">
            </label>
        </div>`;
    return bloque;
}

function totalDevolucionLinea(l) {
    const cajas = l.tamano > 1 ? Number(l.elemento.querySelector('.dv-cajas').value || 0) : 0;
    const sueltas = Number(l.elemento.querySelector('.dv-unidades').value || 0);
    return { cajas, sueltas, total: cajas * l.tamano + sueltas };
}

function fijarDevolucionLinea(l, total) {
    const cajas = l.tamano > 1 ? Math.floor(total / l.tamano) : 0;
    if (l.tamano > 1) l.elemento.querySelector('.dv-cajas').value = cajas;
    l.elemento.querySelector('.dv-unidades').value = total - cajas * l.tamano;
}

// Dinero a devolver: proporcional; si devuelve todo lo que falta, exactamente el resto
function montoADevolver(l, total) {
    if (!total) return 0;
    if (total === l.pendiente) return Math.max(Math.round((l.monto - l.montoDevuelto) * 100) / 100, 0);
    return Math.round((l.monto * total / l.cantidad) * 100) / 100;
}

function partesDevolucion() {
    return devolucion.lineas.map(l => ({ l, total: totalDevolucionLinea(l).total }));
}

function validarDevolucion() {
    const varios = devolucion.lineas.length > 1;
    let alguno = false;
    for (const l of devolucion.lineas) {
        const aviso = texto => varios ? `${l.producto}: ${texto}` : texto.charAt(0).toUpperCase() + texto.slice(1);
        const { cajas, sueltas, total } = totalDevolucionLinea(l);
        if (!Number.isInteger(cajas) || cajas < 0 || !Number.isInteger(sueltas) || sueltas < 0) {
            return aviso('escribe números enteros, sin negativos.');
        }
        if (total > l.pendiente) return aviso(`solo falta devolver ${textoCantidad(l, l.pendiente)}.`);
        if (total > 0) alguno = true;
    }
    return alguno ? '' : 'Indica cuántos envases devuelve.';
}

function actualizarDevolucion() {
    const error = validarDevolucion();
    dvError.textContent = error;
    dvError.hidden = !error;
    btnConfirmarDevolucion.disabled = Boolean(error);
    if (error) {
        dvResumen.innerHTML = '';
        return;
    }

    const partes = partesDevolucion();
    const varios = partes.length > 1;
    const devuelve = partes.filter(p => p.total > 0);
    const quedan = partes.filter(p => p.l.pendiente - p.total > 0);
    const dinero = partes.reduce((suma, p) => suma + montoADevolver(p.l, p.total), 0);
    const [unica] = partes;

    dvResumen.innerHTML = `
        <div><span>Devuelve</span><strong>${varios
            ? escaparHTML(plural(devuelve.length, 'producto', 'productos'))
            : escaparHTML(textoCantidad(unica.l, unica.total))}</strong></div>
        <div><span>Queda pendiente</span><strong>${!quedan.length ? 'Nada' : varios
            ? escaparHTML(plural(quedan.length, 'producto', 'productos'))
            : escaparHTML(textoCantidad(unica.l, unica.l.pendiente - unica.total))}</strong></div>
        ${devolucion.grupo.monto > 0 ? `<div class="dv-dinero"><span>Dinero a devolver</span><strong>${formatearMonto(dinero)}</strong></div>` : ''}`;
    btnConfirmarDevolucion.innerHTML = quedan.length
        ? `${icono('partes')} Devolver una parte`
        : `${icono('devolver')} Confirmar devolución`;
}

function mostrarConfirmacionDevolucion(codigo, boton) {
    const grupo = buscarGrupo(codigo);
    if (!grupo) return;
    const pendientes = grupo.lineas.filter(l => l.pendiente > 0).map(l => ({ ...l, tamano: tamanoCaja(l) }));
    if (!pendientes.length) return;
    const varios = pendientes.length > 1;

    dvLineas.innerHTML = '';
    pendientes.forEach(l => {
        l.elemento = bloqueDevolucion(l, varios);
        dvLineas.appendChild(l.elemento);
        fijarDevolucionLinea(l, l.pendiente);
    });

    devolucion = { codigo, grupo, lineas: pendientes };
    garantiaPendienteDevolucion = { codigo };
    botonDevolucionPendiente = boton;

    const garante = grupo.garante || 'Sin garante';
    tituloConfirmacion.textContent = 'Registrar devolución';
    mensajeConfirmacion.textContent = varios
        ? `${plural(grupo.lineas.length, 'producto', 'productos')} · ${garante}. ¿Cuánto trae ahora de cada uno?`
        : `${pendientes[0].producto} · ${garante}. Falta devolver ${textoCantidad(pendientes[0], pendientes[0].pendiente)}. ¿Cuánto trae ahora?`;
    actualizarDevolucion();
    modalConfirmacion.show();
}

dvLineas.addEventListener('input', actualizarDevolucion);
document.getElementById('dvTodo').addEventListener('click', () => {
    if (!devolucion) return;
    devolucion.lineas.forEach(l => fijarDevolucionLinea(l, l.pendiente));
    actualizarDevolucion();
});
elementoModalConfirmacion.addEventListener('shown.bs.modal', () => {
    dvLineas.querySelector('input')?.focus();
});

listaGarantias.addEventListener('click', evento => {
    const boton = evento.target.closest('.btn-devolver');
    if (!boton) return;

    mostrarConfirmacionDevolucion(boton.dataset.codigo, boton);
});

btnConfirmarDevolucion.addEventListener('click', async () => {
    if (!devolucion || btnConfirmarDevolucion.disabled || validarDevolucion()) return;

    const datosDevolucion = devolucion;
    const { codigo, grupo } = datosDevolucion;
    const partes = partesDevolucion();
    const dinero = partes.reduce((suma, p) => suma + montoADevolver(p.l, p.total), 0);
    const quedan = partes.filter(p => p.l.pendiente - p.total > 0);
    const nombre = grupo.lineas.length === 1 ? grupo.lineas[0].producto : plural(grupo.lineas.length, 'producto', 'productos');

    btnConfirmarDevolucion.disabled = true;
    btnConfirmarDevolucion.innerHTML =
        '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';

    if (botonDevolucionPendiente) {
        botonDevolucionPendiente.disabled = true;
    }

    try {
        // Se envía lo que falta según la app: si la devolución ya se registró en un
        // intento anterior (señal débil), el servidor no la repite.
        const resultado = await enviarPostConReintentos({
            tipo: 'devolverItems',
            codigoGarantia: codigo,
            unaLinea: grupo.lineas.length === 1,
            items: partes.map(p => ({ detalle_id: p.l.detalleId, cantidad: p.total, pendiente: p.l.pendiente }))
        }, intento => {
            btnConfirmarDevolucion.innerHTML =
                `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Reintentando (${intento}/${MAX_INTENTOS_ESCRITURA})...`;
        });

        if (!resultado.existente) {
            partes.forEach(p => {
                if (!p.total) return;
                p.l.fila.Devuelto = (Number(p.l.fila.Devuelto) || 0) + p.total;
                p.l.fila.MontoDevuelto = (Number(p.l.fila.MontoDevuelto) || 0) + montoADevolver(p.l, p.total);
            });
            if (!quedan.length) {
                garantias.filter(fila => codigoDe(fila) === codigo).forEach(fila => {
                    fila.Estado = 'Devuelto';
                    if ('estado' in fila) fila.estado = 'Devuelto';
                });
            }
        }
        actualizarContadores();
        renderizarGarantias();

        const devolverDinero = grupo.monto > 0
            ? ` Devuelve ${formatearMonto(resultado.monto_devuelto ?? dinero)} al garante.` : '';
        const [unica] = partes;
        mostrarResultadoTrasCerrarConfirmacion(
            resultado.existente ? 'Ya estaba registrada' : (quedan.length ? 'Devolución parcial registrada' : 'Devolución registrada'),
            resultado.existente
                ? `Esta devolución de "${nombre}" ya se había registrado. La lista se actualizará.`
                : !quedan.length
                    ? `La garantía de "${nombre}" quedó devuelta por completo.${devolverDinero}`
                    : partes.length === 1
                        ? `Se registró la devolución de ${textoCantidad(unica.l, unica.total)} de "${unica.l.producto}". Falta devolver ${textoCantidad(unica.l, unica.l.pendiente - unica.total)}.${devolverDinero}`
                        : `Se registró la devolución. Aún faltan envases de ${plural(quedan.length, 'producto', 'productos')}.${devolverDinero}`,
            'exito'
        );

        recargarPaginaAlCerrar = true;
    } catch (error) {
        console.error('Error al registrar la devolución:', error);

        mostrarResultadoTrasCerrarConfirmacion(
            'No se pudo registrar',
            error instanceof ErrorServidor
                ? error.message
                : `${textoErrorConexion(error)} La garantía sigue igual: intenta de nuevo.`,
            'error'
        );
    } finally {
        btnConfirmarDevolucion.disabled = false;
        btnConfirmarDevolucion.innerHTML = `${icono('devolver')} Confirmar devolución`;

        if (botonDevolucionPendiente) {
            botonDevolucionPendiente.disabled = false;
        }
    }
});

btnVerNotaGarantia.addEventListener('click', () => {
    if (!notaPendiente) return;
    recargarPaginaAlCerrar = false;
    abrirNotaGarantia(notaPendiente);
});

// Reabrir la nota desde la tarjeta de una garantía pendiente
document.addEventListener('click', evento => {
    const boton = evento.target.closest('.btn-nota-garantia');
    if (!boton) return;
    const grupo = buscarGrupo(boton.dataset.nota);
    if (grupo) abrirNotaGarantia(notaDesdeRegistro(grupo));
});

// Acciones de la pantalla vacía
listaGarantias.addEventListener('click', evento => {
    const boton = evento.target.closest('[data-vacio]');
    if (!boton) return;
    if (boton.dataset.vacio === 'limpiar') {
        inputBuscarGarantia.value = '';
        renderizarGarantias();
        inputBuscarGarantia.focus();
    } else {
        formGarantia.scrollIntoView({ behavior: 'smooth', block: 'start' });
        listaProductosGarantia.querySelector('.lp-producto')?.focus({ preventScroll: true });
    }
});

// Al cerrar el resultado de un registro o devolución exitosos, se actualiza la página.
elementoModalResultado.addEventListener('hidden.bs.modal', () => {
    notaPendiente = null;
    if (recargarPaginaAlCerrar) {
        recargarPaginaAlCerrar = false;
        window.location.reload();
    }
});

elementoModalConfirmacion.addEventListener('hidden.bs.modal', () => {
    garantiaPendienteDevolucion = null;
    botonDevolucionPendiente = null;
    devolucion = null;
});

// -----------------------------------------------------------------------------
// Búsqueda, filtros y navegación
// -----------------------------------------------------------------------------

inputBuscarGarantia.addEventListener('input', renderizarGarantias);

btnLimpiarBusqueda.addEventListener('click', () => {
    inputBuscarGarantia.value = '';
    renderizarGarantias();
    inputBuscarGarantia.focus();
});

// -----------------------------------------------------------------------------
// Editar una garantía pendiente (solo administrador)
// -----------------------------------------------------------------------------

const dialogoEditar = document.getElementById('dialogoEditarGarantia');
const formEditar = document.getElementById('formEditarGarantia');
const eGarante = document.getElementById('eGarante');
const listaProductosEditar = document.getElementById('productosEditar');
const eError = document.getElementById('eError');
const btnGuardarEdicion = document.getElementById('btnGuardarEdicion');
let grupoEnEdicion = null;
let guardandoEdicion = false;

function abrirEdicion(codigo) {
    const grupo = buscarGrupo(codigo);
    if (!grupo) return;

    grupoEnEdicion = grupo;
    document.getElementById('codigoEditarGarantia').textContent = `Código ${codigo}`;
    eGarante.value = grupo.garante;
    ponerTelefonos(listaTelefonosEditar, grupo.celular);
    ponerLineas(listaProductosEditar, grupo.lineas.map(l => ({
        detalleId: l.detalleId,
        producto: l.producto,
        monto: l.monto,
        // Total en botellas: las garantías antiguas (sin dato guardado) se contaron en cajas
        botellas: l.registro !== null ? l.cantidad : (l.porCajaProducto > 1 ? l.cantidad * l.porCajaProducto : l.cantidad)
    })));

    eError.hidden = true;
    dialogoEditar.showModal();
}

function errorEdicion(texto) {
    eError.textContent = texto;
    eError.hidden = false;
}

async function guardarEdicion(evento) {
    evento.preventDefault();
    if (guardandoEdicion || !grupoEnEdicion) return;

    const garante = eGarante.value.trim();
    if (!garante) return errorEdicion('Escribe el nombre del garante.');
    const telefonos = leerTelefonos(listaTelefonosEditar);
    if (telefonos.error) return errorEdicion(telefonos.error);
    const lineas = leerLineas(listaProductosEditar);
    if (lineas.error) {
        lineas.campo?.focus();
        return errorEdicion(lineas.error);
    }

    const { codigo } = grupoEnEdicion;
    guardandoEdicion = true;
    btnGuardarEdicion.disabled = true;
    btnGuardarEdicion.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';

    try {
        if (grupoEnEdicion.lineas.every(l => l.detalleId)) {
            await Datos.editarGarantiaItems(codigo, {
                garante,
                celular: telefonos.texto,
                items: lineas.items.map(item => ({
                    detalle_id: item.detalleId,
                    producto_id: item.productoId,
                    cantidad: item.cantidad,
                    monto: item.monto
                }))
            });
        } else if (grupoEnEdicion.lineas.length === 1 && lineas.items.length === 1) {
            // Base sin db/garantias_varios_productos.sql: edición de un solo producto
            const [item] = lineas.items;
            await Datos.editarGarantia(codigo, {
                producto_id: item.productoId,
                garante,
                celular: telefonos.texto,
                cantidad: item.cantidad,
                monto: item.monto
            });
        } else {
            throw new Datos.ErrorDatos('Para guardar varios productos falta ejecutar db/garantias_varios_productos.sql en Supabase.');
        }
        dialogoEditar.close();
        mostrarResultado('Garantía actualizada', `Se guardaron los cambios de la garantía ${codigo}.`, 'exito');
        recargarPaginaAlCerrar = true;
    } catch (error) {
        console.error('Error al editar la garantía:', error);
        errorEdicion(error instanceof Datos.ErrorDatos ? error.message : `${textoErrorConexion(error)} Los cambios no se guardaron.`);
    } finally {
        guardandoEdicion = false;
        btnGuardarEdicion.disabled = false;
        btnGuardarEdicion.innerHTML = `${icono('guardar')} Guardar cambios`;
    }
}

listaGarantias.addEventListener('click', evento => {
    const boton = evento.target.closest('[data-editar]');
    if (boton) abrirEdicion(boton.dataset.editar);
});

formEditar.addEventListener('submit', guardarEdicion);
dialogoEditar.addEventListener('click', evento => {
    if (evento.target.closest('[data-cerrar]') && !guardandoEdicion) dialogoEditar.close();
});
dialogoEditar.addEventListener('cancel', evento => {
    if (guardandoEdicion) evento.preventDefault();
});

Datos.esAdmin().then(admin => {
    esAdminGarantias = admin;
    if (admin && garantias.length) renderizarGarantias();
}).catch(() => { /* sin permiso o sin red: no se muestra "Editar" */ });

// Inicializar vista (el script está al final del body: el DOM ya está listo).
cargarGarantias();