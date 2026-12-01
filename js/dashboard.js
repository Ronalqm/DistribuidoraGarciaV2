'use strict';
// -----------------------------------------------------------------------------
// Reporte mensual (dashboard.html). Datos: reporte_mensual (db/reporte_mensual.sql).
// Filtros que afectan a toda la vista: período, propiedad y comparar con el
// período anterior. Se recuerdan en este dispositivo.
// -----------------------------------------------------------------------------

Datos.requerirSesion();

// Ganancia estimada: el mismo 3% que usa Reportes
const PORCENTAJE_GANANCIA = 0.03;
const DIAS_SEMANA = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DIAS_PLURAL = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];
const DIAS_CORTOS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MAX_PROPIEDADES = 6;          // colores propios; el resto va en "Otras"
const SIN_VENTA_VISIBLES = 5;
const CLAVE_FILTROS = 'reporte_mensual_filtros';

const tooltip = document.getElementById('tooltipDash');

const estado = {
    periodo: 'mes', desde: '', hasta: '', propiedad: '', comparar: true,
    metricaDias: 'total', vistaProductos: 'top', vistaMeses: 'propiedades', tipoGanancia: 'estimada'
};
let datos = null;
let esAdmin = false;
let idCarga = 0;

// -----------------------------------------------------------------------------
// Formato
// -----------------------------------------------------------------------------

function bs(valor, decimales = 2) {
    return 'Bs ' + (Number(valor) || 0).toLocaleString('es-BO', {
        minimumFractionDigits: decimales,
        maximumFractionDigits: decimales
    });
}

const numero = (valor, decimales = 0) => (Number(valor) || 0).toLocaleString('es-BO', {
    minimumFractionDigits: decimales, maximumFractionDigits: decimales
});

function porcentaje(valor) {
    const p = Math.abs(valor * 100);
    return (p >= 10 ? Math.round(p) : p.toFixed(1).replace('.', ',')) + ' %';
}

function escaparHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const dos = n => String(n).padStart(2, '0');
const claveDia = f => `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;

function fecha(clave) {
    const [a, m, d] = String(clave).slice(0, 10).split('-').map(Number);
    return new Date(a, m - 1, d);
}

const fechaCorta = clave => fecha(clave).toLocaleDateString('es-BO', { day: '2-digit', month: '2-digit' });
const fechaLarga = clave => fecha(clave).toLocaleDateString('es-BO', { weekday: 'long', day: 'numeric', month: 'long' });
const fechaMedia = clave => fecha(clave).toLocaleDateString('es-BO', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '');

function nombreMes(clave) {
    const [a, m] = clave.split('-').map(Number);
    const texto = new Date(a, m - 1, 1).toLocaleDateString('es-BO', { month: 'short' }).replace('.', '');
    return texto.charAt(0).toUpperCase() + texto.slice(1) + ' ' + String(a).slice(2);
}

const nombreMesLargo = d => d.toLocaleDateString('es-BO', { month: 'long', year: 'numeric' });

// "12 paquetes + 3 unid." a partir de las unidades vendidas y el tamaño del paquete
function enPaquetes(unidades, porPaquete) {
    const total = Math.round(Number(unidades) || 0);
    const tamano = Math.max(1, Math.round(Number(porPaquete) || 1));
    const plural = (n, uno, varios) => `${n.toLocaleString('es-BO')} ${n === 1 ? uno : varios}`;
    if (tamano === 1) return plural(total, 'unidad', 'unidades');
    const paquetes = Math.floor(total / tamano);
    const sueltas = total - paquetes * tamano;
    if (!paquetes) return plural(sueltas, 'unidad', 'unidades');
    return plural(paquetes, 'paquete', 'paquetes') + (sueltas ? ` + ${suletas} unid.` : '');
}

// Cambio frente al período anterior: flecha + porcentaje (el color acompaña, no reemplaza)
function deltaHTML(actual, anterior) {
    if (!estado.comparar) return '';
    const a = Number(actual) || 0;
    const b = Number(anterior) || 0;
    if (!b) return a ? '<span class="delta igual">Nuevo</span>' : '';
    const cambio = (a - b) / b;
    if (Math.abs(cambio) < 0.005) return '<span class="delta igual">= Igual</span>';
    const texto = porcentaje(cambio).replace(' ', '');
    return cambio > 0
        ? `<span class="delta sube" aria-label="Subió ${texto}">▲ ${texto}</span>`
        : `<span class="delta baja" aria-label="Bajó ${texto}">▼ ${texto}</span>`;
}

function diasEntre(desde, hasta) {
    return Math.round((fecha(hasta) - fecha(desde)) / 86400000);
}

function rutaImagen(nombre) {
    return './Imagenes productos/' + encodeURIComponent(nombre) + '.jpg';
}

// Tope "redondo" del eje: 1, 2, 2.5 o 5 por potencia de 10
function topeRedondo(maximo) {
    if (maximo <= 0) return 1;
    const potencia = Math.pow(10, Math.floor(Math.log10(maximo)));
    for (const paso of [1, 2, 2.5, 5, 10]) {
        if (paso * potencia >= maximo) return paso * potencia;
    }
    return 10 * potencia;
}

// Montos escritos con coma o punto, hasta 2 decimales (NaN si no es válido)
function leerMonto(texto) {
    const t = String(texto ?? '').trim().replace(/\s/g, '').replace(',', '.');
    if (t === '') return 0;
    return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

// -----------------------------------------------------------------------------
// Gráfico de barras verticales
//   datos: [{ etiqueta, valor, tip, clase?, marca?, ref?, fecha? }]
//   ref: valor del período anterior (marca gris); fecha: tocar abre ese día
// -----------------------------------------------------------------------------

function graficoBarras(contenedor, datosGrafico, { cadaEtiqueta = 1, valores = false, promedio = null, formatoEje = v => bs(v, 0) } = {}) {
    const maximo = Math.max(...datosGrafico.map(d => Math.max(d.valor, d.ref || 0)), promedio || 0);
    const tope = topeRedondo(maximo);
    const pct = v => `${Math.max(0, Math.min(100, (v / tope) * 100))}%`;

    const guias = [0, 0.5, 1].map(f => `
        <div class="grafico-guia" style="bottom: ${f * 100}%"><span>${formatoEje(tope * f)}</span></div>`).join('');

    const barras = datosGrafico.map((d, i) => `
        <div class="barra-col">
            ${valores && d.valor > 0 ? `<div class="barra-valor">${escaparHTML(d.valorTexto ?? bs(d.valor, 0))}</div>` : ''}
            ${d.ref > 0 ? `<span class="barra-ref" style="bottom: ${pct(d.ref)}" aria-hidden="true"></span>` : ''}
            <div class="barra${d.valor > 0 ? (d.clase ? ' ' + d.clase : '') : ' cero'}${d.fecha ? ' enlace' : ''}"
                 style="height: ${d.valor > 0 ? `max(2px, ${pct(d.valor)})` : '0'}"
                 tabindex="0" role="${d.fecha ? 'link' : 'img'}" aria-label="${escaparHTML(d.tip.replace(/<[^>]+>/g, ' '))}"
                 data-indice="${i}"${d.fecha ? ` data-fecha="${d.fecha}"` : ''}></div>
        </div>`).join('');

    const lineaPromedio = promedio > 0 ? `
        <div class="grafico-promedio" style="bottom: ${pct(promedio)}"><span>Promedio ${formatoEje(promedio)}</span></div>` : '';

    const eje = datosGrafico.map((d, i) => `
        <span>${i % cadaEtiqueta === 0 ? escaparHTML(d.etiqueta) : ''}${d.marca || ''}</span>`).join('');

    contenedor.innerHTML = `
        <div class="grafico">${guias}<div class="grafico-barras">${barras}</div>${lineaPromedio}</div>
        <div class="eje-x" aria-hidden="true">${eje}</div>`;
    contenedor._datos = datosGrafico;
}

// Tooltip compartido: al pasar el cursor, al tocar o con el teclado
const CON_TOOLTIP = '.barra, .segmento, .punto, .calor-celda.con, .barra-pila';

function mostrarTooltip(elemento) {
    const datosTip = elemento.closest('[id]')._datos;
    const item = datosTip && datosTip[Number(elemento.dataset.indice)];
    if (!item) return;
    tooltip.innerHTML = item.tip;
    tooltip.hidden = false;
    const caja = elemento.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 130, Math.max(130, caja.left + caja.width / 2));
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${Math.max(caja.top, 70)}px`;
}

