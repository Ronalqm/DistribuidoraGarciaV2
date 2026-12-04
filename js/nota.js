// -----------------------------------------------------------------------------
// Nota de venta o de garantía en formato ticket de 80 mm.
//   nota.html                -> nota de venta  (sessionStorage "notaVenta")
//   nota.html?tipo=garantia  -> nota de garantía (sessionStorage "notaGarantia")
//   nota.html?tipo=prestamo  -> nota de préstamo (sessionStorage "notaPrestamo")
// El mismo #ticket se muestra, se imprime y se convierte en PDF (pdf.js).
// -----------------------------------------------------------------------------

const TIPO_NOTA = new URLSearchParams(location.search).get('tipo');
const ES_GARANTIA = TIPO_NOTA === 'garantia';
const ES_PRESTAMO = TIPO_NOTA === 'prestamo';
const CLAVE_NOTA = ES_GARANTIA ? 'notaGarantia' : (ES_PRESTAMO ? 'notaPrestamo' : 'notaVenta');
const TITULO_NOTA = ES_GARANTIA ? 'Nota de garantía' : (ES_PRESTAMO ? 'Nota de préstamo' : 'Nota de venta');

function leerNota() {
    try {
        return JSON.parse(sessionStorage.getItem(CLAVE_NOTA) || '{}') || {};
    } catch (error) {
        return {};
    }
}

const nota = leerNota();
const venta = nota; // pdf.js usa venta.codigoVenta para el nombre del archivo
const detalle = Array.isArray(nota.detalle) ? nota.detalle : [];

const ticket = document.getElementById('ticket');
const btnVolver = document.getElementById('btnVolver');
const btnPdf = document.getElementById('btnPdf');
const btnWhatsapp = document.getElementById('btnWhatsapp');
const btnImprimir = document.getElementById('btnImprimir');

// -----------------------------------------------------------------------------
// Formato
// -----------------------------------------------------------------------------

function escaparHTML(texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    return div.innerHTML;
}

