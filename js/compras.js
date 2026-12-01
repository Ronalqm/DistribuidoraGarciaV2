'use strict';
// -----------------------------------------------------------------------------
// Compras en dos pasos (ver db/compras.sql):
//   1. Se anota la compra con su monto total (proveedor, fecha y nota opcionales).
//   2. Cuando llega la mercadería se ingresan los productos con su cantidad y
//      costo: suma stock (si el control está activo) y actualiza el costo de
//      referencia de cada producto.
// Registran e ingresan el administrador y el encargado; solo el administrador anula.
// -----------------------------------------------------------------------------

Datos.requerirSesion();

const ESTADOS = {
    pendiente: { titulo: 'Compras por ingresar', vacio: 'No hay compras por ingresar.', icono: 'bi-check2-circle' },
    recibida: { titulo: 'Compras ingresadas', vacio: 'Todavía no se ingresó ninguna compra.', icono: 'bi-inbox' }
};

let estadoActivo = 'pendiente';
const listas = { pendiente: null, recibida: null };
let esGestor = false;
let esAdmin = false;
let operando = false;

const listaCompras = document.getElementById('listaCompras');
const inputBuscar = document.getElementById('inputBuscar');
const mensaje = document.getElementById('mensajeCompras');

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

// Montos en Bs: se acepta "12,5" o "12.50", con hasta 2 decimales. NaN si no es válido.
// (Los campos son de texto: en un celular en español el teclado escribe coma, y un
//  campo numérico la rechazaba y dejaba el monto vacío.)
function leerMonto(texto) {
    const t = String(texto ?? '').trim().replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

// Mientras se escribe: solo dígitos y un separador decimal, con 2 decimales como máximo
function limpiarMonto(valor) {
    let t = String(valor ?? '').replace(/[^\d.,]/g, '');
    const i = t.search(/[.,]/);
    if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/[.,]/g, '').slice(0, 2);
    return t;
}

function aplicarLimpiezaMonto(campo) {
    const limpio = limpiarMonto(campo.value);
    if (limpio !== campo.value) campo.value = limpio;
}