document.addEventListener('pointerover', e => {
    const elemento = e.target.closest(CON_TOOLTIP);
    if (elemento) mostrarTooltip(elemento);
});
document.addEventListener('pointerout', e => {
    if (e.target.closest(CON_TOOLTIP)) tooltip.hidden = true;
});
document.addEventListener('focusin', e => {
    if (e.target.matches(CON_TOOLTIP)) mostrarTooltip(e.target);
});
document.addEventListener('focusout', () => { tooltip.hidden = true; });
window.addEventListener('scroll', () => { tooltip.hidden = true; }, { passive: true });

// -----------------------------------------------------------------------------
// Período
// -----------------------------------------------------------------------------

function periodoElegido() {
    const hoy = new Date();
    const hoyClave = claveDia(hoy);
    const primero = (a, m) => new Date(a, m, 1);
    const ultimo = (a, m) => new Date(a, m + 1, 0);
    switch (estado.periodo) {
        case 'mes_anterior': {
            const ini = primero(hoy.getFullYear(), hoy.getMonth() - 1);
            return {
                desde: claveDia(ini), hasta: claveDia(ultimo(ini.getFullYear(), ini.getMonth())),
                compararDesde: claveDia(primero(ini.getFullYear(), ini.getMonth() - 1)),
                etiqueta: nombreMesLargo(ini)
            };
        }
        case '30':
        case '90': {
            const dias = Number(estado.periodo);
            return { desde: claveDia(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - dias + 1)), hasta: hoyClave, compararDesde: null, etiqueta: `Últimos ${dias} días` };
        }
        case 'rango': {
            let desde = estado.desde || claveDia(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 6));
            let hasta = estado.hasta || hoyClave;
            if (hasta > hoyClave) hasta = hoyClave;
            if (desde > hasta) [desde, hasta] = [hasta, desde];
            return { desde, hasta, compararDesde: null, etiqueta: 'Fechas elegidas' };
        }
        default: {
            const ini = primero(hoy.getFullYear(), hoy.getMonth());
            return {
                desde: claveDia(ini), hasta: hoyClave,
                compararDesde: claveDia(primero(hoy.getFullYear(), hoy.getMonth() - 1)),
                etiqueta: `Este mes (${ini.toLocaleDateString('es-BO', { month: 'long' })})`
            };
        }
    }
}

function guardarFiltros() {
    try {
        const { periodo, desde, hasta, propiedad, comparar, metricaDias, vistaProductos, vistaMeses } = estado;
        localStorage.setItem(CLAVE_FILTROS, JSON.stringify({ periodo, desde, hasta, propiedad, comparar, metricaDias, vistaProductos, vistaMeses }));
    } catch (e) { /* solo se pierde el recuerdo */ }
}

function leerFiltros() {
    try {
        const guardado = JSON.parse(localStorage.getItem(CLAVE_FILTROS) || 'null');
        if (guardado && typeof guardado === 'object') Object.assign(estado, guardado);
    } catch (e) { /* valores por defecto */ }
}

// -----------------------------------------------------------------------------
// Encabezado e indicadores
// -----------------------------------------------------------------------------

function renderEncabezado(r) {
    const p = r.periodo;
    const corta = clave => fecha(clave).toLocaleDateString('es-BO');
    const dias = Number(p.dias);
    let texto = `${periodoElegido().etiqueta} · del ${corta(p.desde)} al ${corta(p.hasta)} · ${dias} ${dias === 1 ? 'día' : 'días'}`;
    if (estado.comparar) texto += ` · comparado con ${corta(r.anterior.desde)} al ${corta(r.anterior.hasta)}`;
    document.getElementById('rango').textContent = texto;

    const activo = document.getElementById('filtroActivo');
    activo.hidden = !estado.propiedad;
    document.getElementById('filtroActivoTexto').textContent = estado.propiedad ? `Solo ${estado.propiedad}` : '';
}

function llenarPropiedades(r) {
    const select = document.getElementById('selectPropiedad');
    const nombres = (r.propiedades || []).map(p => p.propiedad);
    if (estado.propiedad && !nombres.includes(estado.propiedad)) nombres.push(estado.propiedad);
    select.innerHTML = '<option value="">Todas las propiedades</option>' +
        nombres.map(n => `<option value="${escaparHTML(n)}"${n === estado.propiedad ? ' selected' : ''}>${escaparHTML(n)}</option>`).join('');
}

function calculos(r) {
    const s = r.resumen;
    const total = Number(s.total), ventas = Number(s.ventas);
    const totalAntes = Number(s.total_antes), ventasAntes = Number(s.ventas_antes);
    const diasCon = Number(s.dias_con_venta), diasConAntes = Number(s.dias_con_venta_antes);
    return {
        total, ventas, totalAntes, ventasAntes,
        ticket: ventas ? total / ventas : 0,
        ticketAntes: ventasAntes ? totalAntes / ventasAntes : 0,
        promedio: diasCon ? total / diasCon : 0,
        promedioAntes: diasConAntes ? totalAntes / diasConAntes : 0,
        diasCon
    };
}

function renderIndicadores(r, c) {
    const vsAntes = (actual, antes, formato) => estado.comparar
        ? `${deltaHTML(actual, antes)}<span>vs. ${formato(antes)} antes</span>`
        : '';
    document.getElementById('kpiTotal').textContent = bs(c.total);
    document.getElementById('kpiTotalDelta').innerHTML = vsAntes(c.total, c.totalAntes, v => bs(v, 0));
    document.getElementById('kpiVentas').textContent = numero(c.ventas);
    document.getElementById('kpiVentasDelta').innerHTML = vsAntes(c.ventas, c.ventasAntes, v => numero(v));
    document.getElementById('kpiTicket').textContent = c.ventas ? bs(c.ticket) : '—';
    document.getElementById('kpiTicketDelta').innerHTML = c.ventas || c.ventasAntes ? vsAntes(c.ticket, c.ticketAntes, v => bs(v)) : '';
    document.getElementById('kpiPromedio').textContent = c.diasCon ? bs(c.promedio) : 'Sin ventas';
    document.getElementById('kpiPromedioSub').textContent = `${c.diasCon} de ${r.periodo.dias} días con ventas`;
    document.getElementById('kpiPromedioDelta').innerHTML = c.diasCon ? vsAntes(c.promedio, c.promedioAntes, v => bs(v, 0)) : '';

    // Pendientes: préstamos por cobrar y garantías por devolver (no dependen del período)
    const pend = r.pendientes || {};
    const prestamos = pend.prestamos || { monto: 0, cantidad: 0 };
    const garantias = pend.garantias || { monto: 0, cantidad: 0 };
    document.getElementById('kpiFuera').textContent = bs(prestamos.monto);
    document.getElementById('kpiFueraDetalle').innerHTML = `
        <span>${numero(prestamos.cantidad)} ${Number(prestamos.cantidad) === 1 ? 'préstamo pendiente' : 'préstamos pendientes'}</span>
        <span>Garantías por devolver <strong>${bs(garantias.monto, 0)} (${numero(garantias.cantidad)})</strong></span>`;
}

// -----------------------------------------------------------------------------
// Avance del mes: acumulado, proyección y meta (solo con "Este mes")
// -----------------------------------------------------------------------------

function metaActual(r) {
    const meta = r.meta || {};
    if (estado.propiedad) return Number((meta.propiedades || {})[estado.propiedad]) || 0;
    return Number(meta.general) || 0;
}

function proyeccionMes(r, c) {
    const hasta = fecha(r.periodo.hasta);
    const diasMes = new Date(hasta.getFullYear(), hasta.getMonth() + 1, 0).getDate();
    const transcurridos = hasta.getDate();
    const ritmo = transcurridos ? c.total / transcurridos : 0;
    return { diasMes, transcurridos, restantes: diasMes - transcurridos, ritmo, proyeccion: ritmo * diasMes };
}

