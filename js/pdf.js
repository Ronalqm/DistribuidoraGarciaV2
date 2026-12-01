// -----------------------------------------------------------------------------
// PDF de la nota en formato ticket térmico de 80 mm.
// Se captura el mismo #ticket que se ve en pantalla y se imprime: ya mide
// 80 mm e incluye sus márgenes, así que el PDF es una sola hoja de 80 mm
// de ancho y el alto justo del contenido (como un rollo de impresora).
// -----------------------------------------------------------------------------

const TICKET_ANCHO_MM = 80;

// Las librerías de PDF no se descargan al abrir la nota: se piden al usarlas
// (y en segundo plano cuando la página queda quieta, para que el botón responda rápido)
const LIBRERIAS_PDF = {
    html2canvas: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
};

async function cargarLibreriasPDF() {
    const pedidas = [];
    if (typeof window.html2canvas !== 'function') pedidas.push(window.cargarScript(LIBRERIAS_PDF.html2canvas));
    if (!window.jspdf) pedidas.push(window.cargarScript(LIBRERIAS_PDF.jspdf));
    await Promise.all(pedidas);
}

(window.requestIdleCallback || (fn => setTimeout(fn, 1500)))(() => {
    cargarLibreriasPDF().catch(() => { /* se reintenta al tocar PDF */ });
}, { timeout: 4000 });

// Espera a que carguen las imágenes del ticket (el logo) antes de capturarlo
function esperarImagenesCargadas(elemento) {
    return Promise.all(Array.from(elemento.querySelectorAll('img')).map(img => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise(resolve => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
        });
    }));
}

async function construirPDFTicket() {
    await cargarLibreriasPDF();
    const { jsPDF } = window.jspdf;
    const elemento = document.getElementById('ticket');
    if (!elemento) throw new Error('No se encontró la nota.');

    await esperarImagenesCargadas(elemento);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;

    const canvas = await html2canvas(elemento, {
        scale: 3, // nitidez suficiente para imprimir a 203 ppp
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false
    });
    if (!canvas.width || !canvas.height) throw new Error('No se pudo capturar la nota.');

    const altoMm = (canvas.height * TICKET_ANCHO_MM) / canvas.width;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [TICKET_ANCHO_MM, altoMm] });
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, TICKET_ANCHO_MM, altoMm, '', 'FAST');
    return pdf;
}

function nombreArchivo() {
    return typeof nombreArchivoNota === 'function' ? nombreArchivoNota() : 'NOTA';
}

async function generarPDF() {
    const btnPdf = document.getElementById('btnPdf');
    const textoOriginal = btnPdf.innerHTML;
    btnPdf.disabled = true;
    btnPdf.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Generando...';

    try {
        const pdf = await construirPDFTicket();
        pdf.save(`${nombreArchivo()}.pdf`);
    } catch (error) {
        console.error(error);
        alert('No fue posible generar el PDF.');
    } finally {
        btnPdf.disabled = false;
        btnPdf.innerHTML = textoOriginal;
    }
}

async function obtenerPDFBlob() {
    const pdf = await construirPDFTicket();
    return pdf.output('blob');
}

window.generarPDF = generarPDF;
window.obtenerPDFBlob = obtenerPDFBlob;
