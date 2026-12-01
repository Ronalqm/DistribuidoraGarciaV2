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
const inputProducto = document.getElementById('inputProducto');
const inputGarante = document.getElementById('inputGarante');
const inputCelular = document.getElementById('inputCelular');
const inputCantidad = document.getElementById('inputCantidad');   // unidades sueltas
const inputCajas = document.getElementById('inputCajas');
const campoCajas = document.getElementById('campoCajas');
const etiquetaCajas = document.getElementById('etiquetaCajas');
const etiquetaUnidades = document.getElementById('etiquetaUnidades');
const totalUnidades = document.getElementById('totalUnidades');
const inputMonto = document.getElementById('inputMonto');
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

function obtenerEstado(garantia) {
    const estado = String(obtenerCampo(garantia, 'Estado', 'estado') || 'Pendiente');
    return estado.trim().toLowerCase() === 'devuelto' ? 'Devuelto' : 'Pendiente';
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
        } else if (datos.tipo === 'devolverParcial') {
            resultado = await Datos.devolverGarantiaParcial(datos.codigoGarantia, datos.cantidad, datos.pendiente);
            // Sin db/garantias.sql actualizado: la devolución completa sigue funcionando
            if (resultado?.faltaSql && datos.cantidad === datos.pendiente) {
                resultado = await Datos.devolverGarantia(datos.codigoGarantia);
            }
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
    const pendientes = garantias.filter(g => obtenerEstado(g) === 'Pendiente');
    const total = pendientes.reduce((suma, g) =>
        suma + Math.max((Number(obtenerCampo(g, 'Monto garantía', 'monto')) || 0) - (Number(g.MontoDevuelto) || 0), 0), 0);

    contadorGarantias.textContent = pendientes.length;
    montoRetenido.textContent = pendientes.length ? `${formatearMonto(total)} en garantía` : '';
}

