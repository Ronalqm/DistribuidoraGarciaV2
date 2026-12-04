'use strict';

Datos.requerirSesion();

// Ganancia estimada: porcentaje fijo sobre lo vendido (no usa el costo de la base)
const PORCENTAJE_GANANCIA = 0.03;

const calcularGanancia = totalVendido => (Number(totalVendido) || 0) * PORCENTAJE_GANANCIA;

const totalVentas = document.getElementById('totalVentas');
const ganancia = document.getElementById('ganancia');
const cantidad = document.getElementById('cantidad');
const fechaReporte = document.getElementById('fechaReporte');
const descripcion = document.getElementById('descripcion');
const registros = document.getElementById('registros');
const historial = document.getElementById('historial');
const propiedadesContainer = document.getElementById('propiedades');

const descripcionGarantias = document.getElementById('descripcionGarantias');
const totalGarantias = document.getElementById('totalGarantias');
const cantidadGarantias = document.getElementById('cantidadGarantias');
const montoGarantias = document.getElementById('montoGarantias');
const listaGarantiasReporte = document.getElementById('listaGarantiasReporte');
const inputFechaReporte = document.getElementById('inputFechaReporte');
const btnUltimoDia = document.getElementById('btnUltimoDia');
const anuladosDelDia = document.getElementById('anuladosDelDia');
const dialogoVenta = document.getElementById('dialogoVenta');

let reporteActual = null;

// Ganancia neta (venta menos precio de agarre): la calcula reporte_dia en la base.
// Solo el administrador puede verla, tocando la ganancia estimada.
const tarjetaGanancia = document.getElementById('tarjetaGanancia');
const gananciaNetaEl = document.getElementById('gananciaNeta');
let esAdminReporte = false;
let gananciaNetaDia = null;
let ultimasPropiedades = [];
let ultimaClaveElegida = null;

// Identifica la última carga pedida: si se cambia de fecha mientras otra consulta
// sigue en curso, la respuesta anterior se descarta.
let idCargaReporte = 0;

function formatearBs(valor) {
    const numero = Number(valor) || 0;
    return 'Bs ' + numero.toLocaleString('es-BO', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function formatearNumero(valor) {
    return (Number(valor) || 0).toLocaleString('es-BO');
}

function escaparHTML(texto) {
    const elemento = document.createElement('div');
    elemento.textContent = texto == null ? '' : String(texto);
    return elemento.innerHTML;
}

function obtenerCampo(objeto, ...nombres) {
    for (const nombre of nombres) {
        if (objeto && objeto[nombre] !== undefined && objeto[nombre] !== null) {
            return objeto[nombre];
        }
    }
    return '';
}

function obtenerClaveFecha(valor) {
    if (!valor) return null;

    if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
        return [
            valor.getFullYear(),
            String(valor.getMonth() + 1).padStart(2, '0'),
            String(valor.getDate()).padStart(2, '0')
        ].join('-');
    }

    const texto = String(valor).trim();

    let coincidencia = texto.match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/
    );

    if (coincidencia) {
        return [
            coincidencia[3],
            String(coincidencia[2]).padStart(2, '0'),
            String(coincidencia[1]).padStart(2, '0')
        ].join('-');
    }

    coincidencia = texto.match(
        /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/
    );

    if (coincidencia) {
        return [
            coincidencia[1],
            String(coincidencia[2]).padStart(2, '0'),
            String(coincidencia[3]).padStart(2, '0')
        ].join('-');
    }

    const fecha = new Date(texto);

    if (!Number.isNaN(fecha.getTime())) {
        return [
            fecha.getFullYear(),
            String(fecha.getMonth() + 1).padStart(2, '0'),
            String(fecha.getDate()).padStart(2, '0')
        ].join('-');
    }

    return null;
}

function convertirFechaTexto(valor) {
    if (!valor) return null;

    const texto = String(valor).trim();
    const coincidencia = texto.match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
    );

    if (!coincidencia) return null;

    return new Date(
        Number(coincidencia[3]),
        Number(coincidencia[2]) - 1,
        Number(coincidencia[1]),
        Number(coincidencia[4] || 0),
        Number(coincidencia[5] || 0),
        Number(coincidencia[6] || 0)
    );
}

