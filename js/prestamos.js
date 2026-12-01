'use strict';
// -----------------------------------------------------------------------------
// Préstamos: productos que una persona se llevó sin pagar (ver db/prestamos.sql).
// Se registran en el Punto de venta. Aquí se resuelven, todo o por partes:
// lo que paga pasa a venta (con fecha del pago) y lo que trae queda devuelto.
// El administrador puede anular un préstamo registrado por error.
// -----------------------------------------------------------------------------

Datos.requerirSesion();

const ESTADOS = {
    pendiente: { titulo: 'Préstamos pendientes', vacio: 'No hay préstamos pendientes.', icono: 'bi-emoji-smile' },
    cerrado: { titulo: 'Préstamos cerrados', vacio: 'Todavía no hay préstamos cerrados.', icono: 'bi-archive' }
};

let estadoActivo = 'pendiente';
const listas = { pendiente: null, cerrado: null }; // null = sin cargar
let esAdmin = false;
let operando = false;

const listaPrestamos = document.getElementById('listaPrestamos');
const inputBuscar = document.getElementById('inputBuscar');
const mensaje = document.getElementById('mensajePrestamos');

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

function escaparHTML(valor) {
    const div = document.createElement('div');
    div.textContent = valor ?? '';
    return div.innerHTML;
}