function renderizarGarantias() {
    const busqueda = normalizarTexto(inputBuscarGarantia.value);

    const filtradas = garantias.filter(garantia => {
        // Solo pendientes: una devuelta desaparece de la lista al marcarla
        if (obtenerEstado(garantia) !== 'Pendiente') return false;

        if (!busqueda) return true;

        const campos = [
            obtenerCampo(garantia, 'Código garantía', 'codigoGarantia', 'codigo'),
            obtenerCampo(garantia, 'Producto', 'producto'),
            obtenerCampo(garantia, 'Garante', 'garante'),
            obtenerCampo(garantia, 'Celular', 'celular', 'Número de celular', 'numeroCelular'),
            obtenerCampo(garantia, 'Fecha', 'fecha'),
            obtenerCampo(garantia, 'Cantidad', 'cantidad'),
            obtenerCampo(garantia, 'Monto garantía', 'monto', 'Monto', 'montoGarantia')
        ];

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

function crearTarjetaGarantia(garantia) {
    const codigo = obtenerCampo(garantia, 'Código garantía', 'codigoGarantia', 'codigo');
    const producto = obtenerCampo(garantia, 'Producto', 'producto') || 'Sin producto';
    const garante = obtenerCampo(garantia, 'Garante', 'garante') || 'Sin garante';
    const celular = String(obtenerCampo(garantia, 'Celular', 'celular', 'Número de celular', 'numeroCelular') || '');
    const fecha = obtenerCampo(garantia, 'Fecha', 'fecha');
    const cantidad = Number(obtenerCampo(garantia, 'Cantidad', 'cantidad')) || 0;
    const monto = obtenerCampo(garantia, 'Monto garantía', 'monto', 'Monto', 'montoGarantia') || 0;
    const porCaja = Number(obtenerCampo(garantia, 'UnidadesPaquete')) || 1;
    const porCajaRegistro = garantia.UnidadesCajaRegistro ?? null;
    const imagen = obtenerCampo(garantia, 'Imagen') || producto;

    const devuelto = Number(garantia.Devuelto) || 0;
    const montoDevuelto = Number(garantia.MontoDevuelto) || 0;
    const pendiente = Math.max(cantidad - devuelto, 0);
    const parcial = devuelto > 0 && pendiente > 0;
    const { texto: detalleTotal, detalle: subdetalleTotal } = cantidadGarantia(cantidad, porCajaRegistro, porCaja);
    // Con devoluciones parciales se muestra lo que falta devolver
    const detalle = parcial ? `Faltan ${cantidadGarantia(pendiente, porCajaRegistro, porCaja).texto}` : detalleTotal;
    const subdetalle = parcial
        ? `Devolvió ${cantidadGarantia(devuelto, porCajaRegistro, porCaja).texto} de ${detalleTotal}`
        : subdetalleTotal;
    const montoMostrado = parcial ? Math.max(Number(monto) - montoDevuelto, 0) : monto;
    const tiempo = antiguedad(fecha);
    const whatsapp = numeroWhatsapp(celular);

    return `
        <article class="tarjeta-garantia">
            <div class="tg-cabecera">
                <div class="tg-foto">
                    <img src="${escaparHTML(rutaImagenProducto(imagen))}" alt="" loading="lazy"
                         onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                    <i class="bi bi-box-seam" aria-hidden="true"></i>
                </div>
                <div class="tg-titulo">
                    <h4>${escaparHTML(producto)}</h4>
                    <p class="tg-cantidad">${escaparHTML(detalle)}</p>
                    ${subdetalle ? `<p class="${parcial ? 'tg-parcial' : 'tg-sub'}">${escaparHTML(subdetalle)}</p>` : ''}
                </div>
                <div class="tg-monto">
                    <span>${parcial ? 'Por devolver' : 'Garantía'}</span>
                    <strong>${formatearMonto(montoMostrado)}</strong>
                    ${parcial ? `<small>de ${formatearMonto(monto)}</small>` : ''}
                </div>
            </div>

            <div class="tg-datos">
                <div class="tg-dato">
                    <span><i class="bi bi-person"></i> Garante</span>
                    <strong>${escaparHTML(garante)}</strong>
                </div>
                <div class="tg-dato">
                    <span><i class="bi bi-whatsapp"></i> WhatsApp</span>
                    ${whatsapp ? `<a class="tg-whatsapp" href="https://wa.me/${escaparHTML(whatsapp)}" target="_blank" rel="noopener"
                        aria-label="Escribir o llamar por WhatsApp al ${escaparHTML(celular)}">${escaparHTML(celular)} <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>` : '<strong>No registrado</strong>'}
                </div>
            </div>

            ${parcial ? `
            <div class="avance" role="img" aria-label="Devuelto ${devuelto} de ${cantidad}">
                <div class="avance-barra">
                    <span class="devuelto" style="width: ${(devuelto / cantidad * 100).toFixed(1)}%"></span>
                    <span class="falta" style="width: ${(pendiente / cantidad * 100).toFixed(1)}%"></span>
                </div>
                <p class="avance-leyenda">
                    <span class="devuelto"><i></i> Devuelto <strong>${escaparHTML(cantidadGarantia(devuelto, porCajaRegistro, porCaja).texto)}</strong></span>
                    <span class="falta"><i></i> Falta <strong>${escaparHTML(cantidadGarantia(pendiente, porCajaRegistro, porCaja).texto)}</strong></span>
                </p>
            </div>` : ''}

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

            <div class="${esAdminGarantias && !devuelto ? 'tg-acciones' : ''}">
                ${esAdminGarantias && !devuelto ? `
                    <button type="button" class="boton boton-info btn-editar-garantia" data-editar="${escaparHTML(codigo)}">
                        ${icono('editar')} Editar
                    </button>` : ''}
                <button type="button" class="boton boton-principal btn-devolver"
                        data-codigo="${escaparHTML(codigo)}"
                        data-producto="${escaparHTML(producto)}">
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

function notaDesdeRegistro(garantia) {
    const cantidad = Number(obtenerCampo(garantia, 'Cantidad', 'cantidad')) || 0;
    const porCaja = Number(obtenerCampo(garantia, 'UnidadesPaquete')) || 1;
    const porCajaRegistro = garantia.UnidadesCajaRegistro ?? null;
    return {
        codigo: obtenerCampo(garantia, 'Código garantía', 'codigoGarantia', 'codigo'),
        fecha: formatearFecha(obtenerCampo(garantia, 'Fecha', 'fecha')),
        producto: obtenerCampo(garantia, 'Producto', 'producto') || '',
        cantidadTexto: cantidadGarantia(cantidad, porCajaRegistro, porCaja).texto,
        garante: obtenerCampo(garantia, 'Garante', 'garante') || '',
        celular: String(obtenerCampo(garantia, 'Celular', 'celular') || ''),
        monto: Number(obtenerCampo(garantia, 'Monto garantía', 'monto', 'Monto', 'montoGarantia')) || 0
    };
}

// Muestra la garantía recién registrada sin esperar a recargar toda la lista
// (con mala conexión esa recarga puede tardar o fallar).
function agregarGarantiaLocal(datos) {
    const yaExiste = garantias.some(
        g => String(obtenerCampo(g, 'Código garantía', 'codigoGarantia', 'codigo')) === datos.codigoGarantia
    );
    if (yaExiste) return;

    garantias.unshift({
        'Código garantía': datos.codigoGarantia,
        'Producto': datos.producto,
        'Garante': datos.garante,
        'Celular': datos.celular,
        'Cantidad': datos.cantidad,
        'Monto garantía': datos.monto,
        'UnidadesPaquete': datos.unidadesPaquete,
        'UnidadesCajaRegistro': datos.unidadesPaquete,
        'Imagen': datos.imagen,
        'Fecha': new Date().toISOString(),
        'Estado': 'Pendiente'
    });

    actualizarContadores();
    renderizarGarantias();
}

// -----------------------------------------------------------------------------
// Productos retornables: autocompletado del campo Producto
// -----------------------------------------------------------------------------

const CLAVE_RETORNABLES = 'garantias_retornables';
const listaRetornables = document.getElementById('listaRetornables');
const ayudaProducto = document.getElementById('ayudaProducto');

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

function productoElegido() {
    return buscarRetornable(inputProducto.value);
}

// Unidades por paquete del producto elegido = botellas por caja (1 = no se presta por caja)
function unidadesPorCaja() {
    const elegido = productoElegido();
    return elegido ? Number(elegido.unidadesPaquete) || 1 : 1;
}

function totalUnidadesFormulario() {
    const porCaja = unidadesPorCaja();
    const cajas = porCaja > 1 ? Number(inputCajas.value || 0) : 0;
    const sueltas = Number(inputCantidad.value || 0);
    return { porCaja, cajas, sueltas, total: cajas * porCaja + sueltas };
}

function actualizarCantidad() {
    const { porCaja, cajas, sueltas, total } = totalUnidadesFormulario();
    const porCajas = porCaja > 1;

    campoCajas.hidden = !porCajas;
    etiquetaCajas.textContent = porCajas ? `Cajas (de ${porCaja} botellas)` : 'Cajas';
    etiquetaUnidades.textContent = porCajas ? 'Botellas sueltas' : 'Unidades';

    const valido = Number.isInteger(cajas) && cajas >= 0 && Number.isInteger(sueltas) && sueltas >= 0;
    totalUnidades.textContent = porCajas && valido && cajas > 0
        ? `Total: ${plural(total, 'botella', 'botellas')} (${describirCantidad(total, porCaja)})`
        : '';
}

inputCajas.addEventListener('input', actualizarCantidad);
inputCantidad.addEventListener('input', actualizarCantidad);

function actualizarProductoElegido() {
    const elegido = productoElegido();

    const texto = inputProducto.value.trim();

    ayudaProducto.textContent = !texto
        ? 'Elige un producto retornable de la lista.'
        : elegido
            ? 'Producto registrado.'
            : 'No está registrado: elige uno de la lista.';
    ayudaProducto.classList.toggle('ayuda-error', Boolean(texto) && !elegido);
    actualizarCantidad();
}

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
        actualizarProductoElegido();
        try { localStorage.setItem(CLAVE_RETORNABLES, JSON.stringify(retornables)); } catch (error) { /* sin espacio */ }
    } catch (error) {
        console.error('No se pudieron cargar los productos retornables:', error);
    }
}

inputProducto.addEventListener('input', actualizarProductoElegido);
formGarantia.addEventListener('reset', () => setTimeout(actualizarProductoElegido, 0));

cargarRetornables();

// -----------------------------------------------------------------------------
// Registro
// -----------------------------------------------------------------------------

formGarantia.addEventListener('submit', async evento => {
    evento.preventDefault();
    limpiarMensaje();

    if (registrandoGarantia) return;

    const producto = inputProducto.value.trim();
    const garante = inputGarante.value.trim();
    const celular = inputCelular.value.trim();
    const { porCaja, cajas, sueltas, total: cantidad } = totalUnidadesFormulario();
    const monto = leerMonto(inputMonto.value);

    if (!producto || !garante || !celular) {
        mostrarMensaje('Completa el producto, el garante y el número de celular.');
        return;
    }

    if (!Number.isInteger(cajas) || cajas < 0 || !Number.isInteger(sueltas) || sueltas < 0) {
        mostrarMensaje('Las cajas y botellas deben ser números enteros, sin negativos.');
        (porCaja > 1 ? inputCajas : inputCantidad).focus();
        return;
    }

    if (cantidad < 1) {
        mostrarMensaje(porCaja > 1 ? 'Indica al menos una caja o una botella.' : 'La cantidad debe ser mayor que cero.');
        (porCaja > 1 ? inputCajas : inputCantidad).focus();
        return;
    }

    if (!Number.isFinite(monto) || monto < 0) {
        mostrarMensaje(inputMonto.value.trim()
            ? 'Escribe el monto como 150 o 150,50 (hasta 2 decimales).'
            : 'Escribe el monto de garantía. Si no se cobra nada, escribe 0.');
        inputMonto.focus();
        return;
    }

    if (navigator.onLine === false) {
        mostrarMensaje('No hay conexión a internet. Tus datos siguen en el formulario: intenta de nuevo cuando vuelva la conexión.');
        return;
    }

    // Si el intento anterior quedó sin confirmar y los datos no cambiaron,
    // se reutiliza el mismo código (y se verifica antes de enviar).
    // Solo productos registrados; el monto lo escribe la persona en cada garantía
    const elegido = productoElegido();
    if (!elegido) {
        mostrarMensaje(retornables.length
            ? 'Elige el producto de la lista: solo se aceptan productos registrados como retornables.'
            : 'No se pudo cargar la lista de productos. Revisa tu conexión y vuelve a abrir Garantías.');
        inputProducto.focus();
        return;
    }
    const productoId = elegido.id;
    const firma = JSON.stringify({ producto, productoId, garante, celular, cantidad, monto });
    const reutilizaEnvio = envioPendiente !== null && envioPendiente.firma === firma;
    const codigoGarantia = reutilizaEnvio ? envioPendiente.codigo : generarCodigoGarantia();

    const datos = {
        tipo: 'garantia',
        codigoGarantia,
        producto: elegido.nombre,
        productoId,
        unidadesPaquete: porCaja,
        imagen: elegido.imagen,
        garante,
        celular,
        cantidad,
        monto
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
        inputCantidad.value = 1;
        inputCajas.value = 0;

        agregarGarantiaLocal(datos);
        const registrada = garantias.find(
            g => String(obtenerCampo(g, 'Código garantía', 'codigoGarantia', 'codigo')) === codigoGarantia
        );
        notaPendiente = registrada ? notaDesdeRegistro(registrada) : null;

        mostrarResultado(
            'Garantía registrada',
            recuperado
                ? `La garantía de "${producto}" ya estaba guardada en el servidor. Código: ${codigoGarantia}.`
                : `Se registró correctamente la garantía de "${producto}". Código: ${codigoGarantia}.`,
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

// Devolución total o parcial: se pregunta cuántos envases trae (por defecto, todo
// lo que falta) y se muestra cuánto dinero hay que devolverle al garante.
const dvCajas = document.getElementById('dvCajas');
const dvUnidades = document.getElementById('dvUnidades');
const dvCampoCajas = document.getElementById('dvCampoCajas');
const dvEtiquetaCajas = document.getElementById('dvEtiquetaCajas');
const dvEtiquetaUnidades = document.getElementById('dvEtiquetaUnidades');
const dvResumen = document.getElementById('dvResumen');
const dvError = document.getElementById('dvError');
let devolucion = null;

function buscarGarantia(codigo) {
    return garantias.find(g => String(obtenerCampo(g, 'Código garantía', 'codigoGarantia', 'codigo')) === String(codigo));
}

// Mismo criterio que la tarjeta: las garantías nuevas cuentan botellas (y cuántas trae
// una caja); las antiguas se registraron contando cajas o unidades.
function textoCantidad(d, n) {
    return cantidadGarantia(n, d.registro, d.porCajaProducto).texto;
}

function totalDevolucion() {
    const cajas = devolucion.tamano > 1 ? Number(dvCajas.value || 0) : 0;
    const sueltas = Number(dvUnidades.value || 0);
    return { cajas, sueltas, total: cajas * devolucion.tamano + sueltas };
}

function fijarDevolucion(total) {
    if (devolucion.tamano > 1) {
        dvCajas.value = Math.floor(total / devolucion.tamano);
        dvUnidades.value = total - Math.floor(total / devolucion.tamano) * devolucion.tamano;
    } else {
        dvUnidades.value = total;
    }
}

// Dinero a devolver: proporcional; si devuelve todo lo que falta, exactamente el resto
function montoADevolver(total) {
    const d = devolucion;
    if (total === d.pendiente) return Math.max(Math.round((d.monto - d.montoDevuelto) * 100) / 100, 0);
    return Math.round((d.monto * total / d.cantidad) * 100) / 100;
}

function validarDevolucion() {
    const { cajas, sueltas, total } = totalDevolucion();
    if (!Number.isInteger(cajas) || cajas < 0 || !Number.isInteger(sueltas) || sueltas < 0) {
        return 'Escribe números enteros, sin negativos.';
    }
    if (total < 1) return 'Indica cuántos envases devuelve.';
    if (total > devolucion.pendiente) return `Solo falta devolver ${textoCantidad(devolucion, devolucion.pendiente)}.`;
    return '';
}

function actualizarDevolucion() {
    const error = validarDevolucion();
    const { total } = totalDevolucion();
    dvError.textContent = error;
    dvError.hidden = !error;
    btnConfirmarDevolucion.disabled = Boolean(error);
    if (error) {
        dvResumen.innerHTML = '';
        return;
    }
    const quedan = devolucion.pendiente - total;
    const dinero = montoADevolver(total);
    dvResumen.innerHTML = `
        <div><span>Devuelve</span><strong>${escaparHTML(textoCantidad(devolucion, total))}</strong></div>
        <div><span>Queda pendiente</span><strong>${quedan ? escaparHTML(textoCantidad(devolucion, quedan)) : 'Nada'}</strong></div>
        ${devolucion.monto > 0 ? `<div class="dv-dinero"><span>Dinero a devolver</span><strong>${formatearMonto(dinero)}</strong></div>` : ''}`;
    btnConfirmarDevolucion.innerHTML = quedan
        ? `${icono('partes')} Devolver una parte`
        : `${icono('devolver')} Confirmar devolución`;
}

function mostrarConfirmacionDevolucion(codigo, producto, boton) {
    const garantia = buscarGarantia(codigo);
    if (!garantia) return;
    const cantidad = Number(obtenerCampo(garantia, 'Cantidad', 'cantidad')) || 0;
    const devuelto = Number(garantia.Devuelto) || 0;
    const registro = garantia.UnidadesCajaRegistro ?? null;
    const porCajaProducto = Number(obtenerCampo(garantia, 'UnidadesPaquete')) || 1;
    const tamano = registro !== null ? (Number(registro) || 1) : 1;

    devolucion = {
        codigo, producto, garantia, registro, porCajaProducto, tamano, cantidad, devuelto,
        pendiente: Math.max(cantidad - devuelto, 0),
        monto: Number(obtenerCampo(garantia, 'Monto garantía', 'monto')) || 0,
        montoDevuelto: Number(garantia.MontoDevuelto) || 0
    };
    garantiaPendienteDevolucion = { codigo, producto };
    botonDevolucionPendiente = boton;

    dvCampoCajas.hidden = tamano <= 1;
    dvEtiquetaCajas.textContent = 'Cajas';
    dvEtiquetaUnidades.textContent = registro === null
        ? (porCajaProducto > 1 ? 'Cajas' : 'Unidades')
        : (tamano > 1 ? 'Botellas sueltas' : 'Unidades');
    fijarDevolucion(devolucion.pendiente);

    tituloConfirmacion.textContent = 'Registrar devolución';
    mensajeConfirmacion.textContent =
        `${producto} · ${obtenerCampo(garantia, 'Garante', 'garante') || 'Sin garante'}. ` +
        `Falta devolver ${textoCantidad(devolucion, devolucion.pendiente)}. ¿Cuánto trae ahora?`;
    actualizarDevolucion();
    modalConfirmacion.show();
}

[dvCajas, dvUnidades].forEach(campo => campo.addEventListener('input', actualizarDevolucion));
document.getElementById('dvTodo').addEventListener('click', () => {
    if (!devolucion) return;
    fijarDevolucion(devolucion.pendiente);
    actualizarDevolucion();
});
elementoModalConfirmacion.addEventListener('shown.bs.modal', () => {
    (devolucion && devolucion.tamano > 1 ? dvCajas : dvUnidades).focus();
});

listaGarantias.addEventListener('click', evento => {
    const boton = evento.target.closest('.btn-devolver');
    if (!boton) return;

    mostrarConfirmacionDevolucion(
        boton.dataset.codigo,
        boton.dataset.producto,
        boton
    );
});

btnConfirmarDevolucion.addEventListener('click', async () => {
    if (!devolucion || btnConfirmarDevolucion.disabled || validarDevolucion()) return;

    const { codigo, producto, pendiente } = devolucion;
    const { total } = totalDevolucion();
    const dinero = montoADevolver(total);
    const datosDevolucion = devolucion;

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
            tipo: 'devolverParcial',
            codigoGarantia: codigo,
            cantidad: total,
            pendiente
        }, intento => {
            btnConfirmarDevolucion.innerHTML =
                `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Reintentando (${intento}/${MAX_INTENTOS_ESCRITURA})...`;
        });

        const registro = buscarGarantia(codigo);
        const quedan = pendiente - total;
        if (registro && !resultado.existente) {
            registro.Devuelto = (Number(registro.Devuelto) || 0) + total;
            registro.MontoDevuelto = (Number(registro.MontoDevuelto) || 0) + Number(resultado.monto_devuelto ?? dinero);
            if (!quedan) {
                registro.Estado = 'Devuelto';
                if ('estado' in registro) registro.estado = 'Devuelto';
            }
        }
        actualizarContadores();
        renderizarGarantias();

        const devolverDinero = datosDevolucion.monto > 0
            ? ` Devuelve ${formatearMonto(resultado.monto_devuelto ?? dinero)} al garante.` : '';
        mostrarResultadoTrasCerrarConfirmacion(
            resultado.existente ? 'Ya estaba registrada' : (quedan ? 'Devolución parcial registrada' : 'Devolución registrada'),
            resultado.existente
                ? `Esta devolución de "${producto}" ya se había registrado. La lista se actualizará.`
                : quedan
                    ? `Se registró la devolución de ${textoCantidad(datosDevolucion, total)} de "${producto}". Falta devolver ${textoCantidad(datosDevolucion, quedan)}.${devolverDinero}`
                    : `La garantía de "${producto}" quedó devuelta por completo.${devolverDinero}`,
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
    const garantia = garantias.find(
        g => String(obtenerCampo(g, 'Código garantía', 'codigoGarantia', 'codigo')) === boton.dataset.nota
    );
    if (garantia) abrirNotaGarantia(notaDesdeRegistro(garantia));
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
        inputProducto.focus({ preventScroll: true });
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
const eProducto = document.getElementById('eProducto');
const eGarante = document.getElementById('eGarante');
const eCelular = document.getElementById('eCelular');
const eCajas = document.getElementById('eCajas');
const eUnidades = document.getElementById('eUnidades');
const eMonto = document.getElementById('eMonto');
const eError = document.getElementById('eError');
const btnGuardarEdicion = document.getElementById('btnGuardarEdicion');
let codigoEnEdicion = null;
let guardandoEdicion = false;

function porCajaEdicion() {
    const elegido = buscarRetornable(eProducto.value);
    return elegido ? Number(elegido.unidadesPaquete) || 1 : 1;
}

function totalEdicion() {
    const porCaja = porCajaEdicion();
    const cajas = porCaja > 1 ? Number(eCajas.value || 0) : 0;
    const sueltas = Number(eUnidades.value || 0);
    return { porCaja, cajas, sueltas, total: cajas * porCaja + sueltas };
}

function actualizarEdicion() {
    const { porCaja, cajas, total } = totalEdicion();
    const porCajas = porCaja > 1;
    document.getElementById('eCampoCajas').hidden = !porCajas;
    document.getElementById('eEtiquetaCajas').textContent = porCajas ? `Cajas (de ${porCaja} botellas)` : 'Cajas';
    document.getElementById('eEtiquetaUnidades').textContent = porCajas ? 'Botellas sueltas' : 'Unidades';
    document.getElementById('eTotal').textContent = porCajas && cajas > 0
        ? `Total: ${plural(total, 'botella', 'botellas')} (${describirCantidad(total, porCaja)})`
        : '';
}

function abrirEdicion(codigo) {
    const garantia = garantias.find(g => String(obtenerCampo(g, 'Código garantía', 'codigoGarantia', 'codigo')) === String(codigo));
    if (!garantia) return;

    const producto = obtenerCampo(garantia, 'Producto', 'producto');
    const cantidad = Number(obtenerCampo(garantia, 'Cantidad', 'cantidad')) || 0;
    const registro = garantia.UnidadesCajaRegistro ?? null;
    const porCajaProducto = Number(obtenerCampo(garantia, 'UnidadesPaquete')) || 1;

    // Total en botellas: las garantías antiguas (sin dato guardado) se contaron en cajas
    const botellas = registro !== null ? cantidad : (porCajaProducto > 1 ? cantidad * porCajaProducto : cantidad);

    codigoEnEdicion = codigo;
    document.getElementById('codigoEditarGarantia').textContent = `Código ${codigo}`;
    eProducto.value = producto;
    eGarante.value = obtenerCampo(garantia, 'Garante', 'garante');
    eCelular.value = obtenerCampo(garantia, 'Celular', 'celular');
    eMonto.value = montoComoTexto(obtenerCampo(garantia, 'Monto garantía', 'monto'));

    const porCaja = porCajaEdicion();
    if (porCaja > 1) {
        eCajas.value = Math.floor(botellas / porCaja);
        eUnidades.value = botellas - Math.floor(botellas / porCaja) * porCaja;
    } else {
        eCajas.value = 0;
        eUnidades.value = botellas;
    }

    eError.hidden = true;
    actualizarEdicion();
    dialogoEditar.showModal();
}

function errorEdicion(texto) {
    eError.textContent = texto;
    eError.hidden = false;
}

async function guardarEdicion(evento) {
    evento.preventDefault();
    if (guardandoEdicion) return;

    const elegido = buscarRetornable(eProducto.value);
    const { cajas, sueltas, total } = totalEdicion();
    const monto = leerMonto(eMonto.value);

    if (!elegido) return errorEdicion('Elige el producto de la lista: solo se aceptan productos registrados como retornables.');
    if (!eGarante.value.trim()) return errorEdicion('Escribe el nombre del garante.');
    if (!Number.isInteger(cajas) || cajas < 0 || !Number.isInteger(sueltas) || sueltas < 0) {
        return errorEdicion('Las cajas y botellas deben ser números enteros, sin negativos.');
    }
    if (total < 1) return errorEdicion('Indica al menos una caja o una botella.');
    if (!Number.isFinite(monto) || monto < 0) return errorEdicion('Escribe el monto como 150 o 150,50 (puede ser 0).');

    guardandoEdicion = true;
    btnGuardarEdicion.disabled = true;
    btnGuardarEdicion.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';

    try {
        await Datos.editarGarantia(codigoEnEdicion, {
            producto_id: elegido.id,
            garante: eGarante.value.trim(),
            celular: eCelular.value.trim(),
            cantidad: total,
            monto
        });
        dialogoEditar.close();
        mostrarResultado('Garantía actualizada', `Se guardaron los cambios de la garantía ${codigoEnEdicion}.`, 'exito');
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

[eProducto, eCajas, eUnidades].forEach(campo => campo.addEventListener('input', actualizarEdicion));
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