function formatearFechaGarantia(valor) {
    if (!valor) return 'Sin fecha';

    const fecha = convertirFechaTexto(valor) || new Date(valor);

    if (Number.isNaN(fecha.getTime())) return String(valor);

    return fecha.toLocaleString('es-BO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

// -----------------------------------------------------------------------------
// Ventas
// -----------------------------------------------------------------------------

function marcaTiempoVenta(venta) {
    const fecha = convertirFechaTexto(venta.fecha) || new Date(venta.fecha);
    const tiempo = fecha.getTime();
    return Number.isNaN(tiempo) ? 0 : tiempo;
}

// De la venta más reciente a la más antigua. Si la hora coincide, desempata el
// código (lleva fecha y hora); los productos de una misma venta quedan juntos.
function ordenarVentasRecientes(ventas) {
    return [...ventas].sort((a, b) =>
        marcaTiempoVenta(b) - marcaTiempoVenta(a) ||
        String(b.codigoVenta || '').localeCompare(String(a.codigoVenta || ''))
    );
}

function agruparPorPropiedad(ventas) {
    const mapa = {};

    ventas.forEach(venta => {
        const propiedad = String(venta.propiedad || 'Sin propiedad').trim()
            || 'Sin propiedad';

        if (!mapa[propiedad]) {
            mapa[propiedad] = {
                propiedad,
                totalVentas: 0,
                ganancia: 0,
                cantidad: 0,
                ventas: []
            };
        }

        mapa[propiedad].ventas.push(venta);
        mapa[propiedad].totalVentas += Number(venta.total) || 0;
        mapa[propiedad].cantidad += Number(venta.cantidad) || 0;
    });

    return Object.values(mapa)
        .map(grupo => ({
            ...grupo,
            ganancia: calcularGanancia(grupo.totalVentas)
        }))
        .sort((a, b) => b.totalVentas - a.totalVentas);
}

function renderGananciaNeta() {
    const disponible = esAdminReporte && gananciaNetaDia !== null;
    tarjetaGanancia.classList.toggle('revelable', disponible);

    if (disponible) {
        tarjetaGanancia.setAttribute('role', 'button');
        tarjetaGanancia.setAttribute('tabindex', '0');
        tarjetaGanancia.setAttribute('aria-expanded', String(!gananciaNetaEl.hidden));
        tarjetaGanancia.title = 'Toca para ver la ganancia neta';
        gananciaNetaEl.innerHTML = `Ganancia neta: <strong>${formatearBs(gananciaNetaDia)}</strong>
            <span>Venta menos precio de agarre. Un producto sin agarre registrado cuenta su venta completa como ganancia.</span>`;
    } else {
        ['role', 'tabindex', 'aria-expanded', 'title'].forEach(a => tarjetaGanancia.removeAttribute(a));
        gananciaNetaEl.hidden = true;
        gananciaNetaEl.innerHTML = '';
    }
}

function alternarGananciaNeta() {
    if (!tarjetaGanancia.classList.contains('revelable')) return;
    gananciaNetaEl.hidden = !gananciaNetaEl.hidden;
    tarjetaGanancia.setAttribute('aria-expanded', String(!gananciaNetaEl.hidden));
}

tarjetaGanancia.addEventListener('click', alternarGananciaNeta);
tarjetaGanancia.addEventListener('keydown', evento => {
    if (evento.key === 'Enter' || evento.key === ' ') {
        evento.preventDefault();
        alternarGananciaNeta();
    }
});

propiedadesContainer.addEventListener('click', evento => {
    const boton = evento.target.closest('.prop-ganancia');
    if (!boton) return;
    const neta = boton.closest('.prop-card').querySelector('.prop-neta');
    neta.hidden = !neta.hidden;
    boton.setAttribute('aria-expanded', String(!neta.hidden));
});

Datos.esAdmin().then(admin => {
    esAdminReporte = admin;
    renderGananciaNeta();
    if (ultimasPropiedades.length) renderPropiedades(ultimasPropiedades);
}).catch(() => { /* sin permiso o sin red: la neta queda oculta */ });

function renderResumen(datos) {
    const resumen = datos.resumen || {};

    totalVentas.textContent = formatearBs(resumen.totalVentas || 0);
    ganancia.textContent = formatearBs(resumen.ganancia || 0);
    cantidad.textContent = formatearNumero(resumen.cantidad || 0);

    fechaReporte.innerHTML = datos.fecha
        ? `<i class="bi bi-calendar3"></i> Día registrado: ${escaparHTML(datos.fecha)}`
        : '<i class="bi bi-calendar-x"></i> Sin ventas';

    descripcion.textContent = datos.fecha
        ? `Ventas registradas el ${datos.fecha}`
        : 'No existen ventas registradas';
}

function renderPropiedades(propiedades) {
    ultimasPropiedades = propiedades;

    if (!propiedades.length) {
        propiedadesContainer.innerHTML = `
            <div class="estado p-4">
                <i class="bi bi-box-seam"></i>
                No hay ventas por propiedad.
            </div>`;
        return;
    }

    propiedadesContainer.innerHTML = propiedades.map(propiedad => `
        <article class="prop-card">
            <div class="prop-title">${escaparHTML(propiedad.propiedad)}</div>
            <div class="prop-meta">
                ${formatearNumero(propiedad.cantidad)} unidades ·
                ${propiedad.ventas.length} registros
            </div>
            <div class="prop-total">${formatearBs(propiedad.totalVentas)}</div>
            ${esAdminReporte && propiedad.gananciaNeta !== null && propiedad.gananciaNeta !== undefined ? `
                <div class="prop-sub">
                    <button type="button" class="prop-ganancia" aria-expanded="false">
                        Ganancia estimada: ${formatearBs(propiedad.ganancia)}
                    </button>
                </div>
                <div class="prop-neta" hidden>Ganancia neta: ${formatearBs(propiedad.gananciaNeta)}</div>
            ` : `
                <div class="prop-sub">
                    Ganancia estimada: ${formatearBs(propiedad.ganancia)}
                </div>`}
        </article>
    `).join('');
}

function partesDetalle(detalle) {
    const texto = String(detalle || '');
    const partes = texto.split(' - ');
    return { nombre: partes[0] || texto, tipo: partes.slice(1).join(' - ') };
}

function obtenerHora(fecha) {
    const texto = String(fecha || '');
    return texto.includes(' ') ? texto.split(' ')[1] : '';
}

function renderAnulados(anulados) {
    if (!anulados.length) {
        anuladosDelDia.innerHTML = '';
        return;
    }

    anuladosDelDia.innerHTML = `
        <h4 class="anulados-titulo">Anulados de este día</h4>
        <ul class="anulados-lista">
            ${anulados.map(item => {
                const { nombre, tipo } = partesDetalle(item.detalle);
                return `
                    <li class="anulado-item">
                        <div class="anulado-principal">
                            <span class="anulado-producto">${formatearNumero(item.cantidad)} × ${escaparHTML(nombre)}${tipo ? ` (${escaparHTML(tipo)})` : ''}</span>
                            <span class="anulado-total">${formatearBs(item.total)}</span>
                        </div>
                        <div class="anulado-meta">
                            ${escaparHTML(obtenerHora(item.fecha))} · ${escaparHTML(item.codigoVenta || '')}
                            ${item.motivo ? ` · ${escaparHTML(item.motivo)}` : ''}
                        </div>
                    </li>`;
            }).join('')}
        </ul>`;
}

function renderHistorial(propiedades) {
    const totalRegistros = propiedades.reduce(
        (total, propiedad) => total + propiedad.ventas.length,
        0
    );

    registros.textContent =
        `${totalRegistros} ${totalRegistros === 1 ? 'registro' : 'registros'}`;

    if (!propiedades.length) {
        historial.innerHTML = `
            <div class="estado">
                <i class="bi bi-inbox"></i>
                No existen ventas para el día seleccionado.
            </div>`;
        return;
    }

    historial.innerHTML = propiedades.map(propiedad => `
        <article class="hist-card">
            <div class="hist-header">
                <div>
                    <div class="prop-title">${escaparHTML(propiedad.propiedad)}</div>
                    <div class="prop-meta">
                        ${formatearNumero(propiedad.cantidad)} unidades ·
                        ${formatearBs(propiedad.totalVentas)}
                    </div>
                </div>
                <div class="text-end">
                    <div class="prop-title">${formatearBs(propiedad.totalVentas)}</div>
                    <div class="prop-meta">
                        Ganancia: ${formatearBs(propiedad.ganancia)}
                    </div>
                </div>
            </div>

            <div class="hist-body table-responsive">
                <table class="hist-table">
                    <thead>
                        <tr>
                            <th>Código</th>
                            <th>Hora</th>
                            <th>Producto</th>
                            <th>Cantidad</th>
                            <th>Precio</th>
                            <th>Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${ordenarVentasRecientes(propiedad.ventas).map(venta => {
                            const { nombre, tipo } = partesDetalle(venta.detalle);
                            const hora = obtenerHora(venta.fecha);
                            const codigo = String(venta.codigoVenta || '');

                            return `
                                <tr>
                                    <td>
                                        ${venta.detalleId ? `
                                            <button type="button" class="codigo-accion"
                                                    data-codigo="${encodeURIComponent(codigo)}"
                                                    title="Corregir esta venta">
                                                <i class="bi bi-pencil-square" aria-hidden="true"></i>
                                                <span class="codigo">${escaparHTML(codigo)}</span>
                                            </button>
                                        ` : `<span class="codigo">${escaparHTML(codigo)}</span>`}
                                        <span class="cliente-venta${!venta.cliente || venta.cliente === 'S/N' ? ' sin-nombre' : ''}">
                                            <i class="bi bi-person" aria-hidden="true"></i> ${escaparHTML(venta.cliente || 'S/N')}
                                        </span>
                                    </td>
                                    <td>${escaparHTML(hora)}</td>
                                    <td>
                                        <div class="producto">${escaparHTML(nombre)}</div>
                                        ${tipo
                                            ? `<span class="tipo">${escaparHTML(tipo)}</span>`
                                            : ''}
                                    </td>
                                    <td>${formatearNumero(venta.cantidad)}</td>
                                    <td><span class="monto">${formatearBs(venta.precioUnitario)}</span></td>
                                    <td><span class="monto total">${formatearBs(venta.total)}</span></td>
                                </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </article>
    `).join('');
}

// -----------------------------------------------------------------------------
// Garantías
// -----------------------------------------------------------------------------

function obtenerFechaGarantia(garantia) {
    return obtenerCampo(
        garantia,
        'Fecha',
        'fecha',
        'Fecha registro',
        'fechaRegistro'
    );
}

function obtenerEstadoGarantia(garantia) {
    const estado = String(
        obtenerCampo(garantia, 'Estado', 'estado') || 'Pendiente'
    ).trim().toLowerCase();

    return estado === 'devuelto' ? 'Devuelto' : 'Pendiente';
}

function obtenerMontoGarantia(garantia) {
    return Number(obtenerCampo(
        garantia,
        'Monto garantía',
        'montoGarantia',
        'monto',
        'Monto'
    )) || 0;
}

function obtenerCantidadGarantia(garantia) {
    return Number(obtenerCampo(garantia, 'Cantidad', 'cantidad')) || 0;
}

// "1 caja + 3 botellas". Las garantías nuevas guardan botellas y sus botellas por
// caja; las antiguas (sin ese dato) se registraron contando cajas.
function textoCantidadGarantia(garantia) {
    const cantidad = obtenerCantidadGarantia(garantia);
    const plural = (n, uno, varios) => `${formatearNumero(n)} ${n === 1 ? uno : varios}`;
    const registro = garantia.UnidadesCajaRegistro;
    const porCajaProducto = Number(garantia.UnidadesPaquete) || 1;

    if (registro !== null && registro !== undefined) {
        const tamano = Number(registro) || 1;
        if (tamano <= 1) return plural(cantidad, 'unidad', 'unidades');
        const cajas = Math.floor(cantidad / tamano);
        const sueltas = cantidad - cajas * tamano;
        return [cajas ? plural(cajas, 'caja', 'cajas') : '', sueltas ? plural(sueltas, 'botella', 'botellas') : '']
            .filter(Boolean).join(' + ') || '0 botellas';
    }
    return porCajaProducto > 1 ? plural(cantidad, 'caja', 'cajas') : plural(cantidad, 'unidad', 'unidades');
}

function renderGarantias(garantiasDelDia, fechaVisible) {
    const unidades = garantiasDelDia.reduce(
        (total, garantia) => total + obtenerCantidadGarantia(garantia),
        0
    );

    const monto = garantiasDelDia.reduce(
        (total, garantia) => total + obtenerMontoGarantia(garantia),
        0
    );

    // Una garantía puede traer varios productos (una fila por producto): se cuentan códigos
    const codigos = new Set(garantiasDelDia.map(garantia =>
        String(obtenerCampo(garantia, 'Código garantía', 'codigoGarantia', 'codigo'))));
    totalGarantias.textContent = formatearNumero(codigos.size);
    cantidadGarantias.textContent = formatearNumero(unidades);
    montoGarantias.textContent = formatearBs(monto);

    descripcionGarantias.textContent = fechaVisible
        ? `Garantías registradas el ${fechaVisible}`
        : 'No hay una fecha de reporte disponible';

    if (!garantiasDelDia.length) {
        listaGarantiasReporte.innerHTML = `
            <div class="estado">
                <i class="bi bi-shield-check"></i>
                No se registraron garantías en este día.
            </div>`;
        return;
    }

    listaGarantiasReporte.innerHTML = garantiasDelDia.map(garantia => {
        const codigo = obtenerCampo(
            garantia, 'Código garantía', 'codigoGarantia', 'codigo'
        );
        const producto = obtenerCampo(garantia, 'Producto', 'producto')
            || 'Sin producto';
        const garante = obtenerCampo(garantia, 'Garante', 'garante')
            || 'Sin garante';
        const celular = obtenerCampo(
            garantia,
            'Celular',
            'celular',
            'Número de celular',
            'numeroCelular'
        ) || 'No registrado';
        const cantidad = obtenerCantidadGarantia(garantia);
        const monto = obtenerMontoGarantia(garantia);
        const fecha = obtenerFechaGarantia(garantia);
        const estado = obtenerEstadoGarantia(garantia);

        return `
            <article class="garantia-reporte">
                <div class="garantia-reporte-header">
                    <div>
                        <div class="garantia-reporte-producto">
                            ${escaparHTML(producto)}
                        </div>
                        <div class="garantia-reporte-codigo">
                            Código: ${escaparHTML(codigo || 'Sin código')}
                        </div>
                    </div>
                    <span class="garantia-reporte-estado">
                        ${escaparHTML(estado)}
                    </span>
                </div>

                <div class="garantia-reporte-datos">
                    <div>
                        <span class="garantia-reporte-etiqueta">Garante</span>
                        <span class="garantia-reporte-valor">${escaparHTML(garante)}</span>
                    </div>
                    <div>
                        <span class="garantia-reporte-etiqueta">Celular</span>
                        <span class="garantia-reporte-valor">${escaparHTML(celular)}</span>
                    </div>
                    <div>
                        <span class="garantia-reporte-etiqueta">Cantidad</span>
                        <span class="garantia-reporte-valor">${escaparHTML(textoCantidadGarantia(garantia))}</span>
                    </div>
                    <div>
                        <span class="garantia-reporte-etiqueta">Monto de garantía</span>
                        <span class="garantia-reporte-valor garantia-reporte-monto">${formatearBs(monto)}</span>
                    </div>
                    <div>
                        <span class="garantia-reporte-etiqueta">Fecha y hora</span>
                        <span class="garantia-reporte-valor">${escaparHTML(formatearFechaGarantia(fecha))}</span>
                    </div>
                </div>
            </article>`;
    }).join('');
}

async function cargarGarantiasDelDia(fechaClaveReporte, fechaVisible) {
    const idCarga = idCargaReporte;

    try {
        const datos = await Datos.garantiasPorFecha(fechaClaveReporte);

        if (idCarga !== idCargaReporte) return;

        if (!Array.isArray(datos)) {
            throw new Error(
                datos.message || datos.mensaje || 'La API no devolvió una lista de garantías.'
            );
        }

        const garantiasDelDia = datos.filter(garantia => {
            return obtenerClaveFecha(obtenerFechaGarantia(garantia)) === fechaClaveReporte;
        });

        renderGarantias(garantiasDelDia, fechaVisible);
    } catch (error) {
        if (idCarga !== idCargaReporte) return;

        console.error('Error al cargar garantías:', error);

        totalGarantias.textContent = '—';
        cantidadGarantias.textContent = '—';
        montoGarantias.textContent = '—';
        descripcionGarantias.textContent = 'No se pudieron cargar las garantías';

        listaGarantiasReporte.innerHTML = `
            <div class="estado">
                <i class="bi bi-exclamation-circle"></i>
                ${escaparHTML(error.message || 'Error al consultar las garantías.')}
            </div>`;
    }
}

// -----------------------------------------------------------------------------
// Carga general del reporte
// -----------------------------------------------------------------------------

// Bloques de muestra con la forma del reporte mientras llegan los datos
const lineaEsqueleto = (ancho, alto) =>
    `<span class="esqueleto-linea" style="width: ${ancho};${alto ? ` height: ${alto};` : ''}"></span>`;

function mostrarEsqueletos() {
    [totalVentas, ganancia, cantidad].forEach(el => { el.innerHTML = lineaEsqueleto('7rem', '30px'); });
    [totalGarantias, montoGarantias].forEach(el => { el.innerHTML = lineaEsqueleto('5rem', '24px'); });

    propiedadesContainer.innerHTML = `
        <article class="prop-card esqueleto" aria-hidden="true">
            ${lineaEsqueleto('45%', '18px')}
            <div class="mt-2">${lineaEsqueleto('60%')}</div>
            <div class="mt-3">${lineaEsqueleto('55%', '30px')}</div>
            <div class="mt-2">${lineaEsqueleto('70%')}</div>
        </article>`.repeat(3);

    historial.innerHTML = '<span class="visually-hidden" role="status">Cargando ventas...</span>' + `
        <article class="hist-card esqueleto" aria-hidden="true">
            <div class="hist-header">
                <div class="flex-grow-1">${lineaEsqueleto('30%', '18px')}<div class="mt-2">${lineaEsqueleto('45%')}</div></div>
                ${lineaEsqueleto('6rem', '18px')}
            </div>
            <div class="hist-body">
                ${`<div class="py-3">${lineaEsqueleto('100%')}</div>`.repeat(3)}
            </div>
        </article>`.repeat(2);

    listaGarantiasReporte.innerHTML = `
        <article class="garantia-reporte esqueleto" aria-hidden="true">
            ${lineaEsqueleto('50%', '18px')}
            <div class="mt-2">${lineaEsqueleto('35%')}</div>
            <div class="garantia-reporte-datos">
                ${`<div>${lineaEsqueleto('50%')}<div class="mt-2">${lineaEsqueleto('75%')}</div></div>`.repeat(4)}
            </div>
        </article>`.repeat(2);
}

// Sin fecha elegida se muestra el último día registrado.
async function cargarReporte(claveElegida = null) {
    const idCarga = ++idCargaReporte;

    ultimaClaveElegida = claveElegida;
    btnUltimoDia.hidden = !claveElegida;

    try {
        mostrarEsqueletos();
        descripcionGarantias.textContent = 'Cargando garantías...';

        const datos = await Datos.reporteDia(claveElegida);

        if (idCarga !== idCargaReporte) return;

        if (datos.success === false) {
            throw new Error(datos.message || 'Error al obtener el reporte.');
        }

        const ventas = Array.isArray(datos.ventas) ? datos.ventas : [];

        // El servidor calcula la ganancia como venta menos costo (ganancia neta);
        // se guarda aparte y la que se muestra pasa a ser el 3% de la venta.
        const desdeServidor = Array.isArray(datos.propiedades) && datos.propiedades.length > 0;
        const netaDia = Number(datos.resumen && datos.resumen.ganancia);
        gananciaNetaDia = datos.resumen && Number.isFinite(netaDia) ? netaDia : null;

        const propiedades = (desdeServidor ? datos.propiedades : agruparPorPropiedad(ventas))
            .map(propiedad => ({
                ...propiedad,
                gananciaNeta: desdeServidor && Number.isFinite(Number(propiedad.ganancia)) ? Number(propiedad.ganancia) : null,
                ganancia: calcularGanancia(propiedad.totalVentas)
            }));

        datos.resumen = {
            ...(datos.resumen || {}),
            ganancia: calcularGanancia(datos.resumen && datos.resumen.totalVentas)
        };

        reporteActual = { ...datos, ventas };

        gananciaNetaEl.hidden = true;
        renderResumen(datos);
        renderGananciaNeta();
        renderPropiedades(propiedades);
        renderHistorial(propiedades);
        renderAnulados(Array.isArray(datos.anulados) ? datos.anulados : []);

        const fechaClaveReporte = obtenerClaveFecha(datos.fecha);

        inputFechaReporte.value = fechaClaveReporte || '';

        if (fechaClaveReporte) {
            await cargarGarantiasDelDia(fechaClaveReporte, datos.fecha);
        } else {
            renderGarantias([], '');
        }
    } catch (error) {
        if (idCarga !== idCargaReporte) return;

        console.error('Error al cargar reporte:', error);

        fechaReporte.innerHTML =
            '<i class="bi bi-exclamation-triangle"></i> Error al cargar';
        descripcion.textContent = 'No se pudo obtener el reporte';

        // No dejar a la vista los importes de la fecha anterior
        reporteActual = null;
        gananciaNetaDia = null;
        renderGananciaNeta();
        anuladosDelDia.innerHTML = '';
        totalVentas.textContent = '—';
        ganancia.textContent = '—';
        cantidad.textContent = '—';
        registros.textContent = '—';
        totalGarantias.textContent = '—';
        cantidadGarantias.textContent = '—';
        montoGarantias.textContent = '—';
        descripcionGarantias.textContent = 'No se pudieron cargar las garantías';

        historial.innerHTML = `
            <div class="estado">
                <i class="bi bi-exclamation-circle"></i>
                ${escaparHTML(error.message || 'No se pudieron cargar las ventas.')}
            </div>`;

        propiedadesContainer.innerHTML = `
            <div class="estado p-4">
                <i class="bi bi-exclamation-circle"></i>
                No se pudieron cargar los datos.
            </div>`;

        listaGarantiasReporte.innerHTML = `
            <div class="estado">
                <i class="bi bi-exclamation-circle"></i>
                No se pudieron cargar las garantías.
            </div>`;
    }
}

// -----------------------------------------------------------------------------
// Correcciones de ventas
// -----------------------------------------------------------------------------

let ventaAbierta = null;
let accionPendiente = null;
let procesandoCorreccion = false;

function abrirVenta(codigo) {
    const lineas = (reporteActual ? reporteActual.ventas : [])
        .filter(venta => venta.codigoVenta === codigo && venta.detalleId);
    if (!lineas.length) return;

    ventaAbierta = {
        codigo,
        ventaId: lineas[0].ventaId,
        hora: obtenerHora(lineas[0].fecha),
        claveFecha: obtenerClaveFecha(reporteActual.fecha),
        lineas
    };
    renderVistaVenta();
    dialogoVenta.showModal();
}

function cabeceraDialogo(titulo, subtitulo) {
    return `
        <header class="dialogo-cabecera">
            <div>
                <h3 class="dialogo-titulo">${escaparHTML(titulo)}</h3>
                <div class="dialogo-subtitulo">${escaparHTML(subtitulo)}</div>
            </div>
            <button type="button" class="boton boton-icono boton-neutro" data-accion="cerrar" aria-label="Cerrar">
                ${icono('cerrar')}
            </button>
        </header>`;
}

function renderVistaVenta() {
    const { codigo, hora, lineas } = ventaAbierta;
    const total = lineas.reduce((suma, linea) => suma + Number(linea.total), 0);

    dialogoVenta.innerHTML = `
        ${cabeceraDialogo('Corregir venta', `${codigo} · ${hora}`)}
        <div class="dialogo-cuerpo">
            ${lineas.map((linea, indice) => {
                const { nombre, tipo } = partesDetalle(linea.detalle);
                return `
                    <article class="correccion-linea" data-indice="${indice}">
                        <div class="correccion-producto">${escaparHTML(nombre)}</div>
                        <div class="correccion-tipo">${escaparHTML([tipo, linea.propiedad].filter(Boolean).join(' · '))}</div>
                        <div class="correccion-campos">
                            <label>Cantidad
                                <input type="number" class="campo-cantidad" min="1" step="1" inputmode="numeric" value="${Number(linea.cantidad)}">
                            </label>
                            <label>Precio (Bs)
                                <input type="number" class="campo-precio" min="0.01" step="0.01" inputmode="decimal" value="${Number(linea.precioUnitario).toFixed(2)}">
                            </label>
                            <div class="correccion-subtotal">
                                <span>Total</span>
                                <strong class="valor-subtotal">${formatearBs(linea.total)}</strong>
                            </div>
                        </div>
                        <div class="correccion-acciones">
                            ${lineas.length > 1
                                ? `<button type="button" class="boton boton-chico boton-peligro-suave" data-accion="anular-linea">${icono('anular')} Anular producto</button>`
                                : ''}
                            <button type="button" class="boton boton-chico boton-principal" data-accion="guardar-linea" disabled>${icono('guardar')} Guardar cambios</button>
                        </div>
                    </article>`;
            }).join('')}
        </div>
        <footer class="dialogo-pie">
            <div class="dialogo-total">Total de la venta: <strong>${formatearBs(total)}</strong></div>
            <div class="dialogo-pie-acciones">
                <button type="button" class="boton boton-info" data-accion="mover-fecha">${icono('fecha')} Cambiar fecha</button>
                <button type="button" class="boton boton-peligro-suave" data-accion="anular-venta">${icono('anular')} Anular venta completa</button>
            </div>
        </footer>`;
}

// 'YYYY-MM-DD' desplazada n días
function sumarDias(clave, dias) {
    const [a, m, d] = clave.split('-').map(Number);
    return obtenerClaveFecha(new Date(a, m - 1, d + dias));
}

function textoFechaLarga(clave) {
    const [a, m, d] = clave.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-BO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function leerLinea(articulo) {
    return {
        cantidad: Number(articulo.querySelector('.campo-cantidad').value),
        precio: Number(articulo.querySelector('.campo-precio').value)
    };
}

function lineaEsValida({ cantidad, precio }) {
    return Number.isInteger(cantidad) && cantidad >= 1 && Number.isFinite(precio) && precio > 0;
}

function actualizarLinea(articulo) {
    const linea = ventaAbierta.lineas[Number(articulo.dataset.indice)];
    const valores = leerLinea(articulo);
    const valida = lineaEsValida(valores);
    const cambio = valores.cantidad !== Number(linea.cantidad)
        || Math.abs(valores.precio - Number(linea.precioUnitario)) >= 0.005;

    articulo.querySelector('.valor-subtotal').textContent =
        valida ? formatearBs(valores.cantidad * valores.precio) : '—';
    articulo.querySelector('[data-accion="guardar-linea"]').disabled = !(valida && cambio);
}

function pedirConfirmacion({ titulo, texto, boton, peligro, ejecutar, campoExtra = '', ejemploMotivo = 'Ej. el cliente devolvió el producto', iconoBoton = '' }) {
    accionPendiente = { ejecutar };

    dialogoVenta.innerHTML = `
        ${cabeceraDialogo(titulo, ventaAbierta.codigo)}
        <div class="dialogo-cuerpo">
            <p class="confirmacion-texto">${escaparHTML(texto)}</p>
            ${campoExtra}
            <label class="confirmacion-campo">Motivo
                <textarea id="correccionMotivo" rows="2" maxlength="300" placeholder="${escaparHTML(ejemploMotivo)}"></textarea>
            </label>
            <label class="confirmacion-campo">Tu PIN
                <input type="password" id="correccionPin" maxlength="6" inputmode="numeric" autocomplete="off">
            </label>
            <div id="correccionError" class="confirmacion-error" role="alert" hidden></div>
        </div>
        <footer class="dialogo-pie dialogo-pie-fin">
            <button type="button" class="boton boton-neutro" data-accion="volver">${icono('volver')} Volver</button>
            <button type="button" id="btnConfirmarCorreccion" class="boton ${peligro ? 'boton-peligro' : 'boton-principal'}" data-accion="confirmar">${icono(iconoBoton || (peligro ? 'anular' : 'confirmar'))} ${escaparHTML(boton)}</button>
        </footer>`;

    (document.getElementById('correccionFecha') || document.getElementById('correccionMotivo')).focus();
}

function mostrarErrorCorreccion(texto) {
    const error = document.getElementById('correccionError');
    error.textContent = texto;
    error.hidden = false;
}

async function confirmarCorreccion() {
    if (procesandoCorreccion || !accionPendiente) return;

    const motivo = document.getElementById('correccionMotivo').value.trim();
    const inputPin = document.getElementById('correccionPin');
    const boton = document.getElementById('btnConfirmarCorreccion');

    const inputFecha = document.getElementById('correccionFecha');
    if (inputFecha && (!inputFecha.value || !inputFecha.checkValidity())) {
        mostrarErrorCorreccion('Elige una fecha válida, que no sea posterior a hoy.');
        return;
    }
    if (inputFecha && inputFecha.value === ventaAbierta.claveFecha) {
        mostrarErrorCorreccion('La venta ya figura en esa fecha. Elige otro día.');
        return;
    }
    if (!motivo) {
        mostrarErrorCorreccion('Escribe el motivo de la corrección.');
        return;
    }
    if (!/^\d{6}$/.test(inputPin.value)) {
        mostrarErrorCorreccion('Escribe tu PIN de 6 dígitos.');
        return;
    }

    const textoBoton = boton.innerHTML;
    procesandoCorreccion = true;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';

    try {
        const resultado = await Datos.verificarPin(inputPin.value);
        if (resultado.bloqueado) {
            window.location.replace('./index.html');
            return;
        }
        if (!resultado.ok) {
            inputPin.value = '';
            inputPin.focus();
            mostrarErrorCorreccion(`PIN incorrecto. Te quedan ${resultado.restantes} intento(s).`);
            return;
        }

        await accionPendiente.ejecutar(motivo);

        accionPendiente = null;
        dialogoVenta.close();
        cargarReporte(ultimaClaveElegida);
    } catch (error) {
        console.error('Error al corregir la venta:', error);
        mostrarErrorCorreccion(
            error instanceof Datos.ErrorDatos
                ? error.message
                : 'No se pudo confirmar el cambio. Revisa tu conexión y recarga el reporte antes de reintentar.'
        );
    } finally {
        procesandoCorreccion = false;
        boton.disabled = false;
        boton.innerHTML = textoBoton;
    }
}

historial.addEventListener('click', evento => {
    const boton = evento.target.closest('.codigo-accion');
    if (boton) abrirVenta(decodeURIComponent(boton.dataset.codigo));
});

dialogoVenta.addEventListener('input', evento => {
    const articulo = evento.target.closest('.correccion-linea');
    if (articulo) actualizarLinea(articulo);
});

dialogoVenta.addEventListener('cancel', evento => {
    if (procesandoCorreccion) evento.preventDefault();
});

dialogoVenta.addEventListener('click', evento => {
    const control = evento.target.closest('[data-accion]');
    if (!control || procesandoCorreccion) return;

    const accion = control.dataset.accion;
    const articulo = control.closest('.correccion-linea');
    const linea = articulo ? ventaAbierta.lineas[Number(articulo.dataset.indice)] : null;
    const nombre = linea ? partesDetalle(linea.detalle).nombre : '';

    if (accion === 'cerrar') {
        dialogoVenta.close();
    } else if (accion === 'volver') {
        accionPendiente = null;
        renderVistaVenta();
    } else if (accion === 'confirmar') {
        confirmarCorreccion();
    } else if (accion === 'anular-venta') {
        const { ventaId } = ventaAbierta;
        pedirConfirmacion({
            titulo: 'Anular venta completa',
            texto: 'La venta dejará de contar en los totales y quedará registrada como anulada.',
            boton: 'Anular venta',
            peligro: true,
            ejecutar: motivo => Datos.anularVenta(ventaId, motivo)
        });
    } else if (accion === 'mover-fecha') {
        const { ventaId, claveFecha, hora } = ventaAbierta;
        const hoy = obtenerClaveFecha(new Date());
        pedirConfirmacion({
            titulo: 'Cambiar fecha de la venta',
            texto: `Registrada el ${textoFechaLarga(claveFecha)} a las ${hora}. ` +
                'Pasará al día que elijas como la última venta de esa jornada (23:59). Su código no cambia.',
            boton: 'Cambiar fecha',
            iconoBoton: 'fecha',
            peligro: false,
            ejemploMotivo: 'Ej. se vendió anoche pasadas las 12',
            campoExtra: `
                <label class="confirmacion-campo">Nueva fecha
                    <input type="date" id="correccionFecha" value="${sumarDias(claveFecha, -1)}" max="${hoy}" required>
                </label>`,
            ejecutar: motivo => Datos.moverVenta(ventaId, document.getElementById('correccionFecha').value, motivo)
        });
    } else if (accion === 'anular-linea') {
        pedirConfirmacion({
            titulo: 'Anular producto',
            texto: `Se quitará "${nombre}" de esta venta (${formatearBs(linea.total)}).`,
            boton: 'Anular producto',
            peligro: true,
            ejecutar: motivo => Datos.anularLineaVenta(linea.detalleId, motivo)
        });
    } else if (accion === 'guardar-linea') {
        const { cantidad, precio } = leerLinea(articulo);
        pedirConfirmacion({
            titulo: 'Guardar cambios',
            texto: `"${nombre}": de ${formatearNumero(linea.cantidad)} × ${formatearBs(linea.precioUnitario)} a ${formatearNumero(cantidad)} × ${formatearBs(precio)}.`,
            boton: 'Guardar cambios',
            iconoBoton: 'guardar',
            peligro: false,
            ejecutar: motivo => Datos.editarLineaVenta(linea.detalleId, cantidad, precio, motivo)
        });
    }
});

inputFechaReporte.max = obtenerClaveFecha(new Date());

// En escritorio, un clic en cualquier parte del campo abre el calendario.
inputFechaReporte.addEventListener('click', () => {
    try { inputFechaReporte.showPicker(); } catch (error) { /* navegador sin soporte */ }
});

inputFechaReporte.addEventListener('change', () => {
    // Al teclear, el año pasa por valores incompletos que quedan fuera de min/max.
    if (inputFechaReporte.value && !inputFechaReporte.checkValidity()) return;
    cargarReporte(inputFechaReporte.value || null);
});

btnUltimoDia.addEventListener('click', () => cargarReporte());

// reportes.html?fecha=AAAA-MM-DD abre ese día (desde el Reporte mensual)
document.addEventListener('DOMContentLoaded', () => {
    const pedida = new URLSearchParams(location.search).get('fecha');
    const valida = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) && pedida <= obtenerClaveFecha(new Date());
    if (valida) inputFechaReporte.value = pedida;
    cargarReporte(valida ? pedida : null);
});