function bs(valor) {
    return 'Bs ' + (Number(valor) || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function redondear(valor) {
    return Math.round((Number(valor) || 0) * 100) / 100;
}

function normalizar(texto) {
    return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// "22/11/2026 09:05:10" -> "22/11/2026 09:05"
function fechaCorta(texto) {
    const m = String(texto || '').match(/^(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : (texto || '');
}

function fechaComoObjeto(texto) {
    const p = String(texto || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    return p ? new Date(+p[3], +p[2] - 1, +p[1], +(p[4] || 0), +(p[5] || 0)) : null;
}

function antiguedad(texto) {
    const fecha = fechaComoObjeto(texto);
    if (!fecha) return { texto: '', dias: 0 };
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const dia = new Date(fecha); dia.setHours(0, 0, 0, 0);
    const dias = Math.round((hoy - dia) / 86400000);
    return { dias, texto: dias <= 0 ? 'Hoy' : dias === 1 ? 'Ayer' : `Hace ${dias} días` };
}

// "2 Paquete" -> "2 paquetes"; "1 Unidad" -> "1 unidad"
function cantidadConTipo(cantidad, tipo) {
    const n = Number(cantidad) || 0;
    const t = String(tipo || '').trim().toLowerCase();
    if (!t) return String(n);
    if (n === 1) return `${n} ${t}`;
    return `${n} ${t}${/[aeiou]$/.test(t) ? 's' : 'es'}`;
}

function rutaImagen(nombre) {
    return './Imagenes productos/' + encodeURIComponent(nombre) + '.jpg';
}

function iniciales(nombre) {
    const partes = String(nombre || '?').trim().split(/\s+/);
    return ((partes[0] || '?')[0] + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase();
}

function mostrarMensaje(texto, tipo = 'error') {
    if (texto && tipo === 'exito') window.Sensacion?.exito();
    mensaje.textContent = texto;
    mensaje.className = `mensaje ${tipo}`;
    mensaje.hidden = !texto;
}

function textoError(error) {
    if (error && error.name === 'AbortError') return 'La conexión tardó demasiado. Verifica tu señal e intenta nuevamente.';
    if (error && error.name === 'ErrorRed') return 'Sin conexión con el servidor. Verifica tu señal e intenta nuevamente.';
    const texto = (error && error.message) || 'Ocurrió un error.';
    if (/v_prestamos_app|registrar_prestamo|resolver_prestamo|cobrar_prestamo|devolver_prestamo|schema cache|does not exist/i.test(texto)) {
        return 'Falta actualizar la base de datos: ejecuta db/prestamos.sql en Supabase.';
    }
    return texto;
}

// Verde hasta 3 días, ámbar de 4 a 7, rojo desde 8
const claseAntiguedad = dias => (dias <= 3 ? 'reciente' : dias <= 7 ? 'media' : 'vieja');

// Barra: lo pagado (verde), lo devuelto (gris) y lo que falta (azul), en Bs
function barraAvance(p) {
    const pagado = p.items.reduce((s, i) => s + i.pagado * i.precio, 0);
    const devuelto = p.items.reduce((s, i) => s + i.devuelto * i.precio, 0);
    const falta = p.items.reduce((s, i) => s + i.pendiente * i.precio, 0);
    const total = pagado + devuelto + falta;
    if (!total || (!pagado && !devuelto)) return '';
    const ancho = v => (v / total * 100).toFixed(1);
    return `
        <div class="avance" role="img" aria-label="Pagado ${bs(pagado)}, devuelto ${bs(devuelto)}, falta ${bs(falta)}">
            <div class="avance-barra">
                ${pagado ? `<span class="pagado" style="width: ${ancho(pagado)}%"></span>` : ''}
                ${devuelto ? `<span class="devuelto" style="width: ${ancho(devuelto)}%"></span>` : ''}
                ${falta ? `<span class="falta" style="width: ${ancho(falta)}%"></span>` : ''}
            </div>
            <p class="avance-leyenda">
                ${pagado ? `<span class="pagado"><i></i> Pagado <strong>${bs(pagado)}</strong></span>` : ''}
                ${devuelto ? `<span class="devuelto"><i></i> Devuelto <strong>${bs(devuelto)}</strong></span>` : ''}
                ${falta ? `<span class="falta"><i></i> Falta <strong>${bs(falta)}</strong></span>` : ''}
            </p>
        </div>`;
}

const tieneAvance = p => p.items.some(i => i.pagado > 0 || i.devuelto > 0);
const pendientes = p => p.items.filter(i => i.pendiente > 0);

// -----------------------------------------------------------------------------
// Carga y dibujo
// -----------------------------------------------------------------------------

async function cargar(estado, { forzar = false } = {}) {
    if (listas[estado] && !forzar) return listas[estado];
    listas[estado] = await Datos.prestamos(estado);
    return listas[estado];
}

function actualizarContadores() {
    const lista = listas.pendiente || [];
    document.getElementById('contadorPendientes').textContent = lista.length;
    document.getElementById('cuentaPendiente').textContent = lista.length;
    const porCobrar = lista.reduce((suma, p) => suma + p.montoPendiente, 0);
    document.getElementById('montoPorCobrar').textContent = lista.length ? `${bs(porCobrar)} por cobrar` : '';
    if (listas.cerrado) document.getElementById('cuentaCerrado').textContent = listas.cerrado.length;
}

function coincide(prestamo, filtro) {
    if (!filtro) return true;
    const texto = normalizar([
        prestamo.nombre, prestamo.celular, prestamo.codigo, ...prestamo.ventas, prestamo.ventaCodigo,
        prestamo.observaciones, ...prestamo.items.map(i => i.producto)
    ].join(' '));
    return filtro.split(/\s+/).every(palabra => texto.includes(palabra));
}

// Chips "Pagó 1 · Devolvió 1 · Debe 1" de un producto ya resuelto en parte
function chipsLinea(i, abierto) {
    if (!i.pagado && !i.devuelto) return '';
    return `<span class="tp-progreso">
        ${i.pagado ? `<span class="tp-chip pago"><i class="bi bi-cash-coin"></i> Pagó ${i.pagado}</span>` : ''}
        ${i.devuelto ? `<span class="tp-chip devuelto"><i class="bi bi-arrow-return-left"></i> Devolvió ${i.devuelto}</span>` : ''}
        ${abierto && i.pendiente ? `<span class="tp-chip debe">Debe ${i.pendiente}</span>` : ''}
    </span>`;
}

function textoCierre(p) {
    const ventas = p.ventas.length ? p.ventas : (p.ventaCodigo ? [p.ventaCodigo] : []);
    const fecha = escaparHTML(fechaCorta(p.fechaCierre));
    if (p.estado === 'pagado') {
        return `<p class="tp-cierre pagado"><i class="bi bi-check-circle-fill"></i>
            Cobrado el ${fecha}${ventas.length ? ` <span>· Venta ${escaparHTML(ventas.join(', '))}</span>` : ''}</p>`;
    }
    if (p.estado === 'mixto') {
        return `<p class="tp-cierre mixto"><i class="bi bi-pie-chart-fill"></i>
            Cerrado el ${fecha} <span>· Pagó ${bs(p.montoPagado)}${ventas.length ? ` (${escaparHTML(ventas.join(', '))})` : ''} y devolvió el resto</span></p>`;
    }
    return `<p class="tp-cierre devuelto"><i class="bi bi-arrow-return-left"></i> Devuelto el ${fecha}</p>`;
}

function accionesPendiente(p) {
    const avance = tieneAvance(p);
    const codigo = escaparHTML(p.codigo);
    const puedeAnular = esAdmin && !avance;
    const partes = p.items.every(i => i.detalleId); // la base ya tiene la versión por partes
    return `
        <div class="tp-acciones">
            <button type="button" class="boton boton-neutro" data-accion="devolver" data-codigo="${codigo}">
                ${icono('devolver')} ${avance ? 'Devolvió el resto' : 'Devolvió todo'}
            </button>
            <button type="button" class="boton boton-principal" data-accion="cobrar" data-codigo="${codigo}">
                ${icono('cobrar')} Cobrar ${bs(p.montoPendiente)}
            </button>
        </div>
        ${partes || puedeAnular ? `
        <div class="tp-fila-partes${puedeAnular && partes ? ' con-anular' : ''}">
            ${puedeAnular ? `<button type="button" class="boton boton-peligro-suave" data-accion="anular" data-codigo="${codigo}" aria-label="Anular el préstamo ${codigo}">
                ${icono('anular')} Anular</button>` : ''}
            ${partes ? `<button type="button" class="boton boton-info" data-accion="partes" data-codigo="${codigo}" aria-label="Pagar una parte o devolver una parte del préstamo ${codigo}">
                ${icono('partes')} Pago o devolución parcial</button>` : ''}
        </div>` : ''}`;
}

function tarjeta(p) {
    const abierto = p.estado === 'pendiente';
    const tiempo = antiguedad(p.fecha);
    const celular = p.celular.replace(/[^\d+]/g, '');
    const items = p.items.map(i => `
        <li class="tp-item">
            <div class="tp-foto">
                <img src="${escaparHTML(rutaImagen(i.imagen))}" alt="" loading="lazy"
                     onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                <i class="bi bi-box-seam" aria-hidden="true"></i>
            </div>
            <div>
                <span class="tp-nombre">${escaparHTML(i.producto)}</span>
                <span class="tp-detalle">${escaparHTML(cantidadConTipo(i.cantidad, i.presentacion))} × ${bs(i.precio)}</span>
                ${chipsLinea(i, abierto)}
            </div>
            <span class="tp-importe">${bs(i.total)}</span>
        </li>`).join('');

    return `
        <article class="tarjeta-garantia tarjeta-prestamo">
            <div class="tp-cabecera">
                <div class="tp-avatar" aria-hidden="true">${escaparHTML(iniciales(p.nombre))}</div>
                <div class="tp-persona">
                    <h4>${escaparHTML(p.nombre)}</h4>
                    ${celular ? `<a href="tel:${escaparHTML(celular)}"><i class="bi bi-telephone"></i> ${escaparHTML(p.celular)}</a>` : '<span>Sin celular</span>'}
                </div>
                <div class="tg-monto">
                    <span>${abierto ? 'Por cobrar' : 'Prestado'}</span>
                    <strong>${bs(abierto ? p.montoPendiente : p.total)}</strong>
                </div>
            </div>
            <ul class="tp-items" aria-label="Productos prestados">${items}</ul>
            ${p.observaciones ? `<p class="tp-nota"><i class="bi bi-chat-left-text"></i>${escaparHTML(p.observaciones)}</p>` : ''}
            ${barraAvance(p)}
            <div class="tg-pie">
                <span>${abierto ? `<span class="tg-antiguedad ${claseAntiguedad(tiempo.dias)}"><i class="bi bi-clock" aria-hidden="true"></i> ${escaparHTML(tiempo.texto)}</span> · ` : 'Prestado el '}${escaparHTML(fechaCorta(p.fecha))}</span>
                <span class="tg-codigo">
                    ${escaparHTML(p.codigo)}
                    <button type="button" class="boton boton-chico boton-info" data-accion="nota" data-codigo="${escaparHTML(p.codigo)}" aria-label="Ver nota del préstamo ${escaparHTML(p.codigo)}">
                        ${icono('nota')} Nota
                    </button>
                </span>
            </div>
            ${abierto ? accionesPendiente(p) : textoCierre(p)}
        </article>`;
}

function dibujar() {
    const lista = listas[estadoActivo];
    const info = ESTADOS[estadoActivo];
    document.getElementById('tituloLista').textContent = info.titulo;
    if (!lista) return;

    const filtro = normalizar(inputBuscar.value.trim());
    const visibles = lista.filter(p => coincide(p, filtro));

    if (!visibles.length) {
        listaPrestamos.innerHTML = `
            <div class="estado-vacio">
                <i class="bi ${filtro ? 'bi-search' : info.icono}"></i>
                <h4>${filtro ? 'Sin resultados' : info.vacio}</h4>
                <p>${filtro ? 'Prueba con otro nombre, celular o código.' : (estadoActivo === 'pendiente' ? 'Los préstamos se registran desde el Punto de venta.' : '')}</p>
                ${filtro
                    ? `<button type="button" class="boton boton-neutro" data-vacio="limpiar">${icono('cerrar')} Limpiar búsqueda</button>`
                    : (estadoActivo === 'pendiente' ? `<a class="boton boton-marca" href="./pos.html">${icono('prestar')} Registrar un préstamo</a>` : '')}
            </div>`;
        return;
    }
    listaPrestamos.innerHTML = visibles.map(tarjeta).join('');
}

function esqueleto() {
    const uno = '<article class="fila-garantia esqueleto" aria-hidden="true"><span class="esqueleto-linea alto" style="width: 60%;"></span><div class="mt-3"><span class="esqueleto-linea" style="width: 85%;"></span></div><div class="mt-2"><span class="esqueleto-linea" style="width: 70%;"></span></div><div class="mt-4"><span class="esqueleto-linea" style="width: 100%; height: 44px;"></span></div></article>';
    listaPrestamos.innerHTML = uno + uno;
}

async function mostrarEstado(estado, opciones = {}) {
    estadoActivo = estado;
    document.querySelectorAll('.filtro').forEach(boton => {
        const activo = boton.dataset.estado === estado;
        boton.classList.toggle('activo', activo);
        boton.setAttribute('aria-selected', String(activo));
    });
    if (!listas[estado] || opciones.forzar) esqueleto();
    dibujar();
    try {
        await cargar(estado, opciones);
        if (mensaje.classList.contains('error')) mostrarMensaje(''); // se conserva el aviso de éxito
    } catch (error) {
        console.error(error);
        if (!listas[estado]) listaPrestamos.innerHTML = '';
        mostrarMensaje(textoError(error));
        return;
    }
    actualizarContadores();
    if (estadoActivo === estado) dibujar();
}

// Tras cobrar o devolver: se recargan los pendientes y se marca "Cerrados" para recargar
async function refrescar() {
    listas.cerrado = null;
    document.getElementById('cuentaCerrado').textContent = '–';
    await mostrarEstado('pendiente', { forzar: true });
}

// -----------------------------------------------------------------------------
// Diálogo de confirmación / resultado
// -----------------------------------------------------------------------------

const dialogo = document.getElementById('dialogoPrestamo');
const dpIcono = document.getElementById('dpIcono');
const dpTitulo = document.getElementById('dpTitulo');
const dpMensaje = document.getElementById('dpMensaje');
const dpAcciones = document.getElementById('dpAcciones');
const dpCampoMotivo = document.getElementById('dpCampoMotivo');
const dpMotivo = document.getElementById('dpMotivo');
const dpError = document.getElementById('dpError');

// botones: [{ texto, clase, alPulsar, cargando }] — si alPulsar devuelve false el diálogo sigue abierto
function abrirDialogo({ tipo = 'advertencia', icono = 'bi-question-circle', titulo, texto, motivo = false, botones }) {
    dpIcono.className = `modal-icono ${tipo}`;
    dpIcono.innerHTML = `<i class="bi ${icono}"></i>`;
    dpTitulo.textContent = titulo;
    dpMensaje.textContent = texto;
    dpCampoMotivo.hidden = !motivo;
    dpMotivo.value = '';
    dpError.hidden = true;
    dpAcciones.innerHTML = '';

    botones.forEach(b => {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = b.clase;
        boton.innerHTML = b.texto;
        boton.addEventListener('click', async () => {
            if (operando) return;
            if (!b.alPulsar) { dialogo.close(); return; }
            const original = boton.innerHTML;
            if (b.cargando) {
                operando = true;
                dpAcciones.querySelectorAll('button').forEach(x => { x.disabled = true; });
                boton.innerHTML = `<span class="spinner-border spinner-border-sm"></span> ${b.cargando}`;
            }
            let seguir;
            try {
                seguir = await b.alPulsar();
            } finally {
                operando = false;
                dpAcciones.querySelectorAll('button').forEach(x => { x.disabled = false; });
                boton.innerHTML = original;
            }
            if (seguir !== false && dialogo.open) dialogo.close();
        });
        dpAcciones.appendChild(boton);
    });

    if (!dialogo.open) dialogo.showModal();
    (motivo ? dpMotivo : dpAcciones.lastElementChild).focus();
}

function errorDialogo(texto) {
    window.Sensacion?.error();
    dpError.textContent = texto;
    dpError.hidden = false;
}

dialogo.addEventListener('cancel', evento => { if (operando) evento.preventDefault(); });

// -----------------------------------------------------------------------------
// Notas
// -----------------------------------------------------------------------------

function buscarPrestamo(codigo) {
    for (const estado of Object.keys(listas)) {
        const p = (listas[estado] || []).find(x => x.codigo === codigo);
        if (p) return p;
    }
    return null;
}

function resumenItems(lineas) {
    return lineas.map(l => `${cantidadConTipo(l.cantidad, l.presentacion)} de ${l.producto}`).join(', ');
}

function abrirNotaPrestamo(p) {
    sessionStorage.setItem('notaPrestamo', JSON.stringify({
        codigo: p.codigo,
        fecha: p.fecha,
        persona: p.nombre,
        celular: p.celular,
        observaciones: p.observaciones,
        montoPendiente: p.estado === 'pendiente' ? p.montoPendiente : 0,
        detalle: p.items.map(i => ({
            nombre: i.producto, tipo: i.presentacion, cantidad: i.cantidad, precio: i.precio,
            pagado: i.pagado, devuelto: i.devuelto, pendiente: i.pendiente
        }))
    }));
    window.location.href = './nota.html?tipo=prestamo';
}

// pagadas: [{ producto, presentacion, cantidad, precio }] — lo que se cobró en esta operación
function abrirNotaVenta(p, codigoVenta, pagadas) {
    sessionStorage.setItem('notaVenta', JSON.stringify({
        codigoVenta,
        fecha: new Date().toLocaleString('es-BO'),
        cliente: p.nombre,
        detalle: pagadas.map(l => ({ nombre: l.producto, tipo: l.presentacion, cantidad: l.cantidad, precio: l.precio })),
        total: redondear(pagadas.reduce((s, l) => s + l.cantidad * l.precio, 0))
    }));
    window.location.href = './nota.html';
}

function mostrarCobrado(p, r, pagadas) {
    window.Sensacion?.exito();
    abrirDialogo({
        tipo: 'exito',
        icono: 'bi-check-circle',
        titulo: 'Cobro registrado',
        texto: `Se registró la venta ${r.venta_codigo || ''} por ${bs(r.total)}.`
            + (r.estado === 'pendiente' ? ' El resto del préstamo sigue pendiente.' : ''),
        botones: [
            { texto: `${icono('nota')} Nota de venta`, clase: 'boton boton-info', alPulsar: () => abrirNotaVenta(p, r.venta_codigo, pagadas) },
            { texto: `${icono('confirmar')} Aceptar`, clase: 'boton boton-principal' }
        ]
    });
}

// -----------------------------------------------------------------------------
// Acciones: todo
// -----------------------------------------------------------------------------

const lineasPendientes = p => pendientes(p).map(i => ({ ...i, cantidad: i.pendiente }));

function confirmarCobro(p) {
    const pagadas = lineasPendientes(p);
    abrirDialogo({
        tipo: 'exito',
        icono: 'bi-cash-coin',
        titulo: `¿Cobrar ${bs(p.montoPendiente)}?`,
        texto: `${p.nombre} paga ${resumenItems(pagadas)}. Se registrará como venta de hoy.`,
        botones: [
            { texto: `${icono('cerrar')} Cancelar`, clase: 'boton boton-neutro' },
            {
                texto: `${icono('cobrar')} Sí, cobrar`,
                clase: 'boton boton-principal',
                cargando: 'Cobrando...',
                alPulsar: async () => {
                    let r;
                    try {
                        r = await Datos.cobrarPrestamo(p.codigo);
                    } catch (error) {
                        errorDialogo(textoError(error));
                        return false;
                    }
                    mostrarCobrado(p, r, pagadas);
                    refrescar();
                    return false;
                }
            }
        ]
    });
}

function confirmarDevolucion(p) {
    const devueltas = lineasPendientes(p);
    abrirDialogo({
        tipo: 'info',
        icono: 'bi-arrow-return-left',
        titulo: tieneAvance(p) ? '¿Devolvió el resto?' : '¿Devolvió todo?',
        texto: `${p.nombre} devuelve ${resumenItems(devueltas)}. Eso no se cobra.`,
        botones: [
            { texto: `${icono('cerrar')} Cancelar`, clase: 'boton boton-neutro' },
            {
                texto: `${icono('devolver')} Sí, devolvió`,
                clase: 'boton boton-principal',
                cargando: 'Guardando...',
                alPulsar: async () => {
                    try {
                        await Datos.devolverPrestamo(p.codigo);
                    } catch (error) {
                        errorDialogo(textoError(error));
                        return false;
                    }
                    mostrarMensaje(`Préstamo ${p.codigo} de ${p.nombre}: devolución registrada.`, 'exito');
                    refrescar();
                    return true;
                }
            }
        ]
    });
}

function confirmarAnulacion(p) {
    abrirDialogo({
        tipo: 'error',
        icono: 'bi-x-circle',
        titulo: '¿Anular el préstamo?',
        texto: `Úsalo solo si el préstamo ${p.codigo} de ${p.nombre} se registró por error.`,
        motivo: true,
        botones: [
            { texto: `${icono('cerrar')} Cancelar`, clase: 'boton boton-neutro' },
            {
                texto: `${icono('anular')} Sí, anular`,
                clase: 'boton boton-peligro',
                cargando: 'Anulando...',
                alPulsar: async () => {
                    const motivo = dpMotivo.value.trim();
                    if (motivo.length < 3) {
                        errorDialogo('Escribe el motivo de la anulación.');
                        dpMotivo.focus();
                        return false;
                    }
                    try {
                        await Datos.anularPrestamo(p.codigo, motivo);
                    } catch (error) {
                        errorDialogo(textoError(error));
                        return false;
                    }
                    mostrarMensaje(`Préstamo ${p.codigo} anulado.`, 'info');
                    refrescar();
                    return true;
                }
            }
        ]
    });
}

// -----------------------------------------------------------------------------
// Acciones: por partes (paga una parte y devuelve otra)
// -----------------------------------------------------------------------------

const dialogoPartes = document.getElementById('dialogoPartes');
const ptLineas = document.getElementById('ptLineas');
const ptResumen = document.getElementById('ptResumen');
const ptError = document.getElementById('ptError');
const btnGuardarPartes = document.getElementById('btnGuardarPartes');
let partes = null; // { prestamo, clave, lineas: [{ item, paga, devuelve }] }

// Código de la operación: si se reintenta (señal débil) el servidor no la duplica
function nuevaClave() {
    const f = new Date();
    const dos = n => String(n).padStart(2, '0');
    return `OP-${f.getFullYear()}${dos(f.getMonth() + 1)}${dos(f.getDate())}-${dos(f.getHours())}${dos(f.getMinutes())}${dos(f.getSeconds())}-${Math.random().toString(36).slice(2, 7)}`;
}

function controlCantidad(indice, campo, etiqueta, valor, maximo) {
    return `
        <div class="pt-control ${campo === 'paga' ? 'paga' : 'devuelve'}" role="group" aria-label="${etiqueta}">
            <span>${etiqueta}</span>
            <div class="pt-stepper">
                <button type="button" data-paso="-1" data-i="${indice}" data-campo="${campo}" aria-label="${etiqueta}: uno menos" ${valor <= 0 ? 'disabled' : ''}><i class="bi bi-dash"></i></button>
                <input type="number" inputmode="numeric" min="0" max="${maximo}" step="1" value="${valor}" data-i="${indice}" data-campo="${campo}" aria-label="${etiqueta}">
                <button type="button" data-paso="1" data-i="${indice}" data-campo="${campo}" aria-label="${etiqueta}: uno más"><i class="bi bi-plus"></i></button>
            </div>
        </div>`;
}

function dibujarPartes() {
    ptLineas.innerHTML = partes.lineas.map((l, indice) => {
        const quedan = l.item.pendiente - l.paga - l.devuelve;
        return `
            <li class="pt-linea">
                <div class="pt-linea-titulo">
                    <span>${escaparHTML(l.item.producto)}</span>
                    <span>Debe ${escaparHTML(cantidadConTipo(l.item.pendiente, l.item.presentacion))}</span>
                </div>
                <div class="pt-controles">
                    ${controlCantidad(indice, 'paga', 'Paga', l.paga, l.item.pendiente)}
                    ${controlCantidad(indice, 'devuelve', 'Devuelve', l.devuelve, l.item.pendiente)}
                </div>
                <span class="pt-quedan">${quedan > 0 ? `Queda: ${escaparHTML(cantidadConTipo(quedan, l.item.presentacion))}` : 'Completo'}</span>
            </li>`;
    }).join('');
    actualizarResumenPartes();
}

function actualizarResumenPartes() {
    const cobra = redondear(partes.lineas.reduce((s, l) => s + l.paga * l.item.precio, 0));
    const vuelven = partes.lineas.reduce((s, l) => s + l.devuelve, 0);
    const sigue = redondear(partes.lineas.reduce((s, l) => s + (l.item.pendiente - l.paga - l.devuelve) * l.item.precio, 0));
    ptResumen.innerHTML = `
        <div><span>Cobrar hoy</span><strong>${bs(cobra)}</strong></div>
        <div><span>Vuelve a la tienda</span><strong>${vuelven}</strong></div>
        <div><span>Queda debiendo</span><strong>${bs(sigue)}</strong></div>`;
    // Los "+" se apagan cuando ya no queda nada por repartir en esa línea
    partes.lineas.forEach((l, indice) => {
        const lleno = l.paga + l.devuelve >= l.item.pendiente;
        ptLineas.querySelectorAll(`button[data-i="${indice}"][data-paso="1"]`).forEach(b => { b.disabled = lleno; });
        ptLineas.querySelectorAll(`button[data-i="${indice}"][data-paso="-1"]`).forEach(b => { b.disabled = l[b.dataset.campo] <= 0; });
    });
    btnGuardarPartes.innerHTML = cobra > 0
        ? `${icono('cobrar')} Cobrar ${bs(cobra)}`
        : `${icono('devolver')} Registrar devolución`;
}

// Ajusta un valor sin pasar lo que se debe (paga + devuelve <= pendiente)
function fijarCantidad(indice, campo, valor) {
    const l = partes.lineas[indice];
    const otro = campo === 'paga' ? l.devuelve : l.paga;
    l[campo] = Math.max(0, Math.min(Math.floor(Number(valor) || 0), l.item.pendiente - otro));
}

function abrirPartes(p) {
    partes = {
        prestamo: p,
        clave: nuevaClave(),
        lineas: pendientes(p).map(item => ({ item, paga: 0, devuelve: 0 }))
    };
    document.getElementById('ptSub').textContent = `${p.nombre} · ${p.codigo} · debe ${bs(p.montoPendiente)}`;
    ptError.hidden = true;
    dibujarPartes();
    dialogoPartes.showModal();
    // Sin foco automático en ningún control (en el celular el número abría el teclado):
    // la ventana se abre sin nada marcado y se usa + y −
    dialogoPartes.focus({ preventScroll: true });
}

ptLineas.addEventListener('click', evento => {
    const boton = evento.target.closest('button[data-paso]');
    if (!boton || operando) return;
    const indice = Number(boton.dataset.i);
    const campo = boton.dataset.campo;
    fijarCantidad(indice, campo, partes.lineas[indice][campo] + Number(boton.dataset.paso));
    dibujarPartes();
    // El foco sigue en los botones + / − (nunca en el número)
    const mismo = ptLineas.querySelector(`button[data-i="${indice}"][data-campo="${campo}"][data-paso="${boton.dataset.paso}"]`);
    const otro = ptLineas.querySelector(`button[data-i="${indice}"][data-campo="${campo}"][data-paso="${-Number(boton.dataset.paso)}"]`);
    const destino = mismo && !mismo.disabled ? mismo : (otro && !otro.disabled ? otro : null);
    if (destino) destino.focus({ preventScroll: true });
});

ptLineas.addEventListener('change', evento => {
    const input = evento.target.closest('input[data-i]');
    if (!input) return;
    fijarCantidad(Number(input.dataset.i), input.dataset.campo, input.value);
    dibujarPartes();
});

dialogoPartes.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', () => {
    if (!operando) dialogoPartes.close();
}));
dialogoPartes.addEventListener('cancel', evento => { if (operando) evento.preventDefault(); });

document.getElementById('formPartes').addEventListener('submit', async evento => {
    evento.preventDefault();
    if (operando || !partes) return;

    // Lo escrito en un campo sin salir de él también cuenta
    ptLineas.querySelectorAll('input[data-i]').forEach(input => fijarCantidad(Number(input.dataset.i), input.dataset.campo, input.value));

    const elegidas = partes.lineas.filter(l => l.paga > 0 || l.devuelve > 0);
    if (!elegidas.length) {
        ptError.textContent = 'Marca con + cuánto paga o devuelve.';
        ptError.hidden = false;
        return;
    }

    const p = partes.prestamo;
    const pagadas = elegidas.filter(l => l.paga > 0).map(l => ({ ...l.item, cantidad: l.paga }));
    const lineas = elegidas.map(l => ({ detalle_id: l.item.detalleId, pagar: l.paga, devolver: l.devuelve }));

    operando = true;
    ptError.hidden = true;
    const original = btnGuardarPartes.innerHTML;
    btnGuardarPartes.disabled = true;
    btnGuardarPartes.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Guardando...';
    let r;
    try {
        // Con la misma clave, un reintento no registra dos veces
        r = await Datos.resolverPrestamo(p.codigo, lineas, partes.clave);
    } catch (error) {
        ptError.textContent = textoError(error);
        ptError.hidden = false;
        return;
    } finally {
        operando = false;
        btnGuardarPartes.disabled = false;
        btnGuardarPartes.innerHTML = original;
    }

    dialogoPartes.close();
    partes = null;
    if (r && r.venta_codigo) {
        mostrarCobrado(p, r, pagadas);
    } else {
        mostrarMensaje(`Préstamo ${p.codigo} de ${p.nombre}: devolución registrada.`
            + (r && r.estado === 'pendiente' ? ' El resto sigue pendiente.' : ''), 'exito');
    }
    refrescar();
});

// -----------------------------------------------------------------------------
// Eventos de la lista
// -----------------------------------------------------------------------------

listaPrestamos.addEventListener('click', evento => {
    if (evento.target.closest('[data-vacio="limpiar"]')) {
        inputBuscar.value = '';
        dibujar();
        inputBuscar.focus();
        return;
    }
    const boton = evento.target.closest('[data-accion]');
    if (!boton || operando) return;
    const p = buscarPrestamo(boton.dataset.codigo);
    if (!p) return;
    const acciones = {
        cobrar: confirmarCobro, devolver: confirmarDevolucion, anular: confirmarAnulacion,
        partes: abrirPartes, nota: abrirNotaPrestamo
    };
    acciones[boton.dataset.accion]?.(p);
});

document.querySelectorAll('.filtro').forEach(boton => {
    boton.addEventListener('click', () => mostrarEstado(boton.dataset.estado));
});

let esperaBusqueda;
inputBuscar.addEventListener('input', () => {
    clearTimeout(esperaBusqueda);
    esperaBusqueda = setTimeout(dibujar, 150);
});

document.getElementById('btnLimpiarBusqueda').addEventListener('click', () => {
    inputBuscar.value = '';
    dibujar();
    inputBuscar.focus();
});

// -----------------------------------------------------------------------------
// Inicio
// -----------------------------------------------------------------------------

(async () => {
    try {
        esAdmin = await Datos.esAdmin();
    } catch (error) {
        esAdmin = false;
    }
    await mostrarEstado('pendiente');
})();