function normalizar(texto) {
    return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const dos = n => String(n).padStart(2, '0');
const claveDia = f => `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;

// "22/11/2026 09:05:10" -> "22/11/2026 09:05"
function fechaCorta(texto) {
    const m = String(texto || '').match(/^(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : (texto || '');
}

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
    if (/v_compras_app|registrar_compra_monto|ingresar_compra|anular_compra_codigo|schema cache|does not exist/i.test(texto)) {
        return 'Falta actualizar la base de datos: ejecuta db/compras.sql en Supabase.';
    }
    return texto;
}

// -----------------------------------------------------------------------------
// Resumen y lista
// -----------------------------------------------------------------------------

async function actualizarResumen() {
    const pend = listas.pendiente || [];
    document.getElementById('cuentaPendiente').textContent = pend.length;
    document.getElementById('porIngresar').textContent = pend.length
        ? `${pend.length} por ingresar · ${bs(pend.reduce((s, c) => s + c.total, 0))}` : '';
    if (listas.recibida) document.getElementById('cuentaRecibida').textContent = listas.recibida.length;
    try {
        const hoy = new Date();
        const total = await Datos.comprasDelMes(claveDia(new Date(hoy.getFullYear(), hoy.getMonth(), 1)));
        document.getElementById('totalMes').textContent = bs(total);
    } catch (error) {
        console.warn('No se pudo calcular el total del mes:', error);
    }
}

function coincide(c, filtro) {
    if (!filtro) return true;
    const texto = normalizar([c.proveedor, c.codigo, c.observaciones, c.fecha, ...c.items.map(i => i.producto)].join(' '));
    return filtro.split(/\s+/).every(p => texto.includes(p));
}

function lineaIngresada(i) {
    const porPresentacion = i.cantidad ? i.costoTotal / i.cantidad : 0;
    return `
        <li class="tp-item">
            <div class="tp-foto">
                <img src="${escaparHTML(rutaImagen(i.imagen))}" alt="" loading="lazy"
                     onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                <i class="bi bi-box-seam" aria-hidden="true"></i>
            </div>
            <div>
                <span class="tp-nombre">${escaparHTML(i.producto)}</span>
                <span class="tp-detalle">${escaparHTML(cantidadConTipo(i.cantidad, i.presentacion))} · ${bs(porPresentacion)} c/u</span>
            </div>
            <span class="tp-importe">${bs(i.costoTotal)}</span>
        </li>`;
}

function cuadre(c) {
    const dif = redondear(c.total - c.subtotal);
    if (Math.abs(dif) < 0.005) {
        return `<p class="tc-cuadre ok"><span><i class="bi bi-check-circle-fill"></i> Cuadra con lo pagado</span><span>${bs(c.total)}</span></p>`;
    }
    return `<p class="tc-cuadre diferencia"><span>Productos ${bs(c.subtotal)} · Pagado ${bs(c.total)}</span>
        <span>${dif > 0 ? `${bs(dif)} sin detallar` : `${bs(-dif)} de más`}</span></p>`;
}

function tarjeta(c) {
    const pendiente = c.estado === 'pendiente';
    const codigo = escaparHTML(c.codigo);
    let cuerpo;
    if (pendiente) {
        const borrador = borradores.get(c.codigo);
        cuerpo = `
            <p class="tc-espera"><i class="bi bi-hourglass-split"></i> Falta ingresar los productos${borrador && borrador.length ? ` · ${borrador.length} en borrador` : ''}</p>
            ${esGestor ? `
            <div class="tc-acciones${esAdmin ? ' con-anular' : ''}">
                ${esAdmin ? `<button type="button" class="boton boton-peligro-suave" data-accion="anular" data-codigo="${codigo}" aria-label="Anular la compra ${codigo}">${icono('anular')} Anular</button>` : ''}
                <button type="button" class="boton boton-principal" data-accion="ingresar" data-codigo="${codigo}">
                    ${icono('ingresar')} Ingresar productos
                </button>
            </div>` : ''}`;
    } else {
        cuerpo = `
            <ul class="tp-items" aria-label="Productos ingresados">${c.items.map(lineaIngresada).join('')}</ul>
            <div class="tc-ingreso">${cuadre(c)}</div>`;
    }

    return `
        <article class="tarjeta-garantia tarjeta-compra">
            <div class="tp-cabecera">
                <div class="tp-avatar tc-avatar" aria-hidden="true"><i class="bi bi-bag"></i></div>
                <div class="tp-persona">
                    <h4${c.proveedor ? '' : ' class="tc-sin-proveedor"'}>${escaparHTML(c.proveedor || 'Sin proveedor')}</h4>
                    <span>${escaparHTML(fechaCorta(c.fecha))}</span>
                </div>
                <div class="tg-monto">
                    <span>Pagado</span>
                    <strong>${bs(c.total)}</strong>
                </div>
            </div>
            ${c.observaciones ? `<p class="tc-nota"><i class="bi bi-chat-left-text"></i>${escaparHTML(c.observaciones)}</p>` : ''}
            <div class="tg-pie">
                <span>${pendiente ? (c.registradoPor ? `Anotó ${escaparHTML(c.registradoPor)}` : '') : `Ingresada el ${escaparHTML(fechaCorta(c.fechaIngreso))}`}</span>
                <span class="tg-codigo">${codigo}</span>
            </div>
            ${cuerpo}
        </article>`;
}

function dibujar() {
    const lista = listas[estadoActivo];
    const info = ESTADOS[estadoActivo];
    document.getElementById('tituloLista').textContent = info.titulo;
    if (!lista) return;
    const filtro = normalizar(inputBuscar.value.trim());
    const visibles = lista.filter(c => coincide(c, filtro));
    if (!visibles.length) {
        listaCompras.innerHTML = `
            <div class="estado-vacio">
                <i class="bi ${filtro ? 'bi-search' : info.icono}"></i>
                <h4>${filtro ? 'Sin resultados' : info.vacio}</h4>
                <p>${filtro ? 'Prueba con otro proveedor, código o producto.' : (estadoActivo === 'pendiente' ? 'Cuando compres mercadería, anota aquí el monto.' : '')}</p>
                ${filtro
                    ? `<button type="button" class="boton boton-neutro" data-vacio="limpiar">${icono('cerrar')} Limpiar búsqueda</button>`
                    : (estadoActivo === 'pendiente' && esGestor ? `<button type="button" class="boton boton-principal" data-vacio="anotar">${icono('agregar')} Anotar una compra</button>` : '')}
            </div>`;
        return;
    }
    listaCompras.innerHTML = visibles.map(tarjeta).join('');
}

function esqueleto() {
    const uno = '<article class="fila-garantia esqueleto" aria-hidden="true"><span class="esqueleto-linea alto" style="width: 60%;"></span><div class="mt-3"><span class="esqueleto-linea" style="width: 85%;"></span></div><div class="mt-4"><span class="esqueleto-linea" style="width: 100%; height: 44px;"></span></div></article>';
    listaCompras.innerHTML = uno + uno;
}

async function mostrarEstado(estado, { forzar = false } = {}) {
    estadoActivo = estado;
    document.querySelectorAll('.filtro').forEach(b => {
        const activo = b.dataset.estado === estado;
        b.classList.toggle('activo', activo);
        b.setAttribute('aria-selected', String(activo));
    });
    if (!listas[estado] || forzar) {
        esqueleto();
        try {
            listas[estado] = await Datos.compras(estado);
            if (mensaje.classList.contains('error')) mostrarMensaje('');
        } catch (error) {
            console.error(error);
            listaCompras.innerHTML = '';
            mostrarMensaje(textoError(error));
            return;
        }
    }
    if (estadoActivo === estado) dibujar();
    actualizarResumen();
}

async function refrescar() {
    listas.recibida = null;
    document.getElementById('cuentaRecibida').textContent = '–';
    await mostrarEstado(estadoActivo === 'recibida' ? 'recibida' : 'pendiente', { forzar: true });
    if (estadoActivo !== 'pendiente') {
        listas.pendiente = await Datos.compras('pendiente').catch(() => listas.pendiente);
        actualizarResumen();
    }
}

function buscarCompra(codigo) {
    return (listas.pendiente || []).find(c => c.codigo === codigo) || (listas.recibida || []).find(c => c.codigo === codigo);
}

// -----------------------------------------------------------------------------
// Paso 1: anotar la compra
// -----------------------------------------------------------------------------

const formCompra = document.getElementById('formCompra');
const inputMonto = document.getElementById('inputMonto');
inputMonto.addEventListener('input', () => aplicarLimpiezaMonto(inputMonto));
const inputProveedor = document.getElementById('inputProveedor');
const inputFecha = document.getElementById('inputFecha');
const inputNota = document.getElementById('inputNota');
const errorFormulario = document.getElementById('errorFormulario');
const btnGuardarCompra = document.getElementById('btnGuardarCompra');
let envioPendiente = null; // { codigo, firma }: reintento sin duplicar

function generarCodigo() {
    const f = new Date();
    return `C-${claveDia(f).replace(/-/g, '')}-${dos(f.getHours())}${dos(f.getMinutes())}${dos(f.getSeconds())}`;
}

function fechaHoy() {
    return claveDia(new Date());
}

function prepararFormulario() {
    inputFecha.max = fechaHoy();
    if (!inputFecha.value) inputFecha.value = fechaHoy();
}

function errorForm(texto) {
    if (texto) window.Sensacion?.error();
    errorFormulario.textContent = texto || '';
    errorFormulario.hidden = !texto;
}

formCompra.addEventListener('reset', () => {
    errorForm('');
    setTimeout(() => { inputFecha.value = fechaHoy(); }, 0);
});

formCompra.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (operando) return;

    const datos = {
        total: leerMonto(inputMonto.value),
        proveedor: inputProveedor.value.trim(),
        fecha: inputFecha.value || fechaHoy(),
        observaciones: inputNota.value.trim()
    };
    if (!(datos.total > 0)) {
        errorForm('Escribe el monto total que se pagó (por ejemplo 150 o 150,50).');
        inputMonto.focus();
        return;
    }
    if (datos.fecha > fechaHoy()) {
        errorForm('La fecha no puede ser posterior a hoy.');
        inputFecha.focus();
        return;
    }

    // Si el envío anterior de estos mismos datos quedó sin respuesta, se reutiliza su código
    const firma = JSON.stringify(datos);
    datos.codigo = envioPendiente && envioPendiente.firma === firma ? envioPendiente.codigo : generarCodigo();
    envioPendiente = { codigo: datos.codigo, firma };

    operando = true;
    errorForm('');
    const original = btnGuardarCompra.innerHTML;
    btnGuardarCompra.disabled = true;
    btnGuardarCompra.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Guardando...';
    try {
        let resultado;
        try {
            resultado = await Datos.registrarCompra(datos);
        } catch (error) {
            // Con señal débil puede haberse guardado y perderse la respuesta
            const existe = await Datos.compraExiste(datos.codigo).catch(() => false);
            if (!existe) {
                errorForm(textoError(error));
                return;
            }
            resultado = { success: true, codigo: datos.codigo };
        }
        if (!resultado.success) {
            envioPendiente = null;
            errorForm(textoError({ message: resultado.message }));
            return;
        }
        envioPendiente = null;
        formCompra.reset();
        mostrarMensaje(`Compra ${resultado.codigo} anotada por ${bs(datos.total)}. Cuando llegue la mercadería, pulsa "Ingresar productos".`, 'exito');
        if (datos.proveedor && !proveedoresConocidos.has(normalizar(datos.proveedor))) cargarProveedores();
        estadoActivo = 'pendiente';
        await refrescar();
    } finally {
        operando = false;
        btnGuardarCompra.disabled = false;
        btnGuardarCompra.innerHTML = original;
    }
});

const proveedoresConocidos = new Set();
async function cargarProveedores() {
    try {
        const nombres = await Datos.proveedores();
        proveedoresConocidos.clear();
        nombres.forEach(n => proveedoresConocidos.add(normalizar(n)));
        document.getElementById('listaProveedores').innerHTML = nombres.map(n => `<option value="${escaparHTML(n)}"></option>`).join('');
    } catch (error) {
        console.warn('No se pudieron cargar los proveedores:', error);
    }
}

// -----------------------------------------------------------------------------
// Paso 2: ingresar los productos de una compra
// -----------------------------------------------------------------------------

const dialogoIngreso = document.getElementById('dialogoIngreso');
const ingProducto = document.getElementById('ingProducto');
const ingLineas = document.getElementById('ingLineas');
const ingResumen = document.getElementById('ingResumen');
const ingError = document.getElementById('ingError');
const btnIngresar = document.getElementById('btnIngresar');

let productos = null;            // catálogo (se carga al abrir el primer ingreso)
const porEtiqueta = new Map();   // texto de la lista -> producto
const borradores = new Map();    // código de compra -> líneas (no se pierden al cerrar)
let compraIngreso = null;
let confirmarDiferencia = false;

function etiquetaProducto(p, repetido) {
    return repetido && p.propiedad ? `${p.nombre} · ${p.propiedad}` : p.nombre;
}

async function cargarProductos() {
    if (productos) return;
    productos = await Datos.productosCompra();
    const cuenta = new Map();
    productos.forEach(p => cuenta.set(normalizar(p.nombre), (cuenta.get(normalizar(p.nombre)) || 0) + 1));
    porEtiqueta.clear();
    productos.forEach(p => porEtiqueta.set(etiquetaProducto(p, cuenta.get(normalizar(p.nombre)) > 1), p));
    document.getElementById('listaProductosCompra').innerHTML =
        [...porEtiqueta.keys()].map(e => `<option value="${escaparHTML(e)}"></option>`).join('');
}

const lineas = () => borradores.get(compraIngreso.codigo);

function presentacionDe(linea) {
    const p = linea.producto;
    return linea.tipo === 'unidad' && p.idUnidad
        ? { id: p.idUnidad, nombre: 'unidad', unidades: 1 }
        : { id: p.idPaquete, nombre: (p.nombrePaquete || 'paquete').toLowerCase(), unidades: p.porPaquete };
}

function textoCosto(linea) {
    const cant = Number(linea.cantidad);
    const costo = leerMonto(linea.costo);
    if (!(cant > 0) || !(costo >= 0)) return 'Escribe la cantidad y lo que costó en total.';
    const pres = presentacionDe(linea);
    const porPres = costo / cant;
    return pres.unidades > 1
        ? `${bs(porPres)} por ${pres.nombre} · ${bs(porPres / pres.unidades)} por unidad`
        : `${bs(porPres)} por unidad`;
}

function dibujarLineas() {
    const ls = lineas();
    if (!ls.length) {
        ingLineas.innerHTML = '<li class="ing-vacio">Busca arriba los productos que llegaron en esta compra.</li>';
        actualizarIngreso();
        return;
    }
    ingLineas.innerHTML = ls.map((l, i) => {
        const p = l.producto;
        const opciones = [`<option value="paquete"${l.tipo !== 'unidad' ? ' selected' : ''}>${escaparHTML(p.nombrePaquete || 'Paquete')}${p.porPaquete > 1 ? ` (${p.porPaquete} u.)` : ''}</option>`];
        if (p.idUnidad) opciones.push(`<option value="unidad"${l.tipo === 'unidad' ? ' selected' : ''}>Unidad</option>`);
        return `
            <li class="ing-linea" data-i="${i}">
                <div class="ing-cabeza">
                    <div class="tp-foto">
                        <img src="${escaparHTML(rutaImagen(p.imagen))}" alt="" loading="lazy"
                             onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                        <i class="bi bi-box-seam" aria-hidden="true"></i>
                    </div>
                    <div><strong>${escaparHTML(p.nombre)}</strong>${p.propiedad ? `<small>${escaparHTML(p.propiedad)}</small>` : ''}</div>
                    <button type="button" class="boton boton-icono boton-peligro-suave" data-quitar="${i}" aria-label="Quitar ${escaparHTML(p.nombre)}">${icono('eliminar')}</button>
                </div>
                <div class="ing-campos">
                    <label class="ing-campo presentacion"><span>Viene en</span>
                        <select data-campo="tipo" data-i="${i}"${opciones.length === 1 ? ' disabled' : ''}>${opciones.join('')}</select>
                    </label>
                    <label class="ing-campo"><span>Cantidad</span>
                        <input type="number" inputmode="numeric" min="1" step="1" data-campo="cantidad" data-i="${i}" value="${escaparHTML(l.cantidad)}" placeholder="0">
                    </label>
                    <label class="ing-campo"><span>Costo total (Bs)</span>
                        <input type="text" inputmode="decimal" autocomplete="off" data-campo="costo" data-i="${i}" value="${escaparHTML(l.costo)}" placeholder="0,00">
                    </label>
                </div>
                <span class="ing-costo" data-costo="${i}">${escaparHTML(textoCosto(l))}</span>
            </li>`;
    }).join('');
    actualizarIngreso();
}

function actualizarIngreso() {
    const ls = lineas();
    const suma = redondear(ls.reduce((s, l) => s + (leerMonto(l.costo) || 0), 0));
    const pagado = compraIngreso.total;
    const dif = redondear(pagado - suma);
    let difHTML;
    if (!ls.length) {
        difHTML = '';
    } else if (Math.abs(dif) < 0.005) {
        difHTML = '<div class="ing-dif ok"><span><i class="bi bi-check-circle-fill"></i> Cuadra con lo pagado</span><span></span></div>';
    } else {
        difHTML = `<div class="ing-dif aviso"><span>${dif > 0 ? 'Falta detallar' : 'Los productos suman de más'}</span><strong>${bs(Math.abs(dif))}</strong></div>
            <p>Puedes ingresar igual si la diferencia es por flete, bolsas o redondeo.</p>`;
    }
    ingResumen.innerHTML = `
        <div><span>Productos (${ls.length})</span><strong>${bs(suma)}</strong></div>
        <div><span>Monto pagado</span><strong>${bs(pagado)}</strong></div>
        ${difHTML}`;
    btnIngresar.disabled = !ls.length;
}

function agregarProducto(producto) {
    const ls = lineas();
    const existente = ls.findIndex(l => l.producto.id === producto.id);
    if (existente < 0) {
        ls.push({ producto, tipo: 'paquete', cantidad: '', costo: '' });
        dibujarLineas();
    }
    const indice = existente < 0 ? ls.length - 1 : existente;
    const campo = ingLineas.querySelector(`input[data-campo="cantidad"][data-i="${indice}"]`);
    if (campo) campo.focus();
}

function errorIngreso(texto, tipo = 'error') {
    if (texto && tipo === 'error') window.Sensacion?.error();
    ingError.textContent = texto || '';
    ingError.className = `mensaje ${tipo}`;
    ingError.hidden = !texto;
}

async function abrirIngreso(c) {
    compraIngreso = c;
    if (!borradores.has(c.codigo)) borradores.set(c.codigo, []);
    confirmarDiferencia = false;
    errorIngreso('');
    document.getElementById('ingSub').textContent =
        `${c.codigo} · ${c.proveedor || 'Sin proveedor'} · pagado ${bs(c.total)}`;
    dibujarLineas();
    dialogoIngreso.showModal();
    ingProducto.value = '';
    ingProducto.focus();
    try {
        await cargarProductos();
    } catch (error) {
        errorIngreso(textoError(error));
    }
}

function elegirDeLaLista() {
    const producto = porEtiqueta.get(ingProducto.value);
    if (!producto) return;
    ingProducto.value = '';
    confirmarDiferencia = false;
    errorIngreso('');
    agregarProducto(producto);
}

ingProducto.addEventListener('input', elegirDeLaLista);
ingProducto.addEventListener('change', elegirDeLaLista);
ingProducto.addEventListener('keydown', evento => {
    if (evento.key !== 'Enter') return;
    evento.preventDefault();
    // Enter: si lo escrito coincide con un solo producto, se agrega
    const texto = normalizar(ingProducto.value.trim());
    if (!texto) return;
    const candidatos = [...porEtiqueta.entries()].filter(([e]) => normalizar(e).includes(texto));
    if (candidatos.length === 1) {
        ingProducto.value = candidatos[0][0];
        elegirDeLaLista();
    } else {
        errorIngreso(candidatos.length ? 'Hay varios productos con ese nombre: elige uno de la lista.' : 'No hay un producto con ese nombre.', 'info');
    }
});

ingLineas.addEventListener('input', evento => {
    const campo = evento.target.closest('[data-campo]');
    if (!campo) return;
    if (campo.dataset.campo === 'costo') aplicarLimpiezaMonto(campo);
    const l = lineas()[Number(campo.dataset.i)];
    l[campo.dataset.campo] = campo.value;
    campo.closest('.ing-campo').classList.remove('invalido');
    ingLineas.querySelector(`[data-costo="${campo.dataset.i}"]`).textContent = textoCosto(l);
    confirmarDiferencia = false;
    if (!ingError.hidden && ingError.classList.contains('info')) errorIngreso('');
    actualizarIngreso();
});

ingLineas.addEventListener('change', evento => {
    if (evento.target.matches('select[data-campo]')) {
        lineas()[Number(evento.target.dataset.i)].tipo = evento.target.value;
        ingLineas.querySelector(`[data-costo="${evento.target.dataset.i}"]`).textContent = textoCosto(lineas()[Number(evento.target.dataset.i)]);
    }
});

ingLineas.addEventListener('click', evento => {
    const boton = evento.target.closest('[data-quitar]');
    if (!boton || operando) return;
    lineas().splice(Number(boton.dataset.quitar), 1);
    confirmarDiferencia = false;
    dibujarLineas();
    ingProducto.focus();
});

dialogoIngreso.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', () => {
    if (!operando) dialogoIngreso.close();
}));
dialogoIngreso.addEventListener('cancel', evento => { if (operando) evento.preventDefault(); });
dialogoIngreso.addEventListener('close', () => dibujar()); // muestra "N en borrador"

document.getElementById('formIngreso').addEventListener('submit', async evento => {
    evento.preventDefault();
    if (operando || !compraIngreso) return;
    const ls = lineas();
    if (!ls.length) return;

    // Validación de cada línea
    let primeraMala = null;
    ls.forEach((l, i) => {
        const cant = Number(l.cantidad);
        const costo = leerMonto(l.costo);
        const malaCant = !(cant > 0) || !Number.isInteger(cant);
        const malCosto = !(costo >= 0);
        const campoCant = ingLineas.querySelector(`input[data-campo="cantidad"][data-i="${i}"]`);
        const campoCosto = ingLineas.querySelector(`input[data-campo="costo"][data-i="${i}"]`);
        campoCant.closest('.ing-campo').classList.toggle('invalido', malaCant);
        campoCosto.closest('.ing-campo').classList.toggle('invalido', malCosto);
        if (!primeraMala && (malaCant || malCosto)) primeraMala = malaCant ? campoCant : campoCosto;
    });
    if (primeraMala) {
        errorIngreso('Completa la cantidad (número entero) y el costo total de cada producto (hasta 2 decimales).');
        primeraMala.focus();
        return;
    }

    // Si la suma no coincide con lo pagado, se pide un segundo toque
    const suma = redondear(ls.reduce((s, l) => s + leerMonto(l.costo), 0));
    if (Math.abs(redondear(compraIngreso.total - suma)) >= 0.005 && !confirmarDiferencia) {
        confirmarDiferencia = true;
        errorIngreso(`Los productos suman ${bs(suma)} y se pagó ${bs(compraIngreso.total)}. Si está bien, pulsa otra vez "Ingresar al inventario".`, 'info');
        return;
    }

    const items = ls.map(l => ({
        presentacion_id: presentacionDe(l).id,
        cantidad: Number(l.cantidad),
        costo_total: redondear(leerMonto(l.costo))
    }));
    const c = compraIngreso;

    operando = true;
    errorIngreso('');
    const original = btnIngresar.innerHTML;
    btnIngresar.disabled = true;
    btnIngresar.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Ingresando...';
    let r;
    try {
        r = await Datos.ingresarCompra(c.codigo, items); // repetirlo no ingresa dos veces
    } catch (error) {
        errorIngreso(textoError(error));
        return;
    } finally {
        operando = false;
        btnIngresar.disabled = false;
        btnIngresar.innerHTML = original;
    }

    borradores.delete(c.codigo);
    dialogoIngreso.close();
    compraIngreso = null;
    mostrarMensaje(`Compra ${c.codigo} ingresada: ${items.length} producto(s) por ${bs(suma)}. `
        + (r && r.stock === false
            ? 'Se actualizó el costo de cada producto. El control de stock está apagado, así que el inventario no cambia.'
            : 'Se sumó al inventario y se actualizó el costo de cada producto.'), 'exito');
    await refrescar();
});

// -----------------------------------------------------------------------------
// Anular (solo administrador)
// -----------------------------------------------------------------------------

const dialogoConfirmar = document.getElementById('dialogoConfirmar');
const dcMotivo = document.getElementById('dcMotivo');
const dcError = document.getElementById('dcError');
const btnConfirmarAnular = document.getElementById('btnConfirmarAnular');
let compraAnular = null;

function abrirAnular(c) {
    compraAnular = c;
    document.getElementById('dcMensaje').textContent =
        `Compra ${c.codigo}${c.proveedor ? ` de ${c.proveedor}` : ''} por ${bs(c.total)}. Úsalo solo si se anotó por error.`;
    dcMotivo.value = '';
    dcError.hidden = true;
    dialogoConfirmar.showModal();
    dcMotivo.focus();
}

dialogoConfirmar.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', () => {
    if (!operando) dialogoConfirmar.close();
}));
dialogoConfirmar.addEventListener('cancel', evento => { if (operando) evento.preventDefault(); });

btnConfirmarAnular.addEventListener('click', async () => {
    if (operando || !compraAnular) return;
    const motivo = dcMotivo.value.trim();
    if (motivo.length < 3) {
        dcError.textContent = 'Escribe el motivo de la anulación.';
        dcError.hidden = false;
        dcMotivo.focus();
        return;
    }
    operando = true;
    const original = btnConfirmarAnular.innerHTML;
    btnConfirmarAnular.disabled = true;
    btnConfirmarAnular.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Anulando...';
    try {
        await Datos.anularCompra(compraAnular.codigo, motivo);
    } catch (error) {
        dcError.textContent = textoError(error);
        dcError.hidden = false;
        return;
    } finally {
        operando = false;
        btnConfirmarAnular.disabled = false;
        btnConfirmarAnular.innerHTML = original;
    }
    dialogoConfirmar.close();
    borradores.delete(compraAnular.codigo);
    mostrarMensaje(`Compra ${compraAnular.codigo} anulada.`, 'info');
    compraAnular = null;
    await refrescar();
});

// -----------------------------------------------------------------------------
// Eventos de la lista e inicio
// -----------------------------------------------------------------------------

listaCompras.addEventListener('click', evento => {
    const vacio = evento.target.closest('[data-vacio]');
    if (vacio) {
        if (vacio.dataset.vacio === 'limpiar') {
            inputBuscar.value = '';
            dibujar();
            inputBuscar.focus();
        } else {
            formCompra.scrollIntoView({ behavior: 'smooth', block: 'start' });
            inputMonto.focus({ preventScroll: true });
        }
        return;
    }
    const boton = evento.target.closest('[data-accion]');
    if (!boton || operando) return;
    const c = buscarCompra(boton.dataset.codigo);
    if (!c) return;
    if (boton.dataset.accion === 'ingresar') abrirIngreso(c);
    if (boton.dataset.accion === 'anular') abrirAnular(c);
});

document.querySelectorAll('.filtro').forEach(b => b.addEventListener('click', () => mostrarEstado(b.dataset.estado)));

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

(async () => {
    try {
        [esGestor, esAdmin] = await Promise.all([Datos.esGestor(), Datos.esAdmin()]);
    } catch (error) {
        esGestor = false;
        esAdmin = false;
    }
    if (esGestor) {
        document.getElementById('panelFormulario').hidden = false;
        prepararFormulario();
        cargarProveedores();
    } else {
        mostrarMensaje('Solo el administrador o el encargado pueden anotar e ingresar compras.', 'info');
    }
    await mostrarEstado('pendiente');
})();