function bs(valor) {
    return 'Bs ' + (Number(valor) || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function obtenerFechaActual() {
    const f = new Date();
    const dos = n => String(n).padStart(2, '0');
    return `${dos(f.getDate())}/${dos(f.getMonth() + 1)}/${f.getFullYear()} ${dos(f.getHours())}:${dos(f.getMinutes())}`;
}

// "08/11/2026, 10:15:30" o "08/11/2026 10:15:30" -> "08/11/2026 10:15"
function fechaCorta(texto) {
    const m = String(texto || '').match(/^(\d{1,2}\/\d{1,2}\/\d{4})[,\s]+(\d{1,2}:\d{2})/);
    return m ? `${m[1]} ${m[2].padStart(5, '0')}` : (texto || obtenerFechaActual());
}

// "2 paquetes", "1 unidad", "3 unidades"
function cantidadConTipo(cantidad, tipo) {
    const n = Number(cantidad) || 0;
    const t = String(tipo || '').trim().toLowerCase();
    if (!t) return String(n);
    if (n === 1) return `${n} ${t}`;
    return `${n} ${t}${/[aeiou]$/.test(t) ? 's' : 'es'}`;
}

function totalVenta() {
    return detalle.reduce((suma, item) => suma + Number(item.cantidad) * Number(item.precio), 0);
}

// El nombre se escribe al registrar la venta; sin nombre = S/N
function nombreCliente() {
    const nombre = String(nota.cliente || '').trim();
    return nombre && nombre !== 'Cliente General' && nombre !== 'Cliente general' ? nombre : 'S/N';
}

// -----------------------------------------------------------------------------
// Ticket
// -----------------------------------------------------------------------------

function cabeceraTicket(documento) {
    return `
        <header class="t-cabecera">
            <img class="t-logo" src="./image/logo-256.png" alt="">
            <div class="t-empresa">Distribuidora Garcia</div>
            <div class="t-documento">${escaparHTML(documento)}</div>
        </header>
        <div class="t-separador"></div>`;
}

function filaDato(etiqueta, valor) {
    return `<div class="t-dato"><span>${escaparHTML(etiqueta)}</span><span>${escaparHTML(valor)}</span></div>`;
}

function renderVenta() {
    const unidades = detalle.reduce((suma, item) => suma + (Number(item.cantidad) || 0), 0);
    ticket.innerHTML = `
        ${cabeceraTicket('Nota de venta')}
        <div class="t-datos">
            ${filaDato('Código', nota.codigoVenta)}
            ${filaDato('Fecha', fechaCorta(nota.fecha))}
            ${filaDato('Cliente', nombreCliente())}
        </div>
        <div class="t-separador"></div>
        <div class="t-columnas"><span>Producto</span><span>Importe</span></div>
        <ol class="t-items">${detalle.map(item => `
            <li>
                <div class="t-nombre">${escaparHTML(item.nombre)}</div>
                <div class="t-linea">
                    <span>${escaparHTML(cantidadConTipo(item.cantidad, item.tipo))} × ${bs(item.precio)}</span>
                    <span>${bs(Number(item.cantidad) * Number(item.precio))}</span>
                </div>
            </li>`).join('')}
        </ol>
        <div class="t-separador"></div>
        <div class="t-resumen"><span>Productos: ${detalle.length}</span><span>Cantidad: ${unidades}</span></div>
        <div class="t-total"><span>TOTAL</span><span>${bs(totalVenta())}</span></div>
        <div class="t-separador"></div>
        <footer class="t-pie">
            <strong>¡Gracias por su compra!</strong>
            <p>Conserve esta nota.</p>
        </footer>`;
}

// Productos de la garantía: nota.items (uno o más); las notas antiguas traen un solo producto
function itemsGarantia() {
    return Array.isArray(nota.items) && nota.items.length
        ? nota.items
        : [{ producto: nota.producto, cantidadTexto: nota.cantidadTexto, monto: nota.monto }];
}

function renderGarantia() {
    const items = itemsGarantia();
    ticket.innerHTML = `
        ${cabeceraTicket('Nota de garantía')}
        <div class="t-datos">
            ${filaDato('Código', nota.codigo)}
            ${filaDato('Fecha', fechaCorta(nota.fecha))}
            ${filaDato('Garante', nota.garante || '—')}
            ${filaDato('Celular', nota.celular || '—')}
        </div>
        <div class="t-separador"></div>
        <div class="t-columnas"><span>Envase prestado</span><span>Garantía</span></div>
        <ol class="t-items">${items.map(item => `
            <li>
                <div class="t-nombre">${escaparHTML(item.producto)}</div>
                <div class="t-linea">
                    <span>${escaparHTML(item.cantidadTexto || '')}</span>
                    <span>${bs(item.monto)}</span>
                </div>
            </li>`).join('')}
        </ol>
        ${items.length > 1 ? `<div class="t-separador"></div>
        <div class="t-resumen"><span>Productos: ${items.length}</span><span></span></div>` : ''}
        <div class="t-total"><span>GARANTÍA</span><span>${bs(nota.monto)}</span></div>
        <div class="t-separador"></div>
        <footer class="t-pie">
            <strong>Devuelva los envases para recuperar su garantía</strong>
            <p>Presente esta nota al hacer la devolución.</p>
        </footer>`;
}

// Préstamo: los productos se llevan sin pagar. Lleva línea de firma para el papel.
// "Pagado 1 · Devuelto 1" de un producto prestado (si ya se resolvió una parte)
function estadoLinea(item) {
    const partes = [];
    if (Number(item.pagado) > 0) partes.push(`Pagado ${Number(item.pagado)}`);
    if (Number(item.devuelto) > 0) partes.push(`Devuelto ${Number(item.devuelto)}`);
    if (partes.length && Number(item.pendiente) > 0) partes.push(`Debe ${Number(item.pendiente)}`);
    return partes.join(' · ');
}

function renderPrestamo() {
    const unidades = detalle.reduce((suma, item) => suma + (Number(item.cantidad) || 0), 0);
    const totalPrestado = totalVenta();
    const aPagar = nota.montoPendiente == null ? totalPrestado : Number(nota.montoPendiente) || 0;
    ticket.innerHTML = `
        ${cabeceraTicket('Nota de préstamo')}
        <div class="t-datos">
            ${filaDato('Código', nota.codigo)}
            ${filaDato('Fecha', fechaCorta(nota.fecha))}
            ${filaDato('Persona', nota.persona || '—')}
            ${nota.celular ? filaDato('Celular', nota.celular) : ''}
        </div>
        <div class="t-separador"></div>
        <div class="t-columnas"><span>Producto prestado</span><span>Importe</span></div>
        <ol class="t-items">${detalle.map(item => `
            <li>
                <div class="t-nombre">${escaparHTML(item.nombre)}</div>
                <div class="t-linea">
                    <span>${escaparHTML(cantidadConTipo(item.cantidad, item.tipo))} × ${bs(item.precio)}</span>
                    <span>${bs(Number(item.cantidad) * Number(item.precio))}</span>
                </div>
                ${estadoLinea(item) ? `<div class="t-estado">${escaparHTML(estadoLinea(item))}</div>` : ''}
            </li>`).join('')}
        </ol>
        <div class="t-separador"></div>
        <div class="t-resumen"><span>Productos: ${detalle.length}</span><span>Cantidad: ${unidades}</span></div>
        ${aPagar !== totalPrestado ? `<div class="t-resumen"><span>Total prestado</span><span>${bs(totalPrestado)}</span></div>` : ''}
        <div class="t-total"><span>A PAGAR</span><span>${bs(aPagar)}</span></div>
        ${nota.observaciones ? `<p class="t-nota">Nota: ${escaparHTML(nota.observaciones)}</p>` : ''}
        <div class="t-firma"><span></span>Firma de quien recibe</div>
        <div class="t-separador"></div>
        <footer class="t-pie">
            <strong>Producto en préstamo</strong>
            <p>Pague el importe o devuelva los productos.</p>
            <p>Presente esta nota al pagar o devolver.</p>
        </footer>`;
}

function renderVacio(texto) {
    ticket.innerHTML = `${cabeceraTicket(TITULO_NOTA)}<p class="t-vacio">${escaparHTML(texto)}</p>`;
    [btnPdf, btnWhatsapp, btnImprimir].forEach(boton => { boton.disabled = true; });
}

// -----------------------------------------------------------------------------
// Historial local de notas de venta (para reabrirlas)
// -----------------------------------------------------------------------------

function guardarEnHistorial(datosVenta) {
    try {
        const historial = JSON.parse(localStorage.getItem('historialVentas') || '[]');
        const indice = historial.findIndex(v => v.codigoVenta === datosVenta.codigoVenta);
        if (indice >= 0) {
            historial[indice] = datosVenta;
        } else {
            datosVenta.fechaGuardado = new Date().toISOString();
            historial.unshift(datosVenta);
            if (historial.length > 100) historial.pop();
        }
        localStorage.setItem('historialVentas', JSON.stringify(historial));
    } catch (error) {
        console.warn('No se pudo guardar la nota en este dispositivo:', error);
    }
}

// -----------------------------------------------------------------------------
// Impresión: la hoja mide 80 mm por el alto real del ticket
// -----------------------------------------------------------------------------

function ajustarHojaImpresion() {
    const altoMm = Math.ceil(ticket.getBoundingClientRect().height * 25.4 / 96) + 2;
    document.getElementById('estiloPagina').textContent = `@page { size: 80mm ${altoMm}mm; margin: 0; }`;
}

window.addEventListener('beforeprint', ajustarHojaImpresion);

// Barra de botones en el celular: 4 en fila; si algún texto no entra (pantalla
// angosta o letra grande del teléfono) pasa a 2 × 2. Abajo se deja el espacio justo
// para que la barra nunca tape el final del ticket.
const barraAcciones = document.querySelector('.barra-acciones');
function acomodarBarra() {
    if (!barraAcciones) return;
    barraAcciones.classList.remove('dos-filas');
    if (getComputedStyle(barraAcciones).display === 'grid') {
        const noEntra = [...barraAcciones.querySelectorAll('.boton')].some(b => b.scrollWidth > b.clientWidth + 1);
        barraAcciones.classList.toggle('dos-filas', noEntra);
    }
    document.body.style.paddingBottom = `${barraAcciones.offsetHeight + 16}px`;
}
if ('ResizeObserver' in window) new ResizeObserver(acomodarBarra).observe(document.documentElement);
window.addEventListener('resize', acomodarBarra);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(acomodarBarra);
acomodarBarra();

// -----------------------------------------------------------------------------
// WhatsApp: se comparte el PDF; si el teléfono no lo permite, va un texto
// -----------------------------------------------------------------------------

function textoWhatsapp() {
    const lineas = ['*DISTRIBUIDORA GARCIA*'];
    if (ES_PRESTAMO) {
        lineas.push('*NOTA DE PRÉSTAMO*', '',
            `*Código:* ${nota.codigo}`,
            `*Persona:* ${nota.persona || '—'}`,
            `*Fecha:* ${fechaCorta(nota.fecha)}`, '');
        detalle.forEach(item => {
            lineas.push(`• ${item.nombre}`,
                `  ${cantidadConTipo(item.cantidad, item.tipo)} × ${bs(item.precio)} = ${bs(Number(item.cantidad) * Number(item.precio))}`);
        });
        lineas.push('', `*A PAGAR:* ${bs(nota.montoPendiente == null ? totalVenta() : nota.montoPendiente)}`, '', 'Producto en préstamo: pague el importe o devuelva los productos.');
    } else if (ES_GARANTIA) {
        lineas.push('*NOTA DE GARANTÍA*', '',
            `*Código:* ${nota.codigo}`,
            `*Fecha:* ${fechaCorta(nota.fecha)}`,
            `*Garante:* ${nota.garante || '—'}`, '',
            ...itemsGarantia().map(item => `• ${item.producto}: ${item.cantidadTexto || ''}${itemsGarantia().length > 1 ? ` (${bs(item.monto)})` : ''}`), '',
            `*GARANTÍA:* ${bs(nota.monto)}`, '',
            'Devuelva los envases para recuperar su garantía.');
    } else {
        lineas.push('*NOTA DE VENTA*', '',
            `*Código:* ${nota.codigoVenta}`,
            `*Cliente:* ${nombreCliente()}`,
            `*Fecha:* ${fechaCorta(nota.fecha)}`, '');
        detalle.forEach(item => {
            lineas.push(`• ${item.nombre}`,
                `  ${cantidadConTipo(item.cantidad, item.tipo)} × ${bs(item.precio)} = ${bs(Number(item.cantidad) * Number(item.precio))}`);
        });
        lineas.push('', `*TOTAL:* ${bs(totalVenta())}`, '', '¡Gracias por su compra!');
    }
    return encodeURIComponent(lineas.join('\n'));
}

// Celular de 8 dígitos de Bolivia -> 591XXXXXXXX
function telefonoWhatsapp(celular) {
    const digitos = String(celular || '').replace(/\D/g, '');
    return digitos.length === 8 ? '591' + digitos : digitos;
}

btnWhatsapp.addEventListener('click', async () => {
    if (navigator.share && navigator.canShare) {
        const textoOriginal = btnWhatsapp.innerHTML;
        btnWhatsapp.disabled = true;
        try {
            const blob = await obtenerPDFBlob();
            const archivo = new File([blob], `${nombreArchivoNota()}.pdf`, { type: 'application/pdf' });
            if (navigator.canShare({ files: [archivo] })) {
                await navigator.share({
                    title: TITULO_NOTA,
                    text: ES_GARANTIA
                        ? `Hola ${nota.garante || ''}, esta es tu nota de garantía de Distribuidora Garcia.`
                        : ES_PRESTAMO
                            ? `Hola ${nota.persona || ''}, esta es tu nota de préstamo de Distribuidora Garcia.`
                            : `Hola ${nombreCliente()}, aquí tienes tu nota de venta de Distribuidora Garcia.`,
                    files: [archivo]
                });
                return;
            }
        } catch (error) {
            if (error && error.name === 'AbortError') return; // la persona canceló
            console.log('Se envía como texto:', error);
        } finally {
            btnWhatsapp.disabled = false;
            btnWhatsapp.innerHTML = textoOriginal;
        }
    }

    // Con varios números ("70000000, 71111111") se sugiere el primero
    const primerCelular = String(nota.celular || '').split(/[,;/]/)[0];
    const sugerido = ES_GARANTIA || ES_PRESTAMO ? telefonoWhatsapp(primerCelular) : '';
    const telefono = prompt('Número de WhatsApp (ej: 59171234567):', sugerido);
    if (!telefono) return;
    window.open(`https://wa.me/${telefonoWhatsapp(telefono)}?text=${textoWhatsapp()}`, '_blank');
});

btnImprimir.addEventListener('click', () => {
    ajustarHojaImpresion();
    window.print();
});

btnPdf.addEventListener('click', () => {
    if (typeof generarPDF === 'function') generarPDF();
});

btnVolver.addEventListener('click', () => {
    if (ES_GARANTIA) {
        window.location.href = 'garantias.html';
    } else if (ES_PRESTAMO) {
        window.location.href = /prestamos\.html/.test(document.referrer) ? 'prestamos.html' : 'pos.html';
    } else if (/prestamos\.html/.test(document.referrer)) {
        window.location.href = 'prestamos.html'; // nota de venta de un préstamo cobrado
    } else {
        window.location.href = /historial\.html/.test(document.referrer) ? 'historial.html' : 'pos.html';
    }
});

// -----------------------------------------------------------------------------
// Inicio
// -----------------------------------------------------------------------------

function nombreArchivoNota() {
    return (ES_GARANTIA || ES_PRESTAMO ? nota.codigo : nota.codigoVenta) || 'NOTA';
}

function iniciar() {
    if (ES_GARANTIA || ES_PRESTAMO) {
        document.title = `${TITULO_NOTA} - Distribuidora Garcia`;
        const titulo = document.querySelector('.app-titulo');
        if (titulo) titulo.textContent = TITULO_NOTA;
    }
    if (ES_PRESTAMO) {
        if (!nota.codigo) {
            renderVacio('No hay información del préstamo.');
            return;
        }
        renderPrestamo();
        return;
    }
    if (ES_GARANTIA) {
        if (!nota.codigo) {
            renderVacio('No hay información de la garantía.');
            return;
        }
        renderGarantia();
        return;
    }

    if (!nota.codigoVenta) {
        renderVacio('No existe información de la venta.');
        return;
    }

    guardarEnHistorial(nota);
    renderVenta();
}

iniciar();