function renderAvance(r, c) {
    const panel = document.getElementById('panelAvance');
    panel.hidden = estado.periodo !== 'mes';
    document.getElementById('btnMeta').hidden = !esAdmin;
    if (panel.hidden) return;

    const p = proyeccionMes(r, c);
    const meta = metaActual(r);
    const deMeta = meta ? c.total / meta : 0;
    const proyMeta = meta ? p.proyeccion / meta : 0;
    const falta = Math.max(meta - c.total, 0);
    document.getElementById('btnMeta').innerHTML = `<i class="bi bi-bullseye" aria-hidden="true"></i> ${meta ? 'Cambiar meta' : 'Definir meta'}`;

    document.getElementById('avanceDatos').innerHTML = `
        <div class="avance-texto">
            <div class="avance-dato"><span>Llevas vendido</span><strong>${bs(c.total, 0)}</strong>
                <small>${meta ? `${porcentaje(deMeta)} de la meta` : `en ${p.transcurridos} ${p.transcurridos === 1 ? 'día' : 'días'}`}</small></div>
            <div class="avance-dato"><span>A este ritmo cerrarías en</span><strong>${bs(p.proyeccion, 0)}</strong>
                <small>${bs(p.ritmo, 0)} por día en promedio</small></div>
            ${meta ? `<div class="avance-dato"><span>${falta ? 'Para llegar a la meta' : 'Meta del mes'}</span>
                <strong>${falta ? (p.restantes ? `${bs(falta / p.restantes, 0)} / día` : bs(falta, 0)) : '¡Alcanzada!'}</strong>
                <small>${falta ? `Faltan ${bs(falta, 0)}${p.restantes ? ` en ${p.restantes} ${p.restantes === 1 ? 'día' : 'días'}` : ''}` : `Meta: ${bs(meta, 0)}`}</small></div>`
            : `<div class="avance-dato"><span>Meta del mes</span><strong>Sin meta</strong>
                <small>${esAdmin ? 'Defínela con el botón de arriba.' : 'El administrador puede definirla.'}</small></div>`}
        </div>
        ${meta ? `<div class="meta-barra" role="img" aria-label="Llevas ${porcentaje(deMeta)} de la meta; a este ritmo llegarías al ${porcentaje(proyMeta)}">
            <div class="meta-proyeccion" style="left: 0; width: ${Math.min(proyMeta, 1) * 100}%"></div>
            <div class="meta-relleno" style="position: relative; width: ${Math.min(deMeta, 1) * 100}%"></div>
        </div>` : ''}`;

    // Línea acumulada (real), proyección hasta fin de mes, período anterior y meta
    const acumulado = [];
    const acumuladoAntes = [];
    let suma = 0, sumaAntes = 0;
    r.dias.forEach(d => {
        suma += Number(d.total);
        sumaAntes += Number(d.total_antes);
        acumulado.push(suma);
        acumuladoAntes.push(sumaAntes);
    });
    const contenedor = document.getElementById('graficoAvance');
    const tope = topeRedondo(Math.max(p.proyeccion, meta, estado.comparar ? sumaAntes : 0, suma, 1));
    const X = dia => ((dia - 0.5) / p.diasMes) * 600;
    const Y = valor => 200 - (valor / tope) * 200;
    const puntos = acumulado.map((v, i) => `${X(i + 1).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
    const ultimo = acumulado.length;
    const area = ultimo ? `M${X(1).toFixed(1)},200 L${puntos.split(' ').join(' L')} L${X(ultimo).toFixed(1)},200 Z` : '';
    const guias = [0, 0.5, 1].map(f => `<div class="grafico-guia" style="bottom: ${f * 100}%"><span>${bs(tope * f, 0)}</span></div>`).join('');
    const etiquetaMeta = meta ? `<span class="linea-etiqueta meta" style="top: ${(Y(meta) / 200) * 100}%">Meta ${bs(meta, 0)}</span>` : '';

    contenedor.innerHTML = `
        <div class="grafico-linea">
            ${guias}
            <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
                ${area ? `<path class="area-real" d="${area}"></path>` : ''}
                ${estado.comparar && sumaAntes ? `<polyline class="l-anterior" points="${acumuladoAntes.map((v, i) => `${X(i + 1).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"></polyline>` : ''}
                ${meta ? `<line class="l-meta" x1="0" x2="600" y1="${Y(meta).toFixed(1)}" y2="${Y(meta).toFixed(1)}"></line>` : ''}
                ${ultimo && p.restantes ? `<line class="l-proyeccion" x1="${X(ultimo).toFixed(1)}" y1="${Y(suma).toFixed(1)}" x2="${X(p.diasMes).toFixed(1)}" y2="${Y(p.proyeccion).toFixed(1)}"></line>` : ''}
                ${ultimo ? `<polyline class="l-real" points="${puntos}"></polyline>` : ''}
            </svg>
            ${etiquetaMeta}
            <div class="zonas">${Array.from({ length: p.diasMes }, (_, i) => `<span class="punto" tabindex="-1" data-indice="${i}"></span>`).join('')}</div>
        </div>
        <div class="eje-x" aria-hidden="true">${Array.from({ length: p.diasMes }, (_, i) =>
            `<span>${(i + 1) === 1 || (i + 1) % 5 === 0 ? i + 1 : ''}</span>`).join('')}</div>
        <div class="leyenda-lineas">
            <span><i></i> Acumulado</span>
            ${p.restantes ? '<span class="proy"><i></i> A este ritmo</span>' : ''}
            ${estado.comparar && sumaAntes ? '<span class="ant"><i></i> Mes anterior (mismos días)</span>' : ''}
            ${meta ? '<span class="meta"><i></i> Meta</span>' : ''}
        </div>`;
    const zona = contenedor.querySelector('.grafico-linea');
    zona.id = 'zonaAvance';
    zona._datos = Array.from({ length: p.diasMes }, (_, i) => {
        const dia = i + 1;
        if (dia <= ultimo) {
            return { tip: `Día ${dia}: acumulado<strong>${bs(acumulado[i])}</strong>${estado.comparar && sumaAntes ? `Mes anterior: ${bs(acumuladoAntes[i], 0)}` : ''}` };
        }
        const estimado = suma + p.ritmo * (dia - ultimo);
        return { tip: `Día ${dia} (estimado)<strong>${bs(estimado, 0)}</strong>Si sigues al ritmo de ${bs(p.ritmo, 0)} por día` };
    });
}

// -----------------------------------------------------------------------------
// Venta por día (o por semana si el período es largo)
// -----------------------------------------------------------------------------

function agruparPorSemana(dias) {
    const semanas = [];
    dias.forEach(d => {
        const f = fecha(d.fecha);
        const lunes = new Date(f.getFullYear(), f.getMonth(), f.getDate() - ((f.getDay() + 6) % 7));
        const clave = claveDia(lunes);
        let s = semanas[semanas.length - 1];
        if (!s || s.clave !== clave) {
            s = { clave, desde: d.fecha, hasta: d.fecha, total: 0, ventas: 0, total_antes: 0 };
            semanas.push(s);
        }
        s.hasta = d.fecha;
        s.total += Number(d.total);
        s.ventas += Number(d.ventas);
        s.total_antes += Number(d.total_antes);
    });
    return semanas;
}

function renderDias(r) {
    const contenedor = document.getElementById('graficoDias');
    const metrica = estado.metricaDias;
    document.querySelectorAll('#metricaDias [data-metrica]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.metrica === metrica)));
    const porSemana = r.dias.length > 45;
    const nombreMetrica = { total: 'Venta', ventas: 'Número de ventas', ticket: 'Ticket promedio' }[metrica];
    document.getElementById('tituloDiasTexto').textContent = `${nombreMetrica} por ${porSemana ? 'semana' : 'día'}`;

    if (!r.dias.some(d => Number(d.total) > 0)) {
        contenedor.innerHTML = '<div class="estado-vacio">No hay ventas en este período.</div>';
        document.getElementById('pistaDias').textContent = '';
        document.getElementById('tablaDias').hidden = true;
        return;
    }

    const filas = porSemana
        ? agruparPorSemana(r.dias).map(s => ({ ...s, etiqueta: fechaCorta(s.desde), nombre: `Semana del ${fechaCorta(s.desde)} al ${fechaCorta(s.hasta)}`, fechaEnlace: null }))
        : r.dias.map(d => ({ ...d, desde: d.fecha, etiqueta: fechaCorta(d.fecha), nombre: fechaLarga(d.fecha), fechaEnlace: d.fecha }));

    const valorDe = f => metrica === 'ventas' ? Number(f.ventas)
        : metrica === 'ticket' ? (Number(f.ventas) ? Number(f.total) / Number(f.ventas) : 0)
        : Number(f.total);
    const formato = metrica === 'ventas' ? (v => numero(v)) : (v => bs(v, 0));
    const conValor = filas.filter(f => valorDe(f) > 0);
    const promedio = conValor.length ? conValor.reduce((s, f) => s + valorDe(f), 0) / conValor.length : 0;

    graficoBarras(contenedor, filas.map(f => {
        const valor = valorDe(f);
        const ref = estado.comparar && metrica === 'total' ? Number(f.total_antes) : 0;
        return {
            etiqueta: f.etiqueta,
            valor,
            ref,
            fecha: f.fechaEnlace,
            tip: `${escaparHTML(f.nombre)}<strong>${metrica === 'ventas' ? `${numero(valor)} ventas` : bs(valor)}</strong>` +
                 `${metrica !== 'total' ? `Venta ${bs(f.total)} · ` : ''}${metrica !== 'ventas' ? `${numero(f.ventas)} ventas` : ''}` +
                 `${ref ? `<br>Período anterior: ${bs(ref)}` : ''}`
        };
    }), { cadaEtiqueta: Math.max(1, Math.ceil(filas.length / 7)), promedio, formatoEje: formato });

    document.getElementById('pistaDias').textContent = porSemana
        ? 'El período es largo: cada barra es una semana.'
        : `Toca una barra para abrir el reporte de ese día.${estado.comparar && metrica === 'total' ? ' La raya gris es el día equivalente del período anterior.' : ''}`;

    const tabla = document.getElementById('tablaDias');
    tabla.querySelector('tbody').innerHTML = filas.slice().reverse().map(f =>
        `<tr><td>${escaparHTML(f.nombre)}</td><td>${numero(f.ventas)}</td><td>${Number(f.ventas) ? bs(Number(f.total) / Number(f.ventas)) : '—'}</td><td>${bs(f.total)}</td></tr>`).join('');
    tabla.hidden = false;
}

// -----------------------------------------------------------------------------
// Mapa de calor día × hora
// -----------------------------------------------------------------------------

function renderCalor(r) {
    const contenedor = document.getElementById('mapaCalor');
    const celdas = (r.horas || []).map(h => ({ dia: Number(h.dia), hora: Number(h.hora), total: Number(h.total), ventas: Number(h.ventas) }));
    if (!celdas.length) {
        contenedor.innerHTML = '<div class="estado-vacio">No hay ventas en este período.</div>';
        document.getElementById('tablaCalor').hidden = true;
        return;
    }
    const desde = Math.min(...celdas.map(c => c.hora));
    const hasta = Math.max(...celdas.map(c => c.hora));
    const horas = Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
    const maximo = Math.max(...celdas.map(c => c.total));
    const mapa = new Map(celdas.map(c => [`${c.dia}-${c.hora}`, c]));
    const cada = horas.length > 12 ? 2 : 1;

    const datosTip = [];
    let html = '<span></span>' + horas.map((h, i) => `<span class="calor-hora">${i % cada === 0 ? h : ''}</span>`).join('');
    for (let dia = 1; dia <= 7; dia++) {
        html += `<span class="calor-dia">${DIAS_CORTOS[dia]}</span>`;
        horas.forEach(h => {
            const c = mapa.get(`${dia}-${h}`);
            if (!c) {
                html += '<span class="calor-celda" aria-hidden="true"></span>';
                return;
            }
            const intensidad = 12 + Math.round((c.total / maximo) * 88);
            const indice = datosTip.length;
            datosTip.push({ tip: `${DIAS_SEMANA[dia]} de ${h}:00 a ${h + 1}:00<strong>${bs(c.total)}</strong>${numero(c.ventas)} ${c.ventas === 1 ? 'venta' : 'ventas'}` });
            html += `<span class="calor-celda con" tabindex="0" role="img" data-indice="${indice}"
                aria-label="${escaparHTML(`${DIAS_SEMANA[dia]} de ${h}:00 a ${h + 1}:00: ${bs(c.total)}`)}"
                style="background: color-mix(in srgb, var(--dash-venta) ${intensidad}%, var(--app-surface))"></span>`;
        });
    }
    contenedor.innerHTML = `
        <div class="calor" style="--celdas: ${horas.length}">${html}</div>
        <div class="calor-leyenda"><span>Menos</span><span class="calor-escala"></span><span>Más · máximo ${bs(maximo, 0)} en una hora</span></div>`;
    contenedor._datos = datosTip;

    const tabla = document.getElementById('tablaCalor');
    tabla.querySelector('tbody').innerHTML = celdas
        .sort((a, b) => b.total - a.total)
        .map(c => `<tr><td>${DIAS_SEMANA[c.dia]}</td><td>${c.hora}:00–${c.hora + 1}:00</td><td>${numero(c.ventas)}</td><td>${bs(c.total)}</td></tr>`).join('');
    tabla.hidden = false;
}

// -----------------------------------------------------------------------------
// Día de la semana
// -----------------------------------------------------------------------------

function promediosSemana(r) {
    return r.semana.map(s => ({ dia: Number(s.dia), total: Number(s.total), veces: Number(s.veces), promedio: Number(s.veces) ? Number(s.total) / Number(s.veces) : 0 }));
}

function renderSemana(r) {
    const contenedor = document.getElementById('graficoSemana');
    const semana = promediosSemana(r);
    if (!semana.some(s => s.total > 0)) {
        contenedor.innerHTML = '<div class="estado-vacio">Sin ventas para comparar.</div>';
        return;
    }
    const mejor = semana.reduce((a, b) => (b.promedio > a.promedio ? b : a)).dia;
    const peor = semana.reduce((a, b) => (b.promedio < a.promedio ? b : a)).dia;
    graficoBarras(contenedor, semana.map(s => ({
        etiqueta: DIAS_CORTOS[s.dia],
        valor: s.promedio,
        valorTexto: Math.round(s.promedio).toLocaleString('es-BO'),
        clase: s.dia === mejor ? 'mas' : s.dia === peor ? 'menos' : '',
        marca: s.dia === mejor ? '<span class="marca-dia mas">▲ Más</span>' : s.dia === peor ? '<span class="marca-dia menos">▼ Menos</span>' : '',
        tip: `${DIAS_SEMANA[s.dia]}: promedio<strong>${bs(s.promedio)}</strong>Total ${bs(s.total)} en ${s.veces} ${s.veces === 1 ? 'día' : 'días'}`
    })), { valores: true });
}

// -----------------------------------------------------------------------------
// Productos: más vendidos, ABC (80/20) y margen
// -----------------------------------------------------------------------------

function clasificarABC(productos) {
    const ordenados = productos.slice().sort((a, b) => Number(b.total) - Number(a.total));
    const total = ordenados.reduce((s, p) => s + Number(p.total), 0) || 1;
    let acumulado = 0;
    return ordenados.map(p => {
        const antes = acumulado;
        acumulado += Number(p.total);
        // A: hasta el 80 % de la venta; B: hasta el 95 %; C: el resto
        const clase = antes / total < 0.8 ? 'a' : antes / total < 0.95 ? 'b' : 'c';
        return { ...p, parte: Number(p.total) / total, acumulado: acumulado / total, clase };
    });
}

function renderProductos(r) {
    const contenedor = document.getElementById('listaProductos');
    const vista = estado.vistaProductos === 'margen' && !esAdmin ? 'top' : estado.vistaProductos;
    document.querySelectorAll('#vistaProductos [data-vista]').forEach(b => {
        b.setAttribute('aria-selected', String(b.dataset.vista === vista));
        if (b.dataset.vista === 'margen') b.hidden = !esAdmin;
    });
    const productos = (r.productos || []).filter(p => Number(p.total) > 0);
    const descripcion = document.getElementById('descripcionProductos');
    if (!productos.length) {
        contenedor.innerHTML = '<div class="estado-vacio">No hay productos vendidos en este período.</div>';
        return;
    }

    if (vista === 'abc') {
        const abc = clasificarABC(productos);
        const claseA = abc.filter(p => p.clase === 'a');
        descripcion.textContent = 'Ordenados por venta. A: el 80 % de la venta · B: hasta el 95 % · C: el resto.';
        const mostrar = abc.slice(0, 15);
        contenedor.innerHTML = `
            <p class="abc-resumen"><strong>${claseA.length} de ${abc.length} productos</strong> (${porcentaje(claseA.length / abc.length)}) hacen el 80 % de la venta.</p>
            <ol class="top-lista">${mostrar.map((p, i) => `
                <li class="top-fila">
                    <span class="top-puesto">${i + 1}</span>
                    <div>
                        <div class="top-texto">
                            <span class="top-nombre"><span class="clase-abc ${p.clase}" aria-label="Clase ${p.clase.toUpperCase()}">${p.clase.toUpperCase()}</span> ${escaparHTML(p.producto)}</span>
                            <span class="top-cantidad">${bs(p.total, 0)}</span>
                        </div>
                        <div class="top-pista" aria-hidden="true"><div class="top-relleno venta" style="width: ${Math.max(2, p.parte / abc[0].parte * 100)}%"></div></div>
                        <div class="top-sub"><span>${porcentaje(p.parte)} de la venta · acumulado ${porcentaje(p.acumulado)}</span></div>
                    </div>
                </li>`).join('')}</ol>
            ${abc.length > 15 ? `<p class="nota-pequena">Se muestran los 15 que más venden de ${abc.length}.</p>` : ''}`;
        return;
    }

    if (vista === 'margen') {
        const conAgarre = productos.filter(p => Number(p.neta) < Number(p.total));
        const sinAgarre = productos.length - conAgarre.length;
        descripcion.textContent = 'Ganancia neta (venta menos precio de agarre) y su porcentaje sobre la venta.';
        if (!conAgarre.length) {
            contenedor.innerHTML = '<div class="estado-vacio">Ningún producto vendido tiene precio de agarre cargado.</div>';
            return;
        }
        const ordenados = conAgarre.slice().sort((a, b) => Number(b.neta) - Number(a.neta)).slice(0, 15);
        const maximo = Math.max(...ordenados.map(p => Math.abs(Number(p.neta))), 1);
        contenedor.innerHTML = `
            <ol class="top-lista">${ordenados.map((p, i) => {
                const margen = Number(p.neta) / Number(p.total);
                const poca = margen < 0.1;
                return `
                <li class="top-fila">
                    <span class="top-puesto">${i + 1}</span>
                    <div>
                        <div class="top-texto">
                            <span class="top-nombre">${escaparHTML(p.producto)}</span>
                            <span class="top-cantidad">${bs(p.neta, 0)}</span>
                        </div>
                        <div class="top-pista" aria-hidden="true"><div class="top-relleno ${poca ? 'poca' : 'ganancia'}" style="width: ${Math.max(2, Math.abs(Number(p.neta)) / maximo * 100)}%"></div></div>
                        <div class="top-sub"><span class="margen-pct${poca ? ' poca' : ''}">${poca ? '▼ ' : ''}${porcentaje(margen)} de margen</span><span>· vendido ${bs(p.total, 0)}</span></div>
                    </div>
                </li>`;
            }).join('')}</ol>
            ${sinAgarre ? `<p class="nota-pequena">${sinAgarre} ${sinAgarre === 1 ? 'producto no tiene' : 'productos no tienen'} precio de agarre cargado y no se ${sinAgarre === 1 ? 'muestra' : 'muestran'}. En rojo, margen menor al 10 %.</p>` : '<p class="nota-pequena">En rojo, margen menor al 10 %.</p>'}`;
        return;
    }

    // Más vendidos (por unidades)
    descripcion.textContent = `Unidades vendidas en el período, en paquetes${estado.comparar ? ', y su cambio frente al período anterior' : ''}.`;
    const top = productos.slice().sort((a, b) => Number(b.unidades) - Number(a.unidades) || Number(b.total) - Number(a.total)).slice(0, 10);
    const maximo = Math.max(...top.map(t => Number(t.unidades)), 1);
    contenedor.innerHTML = `<ol class="top-lista">${top.map((t, i) => `
        <li class="top-fila">
            <span class="top-puesto">${i + 1}</span>
            <div>
                <div class="top-texto">
                    <span class="top-nombre">${escaparHTML(t.producto)}</span>
                    <span class="top-cantidad">${escaparHTML(enPaquetes(t.unidades, t.por_paquete))}</span>
                </div>
                <div class="top-pista" aria-hidden="true"><div class="top-relleno" style="width: ${Math.max(2, (Number(t.unidades) / maximo) * 100)}%"></div></div>
                <div class="top-sub">
                    ${deltaHTML(t.unidades, t.unidades_antes)}
                    <span>${numero(t.unidades)} unidades · ${bs(t.total, 0)} vendidos</span>
                </div>
            </div>
        </li>`).join('')}</ol>`;
}

// -----------------------------------------------------------------------------
// Venta por propiedad (tocar una fila filtra toda la vista)
// -----------------------------------------------------------------------------

function filasPropiedades(lista, valor) {
    let filas = lista.map(p => ({ nombre: p.propiedad, total: Number(valor(p)), antes: Number(p.total_antes) }));
    if (filas.length > MAX_PROPIEDADES) {
        const resto = filas.slice(MAX_PROPIEDADES - 1);
        filas = filas.slice(0, MAX_PROPIEDADES - 1).concat({
            nombre: `Otras (${resto.length})`, otras: true,
            total: resto.reduce((s, p) => s + p.total, 0),
            antes: resto.reduce((s, p) => s + p.antes, 0)
        });
    }
    filas.forEach((f, i) => { f.color = `var(--cat-${i + 1})`; });
    return filas;
}

function renderPropiedades(r) {
    const contenedor = document.getElementById('panelPropiedades');
    const lista = (r.propiedades || []).filter(p => Number(p.total) > 0 || Number(p.total_antes) > 0);
    const total = lista.reduce((s, p) => s + Number(p.total), 0);
    if (!total) {
        contenedor.innerHTML = '<div class="estado-vacio">No hay ventas en este período.</div>';
        return;
    }
    const filas = filasPropiedades(lista, p => p.total);
    filas.forEach(f => { f.pct = (f.total / total) * 100; });
    const textoPct = pct => (pct > 0 && pct < 1 ? '<1' : Math.round(pct)) + '%';
    const visibles = filas.filter(f => f.total > 0);

    document.getElementById('descripcionPropiedades').textContent = estado.propiedad
        ? `Viendo solo ${estado.propiedad}. Tócala de nuevo para ver todas.`
        : 'Qué parte de la venta hizo cada propiedad. Toca una para ver todo el reporte solo de ella.';

    contenedor.innerHTML = `
        <div class="reparto">${visibles.map((f, i) => `
            <div class="segmento" style="flex: ${f.pct} 1 0; background: ${f.color}${estado.propiedad && f.nombre !== estado.propiedad ? '; opacity: .35' : ''}" tabindex="0" role="img"
                 aria-label="${escaparHTML(`${f.nombre}: ${bs(f.total)}, ${textoPct(f.pct)}`)}" data-indice="${i}"></div>`).join('')}
        </div>
        <ul class="leyenda">${filas.map(f => `
            <li class="leyenda-fila${f.otras ? '' : ' filtrable'}"${f.otras ? '' : ` tabindex="0" role="button" data-propiedad="${escaparHTML(f.nombre)}" aria-pressed="${f.nombre === estado.propiedad}"`}>
                <span class="leyenda-color" style="background: ${f.color}"></span>
                <span class="leyenda-nombre">${escaparHTML(f.nombre)}</span>
                <span class="leyenda-valor">${bs(f.total)}</span>
                <span class="leyenda-sub">${textoPct(f.pct)} del total ${deltaHTML(f.total, f.antes)}</span>
            </li>`).join('')}
        </ul>
        <div class="leyenda-total"><span>Total del período</span><strong>${bs(total)}</strong></div>`;
    contenedor._datos = visibles.map(f => ({
        tip: `${escaparHTML(f.nombre)}<strong>${bs(f.total)}</strong>${textoPct(f.pct)} de lo vendido`
    }));
}

function elegirPropiedad(nombre) {
    estado.propiedad = estado.propiedad === nombre ? '' : nombre;
    guardarFiltros();
    cargar();
    document.querySelector('.filtros-barra').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

document.getElementById('panelPropiedades').addEventListener('click', e => {
    const fila = e.target.closest('[data-propiedad]');
    if (fila) elegirPropiedad(fila.dataset.propiedad);
});
document.getElementById('panelPropiedades').addEventListener('keydown', e => {
    const fila = e.target.closest('[data-propiedad]');
    if (fila && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        elegirPropiedad(fila.dataset.propiedad);
    }
});

// -----------------------------------------------------------------------------
// Productos sin ventas
// -----------------------------------------------------------------------------

function renderSinVenta(r, todos = false) {
    const contenedor = document.getElementById('panelSinVenta');
    const contador = document.getElementById('contadorSinVenta');
    const lista = r.sin_venta || [];
    const cantidad = Number(r.sin_venta_total) || lista.length;

    contador.hidden = !cantidad;
    contador.textContent = `${cantidad} ${cantidad === 1 ? 'producto' : 'productos'}`;
    if (!cantidad) {
        contenedor.innerHTML = '<div class="estado-vacio"><i class="bi bi-check-circle-fill icono-ganancia"></i> Todos los productos disponibles se vendieron al menos una vez.</div>';
        return;
    }

    const mostrar = todos ? lista : lista.slice(0, SIN_VENTA_VISIBLES);
    const faltan = cantidad - lista.length;
    contenedor.innerHTML = `
        <ul class="sin-lista">${mostrar.map(p => {
            const hace = p.ultima_venta ? diasEntre(p.ultima_venta, r.periodo.hoy) : null;
            return `
            <li class="sin-fila">
                <span class="sin-foto"><img src="${escaparHTML(rutaImagen(p.imagen || p.producto))}" alt="" loading="lazy"
                      onerror="this.replaceWith(Object.assign(document.createElement('i'), { className: 'bi bi-box-seam' }))"></span>
                <div>
                    <div class="sin-nombre">${escaparHTML(p.producto)}</div>
                    <div class="sin-sub">${p.propiedad ? escaparHTML(p.propiedad) + ' · ' : ''}${hace === null
                        ? '<strong>Sin ventas registradas</strong>'
                        : `Última venta hace <strong>${hace} días</strong> (${fecha(p.ultima_venta).toLocaleDateString('es-BO')})`}</div>
                </div>
            </li>`;
        }).join('')}
        </ul>
        ${!todos && lista.length > SIN_VENTA_VISIBLES ? `<button type="button" class="boton boton-chico boton-neutro boton-mas" id="verTodosSinVenta">${icono('lista')} Ver todos (${cantidad})</button>` : ''}
        ${todos && faltan > 0 ? `<p class="sin-sub" style="margin: 12px 0 0">Y ${faltan} más. Se muestran los 50 que llevan más tiempo sin venderse.</p>` : ''}`;

    const boton = document.getElementById('verTodosSinVenta');
    if (boton) boton.addEventListener('click', () => renderSinVenta(r, true));
}

// -----------------------------------------------------------------------------
// Por mes: venta apilada por propiedad, o ganancia
// -----------------------------------------------------------------------------

function renderMeses(r) {
    const contenedor = document.getElementById('graficoMeses');
    const leyenda = document.getElementById('leyendaMeses');
    const vista = estado.vistaMeses;
    document.querySelectorAll('#vistaMeses [data-vista]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
    document.getElementById('selectorGanancia').hidden = !(esAdmin && vista === 'ganancia');
    const mesActual = r.periodo.hoy.slice(0, 7);
    const meses = r.meses || [];

    const tabla = document.getElementById('tablaMeses');
    tabla.querySelector('tbody').innerHTML = meses.slice().reverse().map(m =>
        `<tr><td>${nombreMes(m.mes)}</td><td>${numero(m.ventas)}</td><td>${bs(m.total)}</td></tr>`).join('');
    tabla.hidden = !meses.length;

    if (!meses.some(m => Number(m.total) > 0)) {
        contenedor.innerHTML = '<div class="estado-vacio">No hay ventas en estos meses.</div>';
        leyenda.innerHTML = '';
        return;
    }

    if (vista === 'ganancia') {
        const neta = esAdmin && estado.tipoGanancia === 'neta';
        document.getElementById('tituloMesesTexto').textContent = 'Ganancia por mes';
        document.getElementById('descripcionMeses').textContent = (neta
            ? `Venta menos precio de agarre, últimos ${meses.length} meses. Un producto sin agarre cuenta su venta completa.`
            : `3% de lo vendido, últimos ${meses.length} meses.`) + (estado.propiedad ? ` Solo ${estado.propiedad}.` : '');
        leyenda.innerHTML = '';
        contenedor.style.setProperty('--barra', 'var(--dash-ganancia)');
        graficoBarras(contenedor, meses.map(m => {
            const valor = neta ? Number(m.neta) : Number(m.total) * PORCENTAJE_GANANCIA;
            const enCurso = m.mes === mesActual;
            return {
                etiqueta: nombreMes(m.mes), valor: Math.max(0, valor), valorTexto: bs(valor, 0),
                clase: enCurso ? 'en-curso' : '',
                marca: enCurso ? '<span class="marca-dia curso">en curso</span>' : '',
                tip: `${nombreMes(m.mes)}${enCurso ? ' (mes en curso)' : ''}: ganancia ${neta ? 'neta' : 'estimada'}<strong>${bs(valor)}</strong>Vendido ${bs(m.total)}`
            };
        }), { valores: true });
        return;
    }

    // Venta por propiedad, apilada (con filtro de propiedad: una sola serie)
    document.getElementById('tituloMesesTexto').textContent = estado.propiedad ? `Venta por mes · ${estado.propiedad}` : 'Venta por mes y propiedad';
    document.getElementById('descripcionMeses').textContent = `Últimos ${meses.length} meses. El mes en curso todavía no termina.`;
    const porMes = new Map();
    (r.meses_propiedad || []).forEach(x => {
        if (!porMes.has(x.mes)) porMes.set(x.mes, new Map());
        porMes.get(x.mes).set(x.propiedad, Number(x.total));
    });
    let series;
    if (estado.propiedad) {
        series = [{ nombre: estado.propiedad, color: 'var(--dash-venta)', valor: m => Number(m.total) }];
    } else {
        const totales = new Map();
        (r.meses_propiedad || []).forEach(x => totales.set(x.propiedad, (totales.get(x.propiedad) || 0) + Number(x.total)));
        const nombres = [...totales.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
        const principales = nombres.length > MAX_PROPIEDADES ? nombres.slice(0, MAX_PROPIEDADES - 1) : nombres;
        const otras = nombres.slice(principales.length);
        series = principales.map((n, i) => ({ nombre: n, color: `var(--cat-${i + 1})`, valor: m => (porMes.get(m.mes) || new Map()).get(n) || 0 }));
        if (otras.length) {
            series.push({
                nombre: `Otras (${otras.length})`, color: `var(--cat-${MAX_PROPIEDADES})`,
                valor: m => otras.reduce((s, n) => s + ((porMes.get(m.mes) || new Map()).get(n) || 0), 0)
            });
        }
    }

    const totalesMes = meses.map(m => series.reduce((s, serie) => s + serie.valor(m), 0));
    const tope = topeRedondo(Math.max(...totalesMes, 1));
    const guias = [0, 0.5, 1].map(f => `<div class="grafico-guia" style="bottom: ${f * 100}%"><span>${bs(tope * f, 0)}</span></div>`).join('');
    contenedor._datos = [];
    const columnas = meses.map((m, i) => {
        const enCurso = m.mes === mesActual;
        const total = totalesMes[i];
        contenedor._datos.push({
            tip: `${nombreMes(m.mes)}${enCurso ? ' (en curso)' : ''}<strong>${bs(total)}</strong>` +
                 series.filter(s => s.valor(m) > 0).map(s => `${escaparHTML(s.nombre)}: ${bs(s.valor(m), 0)}`).join('<br>')
        });
        return `
            <div class="barra-col">
                ${total > 0 ? `<div class="barra-valor">${bs(total, 0)}</div>` : ''}
                <div class="barra-pila${enCurso ? ' en-curso' : ''}" style="height: ${(total / tope) * 100}%" tabindex="0" role="img" data-indice="${i}"
                     aria-label="${escaparHTML(`${nombreMes(m.mes)}: ${bs(total)}`)}">
                    ${series.map(s => s.valor(m) > 0 ? `<span style="flex: ${s.valor(m)} 1 0; background: ${s.color}"></span>` : '').join('')}
                </div>
            </div>`;
    }).join('');
    contenedor.innerHTML = `
        <div class="grafico">${guias}<div class="grafico-barras">${columnas}</div></div>
        <div class="eje-x" aria-hidden="true">${meses.map(m => `<span>${nombreMes(m.mes)}${m.mes === mesActual ? '<span class="marca-dia curso">en curso</span>' : ''}</span>`).join('')}</div>`;
    leyenda.innerHTML = series.length > 1
        ? series.map(s => `<li><i style="background: ${s.color}"></i>${escaparHTML(s.nombre)}</li>`).join('')
        : '';
}

// -----------------------------------------------------------------------------
// Frases automáticas: lo más importante, en palabras
// -----------------------------------------------------------------------------

function frasesDelPeriodo(r, c) {
    const frases = [];
    const agregar = (tipo, icono, html) => frases.push({ tipo, icono, html });

    if (estado.periodo === 'mes' && c.total > 0) {
        const meta = metaActual(r);
        const p = proyeccionMes(r, c);
        if (meta) {
            const llegarias = p.proyeccion / meta;
            agregar(llegarias >= 1 ? 'buena' : 'aviso', 'bi-flag-fill',
                c.total >= meta ? `<strong>¡Meta alcanzada!</strong> Llevas ${bs(c.total, 0)} de ${bs(meta, 0)}.`
                    : `A este ritmo llegarías al <strong>${porcentaje(llegarias)}</strong> de la meta (${bs(p.proyeccion, 0)} de ${bs(meta, 0)}).`);
        } else {
            agregar('dato', 'bi-graph-up-arrow', `A este ritmo cerrarías el mes en <strong>${bs(p.proyeccion, 0)}</strong>.`);
        }
    }

    if (estado.comparar && c.totalAntes > 0 && c.total > 0) {
        const cambio = (c.total - c.totalAntes) / c.totalAntes;
        if (Math.abs(cambio) >= 0.005) {
            agregar(cambio > 0 ? 'buena' : 'mala', cambio > 0 ? 'bi-arrow-up-right-circle-fill' : 'bi-arrow-down-right-circle-fill',
                `Vendiste <strong>${bs(c.total, 0)}</strong>, ${porcentaje(cambio)} ${cambio > 0 ? 'más' : 'menos'} que el período anterior.`);
        }
        if (c.ventasAntes && c.ventas && c.ticketAntes) {
            const cambioTicket = (c.ticket - c.ticketAntes) / c.ticketAntes;
            const cambioVentas = (c.ventas - c.ventasAntes) / c.ventasAntes;
            if (Math.abs(cambioTicket) >= 0.1 || Math.abs(cambioVentas) >= 0.1) {
                const porTicket = Math.abs(cambioTicket) > Math.abs(cambioVentas);
                agregar('dato', 'bi-basket', porTicket
                    ? `Cada cliente compra ${cambioTicket > 0 ? 'más' : 'menos'}: el ticket promedio ${cambioTicket > 0 ? 'subió' : 'bajó'} ${porcentaje(cambioTicket)} (<strong>${bs(c.ticket)}</strong>).`
                    : `Hubo ${cambioVentas > 0 ? 'más' : 'menos'} ventas: <strong>${numero(c.ventas)}</strong>, ${porcentaje(cambioVentas)} ${cambioVentas > 0 ? 'más' : 'menos'} que antes.`);
            }
        }
    }

    const semana = promediosSemana(r).filter(s => s.veces > 0);
    const promedioGeneral = semana.length ? semana.reduce((s, d) => s + d.total, 0) / semana.reduce((s, d) => s + d.veces, 0) : 0;
    if (promedioGeneral > 0) {
        const mejor = semana.reduce((a, b) => (b.promedio > a.promedio ? b : a));
        const veces = mejor.promedio / promedioGeneral;
        if (veces >= 1.3) {
            agregar('dato', 'bi-calendar-week', `Los <strong>${DIAS_PLURAL[mejor.dia]}</strong> vendes ${numero(veces, 1)} veces más que el promedio de un día.`);
        }
    }

    const horas = r.horas || [];
    if (horas.length) {
        const porHora = new Map();
        horas.forEach(h => porHora.set(Number(h.hora), (porHora.get(Number(h.hora)) || 0) + Number(h.total)));
        const [horaPico] = [...porHora.entries()].reduce((a, b) => (b[1] > a[1] ? b : a));
        const diaPico = horas.filter(h => Number(h.hora) === horaPico).reduce((a, b) => (Number(b.total) > Number(a.total) ? b : a));
        agregar('dato', 'bi-clock-fill', `La hora con más venta es de <strong>${horaPico}:00 a ${horaPico + 1}:00</strong>, sobre todo los ${DIAS_PLURAL[Number(diaPico.dia)]}.`);
    }

    const productos = (r.productos || []).filter(p => Number(p.total) > 0);
    if (estado.comparar) {
        const conCambio = productos.filter(p => Number(p.unidades_antes) > 0 && Number(p.unidades) >= 6)
            .map(p => ({ ...p, cambio: (Number(p.unidades) - Number(p.unidades_antes)) / Number(p.unidades_antes) }));
        const crece = conCambio.filter(p => p.cambio >= 0.2).sort((a, b) => b.cambio - a.cambio)[0];
        const cae = conCambio.filter(p => p.cambio <= -0.3).sort((a, b) => a.cambio - b.cambio)[0];
        if (crece) agregar('buena', 'bi-rocket-takeoff-fill', `<strong>${escaparHTML(crece.producto)}</strong> creció ${porcentaje(crece.cambio)} en unidades.`);
        else if (cae) agregar('mala', 'bi-arrow-down-circle-fill', `<strong>${escaparHTML(cae.producto)}</strong> bajó ${porcentaje(cae.cambio)} en unidades.`);
    }
    if (productos.length >= 5) {
        const abc = clasificarABC(productos);
        const a = abc.filter(p => p.clase === 'a').length;
        agregar('dato', 'bi-trophy-fill', `<strong>${a} ${a === 1 ? 'producto hace' : 'productos hacen'}</strong> el 80 % de la venta (de ${abc.length}).`);
    }

    const viejos = (r.sin_venta || []).filter(p => !p.ultima_venta || diasEntre(p.ultima_venta, r.periodo.hoy) > 30).length;
    if (viejos) {
        agregar('aviso', 'bi-exclamation-triangle-fill', `<strong>${viejos} ${viejos === 1 ? 'producto disponible no se vende' : 'productos disponibles no se venden'}</strong> hace más de 30 días.`);
    }
    return frases.slice(0, 4);
}

function renderFrases(r, c) {
    const lista = frasesDelPeriodo(r, c);
    document.getElementById('frases').innerHTML = lista.map(f =>
        `<li class="frase ${f.tipo}"><i class="bi ${f.icono}" aria-hidden="true"></i><span>${f.html}</span></li>`).join('');
    return lista;
}

// -----------------------------------------------------------------------------
// Meta mensual (solo administrador)
// -----------------------------------------------------------------------------

const dialogoMeta = document.getElementById('dialogoMeta');
const errorMeta = document.getElementById('metaError');

function abrirMeta() {
    if (!datos) return;
    const meta = datos.meta || {};
    const montoTexto = v => (Number(v) ? String(Number(v)).replace('.', ',') : '');
    document.getElementById('metaGeneral').value = montoTexto(meta.general);
    const nombres = new Set((datos.propiedades || []).map(p => p.propiedad));
    Object.keys(meta.propiedades || {}).forEach(n => nombres.add(n));
    document.getElementById('metaProps').innerHTML = nombres.size ? `
        <p>Por propiedad (opcional): se usa al filtrar una propiedad.</p>
        ${[...nombres].map((n, i) => `
            <div class="meta-campo">
                <label for="metaProp${i}">${escaparHTML(n)}</label>
                <input type="text" id="metaProp${i}" data-propiedad="${escaparHTML(n)}" inputmode="decimal" autocomplete="off" placeholder="0" value="${montoTexto((meta.propiedades || {})[n])}">
            </div>`).join('')}` : '';
    errorMeta.hidden = true;
    dialogoMeta.showModal();
}

document.getElementById('btnMeta').addEventListener('click', abrirMeta);
dialogoMeta.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', () => dialogoMeta.close()));

document.getElementById('formMeta').addEventListener('submit', async e => {
    e.preventDefault();
    const general = leerMonto(document.getElementById('metaGeneral').value);
    const propiedades = {};
    let invalida = Number.isNaN(general) ? 'Toda la tienda' : '';
    dialogoMeta.querySelectorAll('[data-propiedad]').forEach(input => {
        const valor = leerMonto(input.value);
        if (Number.isNaN(valor)) invalida = invalida || input.dataset.propiedad;
        else if (valor > 0) propiedades[input.dataset.propiedad] = valor;
    });
    if (invalida) {
        errorMeta.textContent = `Revisa la meta de "${invalida}": escribe un monto como 30000 o 30000,50.`;
        errorMeta.hidden = false;
        window.Sensacion?.error();
        return;
    }
    const boton = document.getElementById('btnGuardarMeta');
    const original = boton.innerHTML;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';
    try {
        await Datos.guardarMetaMensual(general, propiedades);
        dialogoMeta.close();
        window.Sensacion?.exito();
        cargar();
    } catch (error) {
        errorMeta.textContent = error.message || 'No se pudo guardar la meta.';
        errorMeta.hidden = false;
        window.Sensacion?.error();
    } finally {
        boton.disabled = false;
        boton.innerHTML = original;
    }
});

// -----------------------------------------------------------------------------
// Compartir el resumen como imagen
// -----------------------------------------------------------------------------

async function compartirResumen() {
    if (!datos) return;
    const boton = document.getElementById('btnCompartir');
    const original = boton.innerHTML;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Preparando...';
    try {
        // La librería para crear la imagen se descarga solo al compartir
        if (typeof window.html2canvas !== 'function') {
            await window.cargarScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
        }
        const r = datos;
        const c = calculos(r);
        const filas = r.dias.length > 45 ? agruparPorSemana(r.dias) : r.dias;
        const maximo = Math.max(...filas.map(f => Number(f.total)), 1);
        const delta = (a, b) => {
            if (!estado.comparar || !b) return '';
            const cambio = (a - b) / b;
            return ` <em style="color: ${cambio >= 0 ? '#146c43' : '#b02a37'}">${cambio >= 0 ? '▲' : '▼'} ${porcentaje(cambio)}</em>`;
        };
        const tarjeta = document.getElementById('tarjetaCompartir');
        tarjeta.innerHTML = `
            <h1>Distribuidora Garcia · Resumen</h1>
            <p class="tc-sub">${escaparHTML(periodoElegido().etiqueta)} · ${escaparHTML(fechaMedia(r.periodo.desde))} al ${escaparHTML(fechaMedia(r.periodo.hasta))}${estado.propiedad ? ` · ${escaparHTML(estado.propiedad)}` : ''}</p>
            <div class="tc-kpis">
                <div class="tc-kpi"><span>Venta total</span><strong>${bs(c.total, 0)}</strong>${delta(c.total, c.totalAntes)}</div>
                <div class="tc-kpi"><span>Número de ventas</span><strong>${numero(c.ventas)}</strong>${delta(c.ventas, c.ventasAntes)}</div>
                <div class="tc-kpi"><span>Ticket promedio</span><strong>${bs(c.ticket)}</strong>${delta(c.ticket, c.ticketAntes)}</div>
                <div class="tc-kpi"><span>Promedio por día</span><strong>${bs(c.promedio, 0)}</strong>${delta(c.promedio, c.promedioAntes)}</div>
            </div>
            <div class="tc-barras">${filas.map(f => `<span style="height: ${Math.max(Number(f.total) > 0 ? 2 : 0, Number(f.total) / maximo * 100)}%"></span>`).join('')}</div>
            <ul>${frasesDelPeriodo(r, c).map(f => `<li>${f.html}</li>`).join('')}</ul>
            <div class="tc-pie"><img src="./image/logo-256.png" alt=""> Generado el ${new Date().toLocaleString('es-BO')}</div>`;
        await Promise.all([...tarjeta.querySelectorAll('img')].map(img => img.complete ? null : new Promise(ok => { img.onload = img.onerror = ok; })));
        const canvas = await html2canvas(tarjeta, { scale: 2, backgroundColor: '#ffffff', logging: false });
        const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
        const archivo = new File([blob], `resumen-${r.periodo.desde}-a-${r.periodo.hasta}.png`, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
            await navigator.share({ title: 'Resumen de ventas', text: `Resumen de ventas · ${periodoElegido().etiqueta}`, files: [archivo] });
        } else {
            const enlace = document.createElement('a');
            enlace.href = URL.createObjectURL(blob);
            enlace.download = archivo.name;
            document.body.appendChild(enlace);
            enlace.click();
            setTimeout(() => { URL.revokeObjectURL(enlace.href); enlace.remove(); }, 1000);
        }
    } catch (error) {
        if (!error || error.name !== 'AbortError') {
            console.error(error);
            alert('No se pudo preparar la imagen del resumen.');
        }
    } finally {
        boton.disabled = false;
        boton.innerHTML = original;
    }
}

document.getElementById('btnCompartir').addEventListener('click', compartirResumen);

// -----------------------------------------------------------------------------
// Carga
// -----------------------------------------------------------------------------

const PANELES = ['graficoDias', 'mapaCalor', 'graficoSemana', 'listaProductos', 'panelPropiedades', 'panelSinVenta', 'graficoMeses'];

function pintar() {
    const r = datos;
    const c = calculos(r);
    renderEncabezado(r);
    llenarPropiedades(r);
    renderFrases(r, c);
    renderIndicadores(r, c);
    renderAvance(r, c);
    renderDias(r);
    renderCalor(r);
    renderSemana(r);
    renderProductos(r);
    renderPropiedades(r);
    renderSinVenta(r);
    renderMeses(r);
}

async function cargar() {
    const id = ++idCarga;
    const p = periodoElegido();
    const main = document.querySelector('main');
    main.setAttribute('aria-busy', 'true');
    main.classList.add('cargando');
    try {
        const r = await Datos.reporteMensual({
            desde: p.desde, hasta: p.hasta, propiedad: estado.propiedad,
            compararDesde: estado.comparar ? p.compararDesde : null
        });
        if (id !== idCarga) return;
        datos = r;
        pintar();
    } catch (error) {
        if (id !== idCarga) return;
        console.error('Error al cargar el reporte mensual:', error);
        const mensaje = String(error && error.message || '');
        const texto = /reporte_mensual|schema cache|does not exist|could not find/i.test(mensaje)
            ? 'Falta actualizar la base de datos: ejecuta db/reporte_mensual.sql en Supabase.'
            : error instanceof Datos.ErrorDatos ? mensaje : 'No se pudo conectar. Revisa tu conexión.';
        PANELES.forEach(panel => { document.getElementById(panel).innerHTML = `<div class="estado-vacio">${escaparHTML(texto)}</div>`; });
        ['kpiTotal', 'kpiVentas', 'kpiTicket', 'kpiPromedio', 'kpiFuera'].forEach(k => { document.getElementById(k).textContent = '—'; });
        document.getElementById('frases').innerHTML = '';
        document.getElementById('rango').textContent = texto;
    } finally {
        if (id === idCarga) {
            main.removeAttribute('aria-busy');
            main.classList.remove('cargando');
        }
    }
}

// -----------------------------------------------------------------------------
// Filtros e interacción
// -----------------------------------------------------------------------------

function pintarFiltros() {
    document.querySelectorAll('.periodos [data-periodo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.periodo === estado.periodo)));
    const rango = document.getElementById('rangoFechas');
    rango.hidden = estado.periodo !== 'rango';
    const hoy = claveDia(new Date());
    const desde = document.getElementById('fechaDesde');
    const hasta = document.getElementById('fechaHasta');
    desde.max = hoy;
    hasta.max = hoy;
    if (estado.periodo === 'rango') {
        const p = periodoElegido();
        desde.value = p.desde;
        hasta.value = p.hasta;
    }
    document.getElementById('comparar').checked = estado.comparar;
}

document.querySelector('.periodos').addEventListener('click', e => {
    const boton = e.target.closest('[data-periodo]');
    if (!boton || boton.dataset.periodo === estado.periodo) return;
    estado.periodo = boton.dataset.periodo;
    guardarFiltros();
    pintarFiltros();
    cargar();
});

['fechaDesde', 'fechaHasta'].forEach(id => document.getElementById(id).addEventListener('change', () => {
    const desde = document.getElementById('fechaDesde').value;
    const hasta = document.getElementById('fechaHasta').value;
    if (!desde || !hasta) return;
    estado.desde = desde;
    estado.hasta = hasta;
    guardarFiltros();
    cargar();
}));

document.getElementById('selectPropiedad').addEventListener('change', e => {
    estado.propiedad = e.target.value;
    guardarFiltros();
    cargar();
});

document.getElementById('quitarFiltro').addEventListener('click', () => {
    estado.propiedad = '';
    guardarFiltros();
    cargar();
});

document.getElementById('comparar').addEventListener('change', e => {
    estado.comparar = e.target.checked;
    guardarFiltros();
    cargar();
});

document.getElementById('metricaDias').addEventListener('click', e => {
    const boton = e.target.closest('[data-metrica]');
    if (!boton || !datos) return;
    estado.metricaDias = boton.dataset.metrica;
    guardarFiltros();
    renderDias(datos);
});

// Tocar una barra de día abre el Reporte del día de esa fecha
function abrirDia(e) {
    const barra = e.target.closest('.barra[data-fecha]');
    if (!barra) return;
    if (e.type === 'keydown' && e.key !== 'Enter') return;
    window.location.href = `./reportes.html?fecha=${barra.dataset.fecha}`;
}
document.getElementById('graficoDias').addEventListener('click', abrirDia);
document.getElementById('graficoDias').addEventListener('keydown', abrirDia);

document.getElementById('vistaProductos').addEventListener('click', e => {
    const boton = e.target.closest('[data-vista]');
    if (!boton || !datos) return;
    estado.vistaProductos = boton.dataset.vista;
    guardarFiltros();
    renderProductos(datos);
});

document.getElementById('vistaMeses').addEventListener('click', e => {
    const boton = e.target.closest('[data-vista]');
    if (!boton || !datos) return;
    estado.vistaMeses = boton.dataset.vista;
    guardarFiltros();
    renderMeses(datos);
});

document.getElementById('selectorGanancia').addEventListener('click', e => {
    const boton = e.target.closest('[data-tipo]');
    if (!boton || !datos) return;
    estado.tipoGanancia = boton.dataset.tipo;
    document.querySelectorAll('#selectorGanancia [data-tipo]').forEach(b => b.setAttribute('aria-pressed', String(b === boton)));
    renderMeses(datos);
});

// La barra de filtros queda fija justo debajo de la cabecera
function ajustarAltoCabecera() {
    const barra = document.querySelector('.app-barra');
    if (barra) document.documentElement.style.setProperty('--alto-cabecera', `${barra.offsetHeight + 6}px`);
}
window.addEventListener('resize', ajustarAltoCabecera);
ajustarAltoCabecera();

// En el celular, "Productos sin ventas" empieza plegado
if (window.matchMedia('(max-width: 599.98px)').matches) document.getElementById('plegableSinVenta').open = false;

leerFiltros();
pintarFiltros();

// La ganancia neta, el margen y la meta solo los ve el administrador
Datos.esAdmin().then(admin => {
    esAdmin = admin;
    if (datos) pintar();
}).catch(() => { esAdmin = false; });

cargar();
