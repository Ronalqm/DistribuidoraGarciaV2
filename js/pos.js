// Sin sesión de Supabase se vuelve al inicio (reemplaza al antiguo PIN).
Datos.requerirSesion();

const TIMEOUT_VENTA_MS = 15000;

let productos = [];
let carrito = [];
let modalConfirmacionInstancia = null;
let accionConfirmada = null;
let accionAlCerrarExito = null;
let ventaEnProceso = false;

const productosContainer = document.getElementById('productosContainer');
const carritoContainer = document.getElementById('carritoContainer');
const carritoContainerMovil = document.getElementById('carritoContainerMovil');
const buscarProducto = document.getElementById('buscarProducto');
const btnLimpiar = document.getElementById('btnLimpiar');
const resumenVenta = document.getElementById('resumenVenta');
const totalProductos = document.getElementById('totalProductos');
const totalVenta = document.getElementById('totalVenta');
const btnRegistrarVenta = document.getElementById('btnRegistrarVenta');
const btnRegistrarVentaMovil = document.getElementById('btnRegistrarVentaMovil');

function iniciarModalConfirmacion() {
    const elementoModal = document.getElementById('modalConfirmacion');
    if (!elementoModal) return;

    modalConfirmacionInstancia = new bootstrap.Modal(elementoModal, {
        backdrop: 'static',
        keyboard: false
    });

    const botonCancelar = document.getElementById('modalBtnCancelar');
    const botonConfirmar = document.getElementById('modalBtnConfirmar');

    if (botonCancelar) {
        botonCancelar.addEventListener('click', () => {
            accionConfirmada = null;
            accionAlCerrarExito = null;
            modalConfirmacionInstancia.hide();
        });
    }

    if (botonConfirmar) {
        botonConfirmar.addEventListener('click', () => {
            const accion = accionConfirmada;
            const accionExito = accionAlCerrarExito;

            accionConfirmada = null;
            accionAlCerrarExito = null;
            modalConfirmacionInstancia.hide();

            if (typeof accion === 'function') {
                setTimeout(accion, 180);
                return;
            }

            if (typeof accionExito === 'function') {
                setTimeout(accionExito, 180);
            }
        });
    }
}

function mostrarConfirmacionEliminar(titulo, mensaje, accion) {
    const iconoContenedor = document.getElementById('modalIcono');
    const icono = document.getElementById('modalIconoElemento');
    const tituloModal = document.getElementById('modalTitulo');
    const mensajeModal = document.getElementById('modalMensaje');
    const botonCancelar = document.getElementById('modalBtnCancelar');
    const botonConfirmar = document.getElementById('modalBtnConfirmar');
    const botones = document.getElementById('modalBotones');

    if (!modalConfirmacionInstancia) return;

    accionConfirmada = accion;
    accionAlCerrarExito = null;

    iconoContenedor.className = 'modal-icono peligro';
    icono.className = 'bi bi-trash3-fill';
    tituloModal.textContent = titulo;
    mensajeModal.textContent = mensaje;
    botonCancelar.style.display = '';
    botonConfirmar.className = 'boton boton-grande boton-peligro flex-fill';
    botonConfirmar.innerHTML = `${window.icono('limpiar')} Sí, vaciar`;
    botones.className = 'd-flex gap-2 mt-4';

    modalConfirmacionInstancia.show();
}

function mostrarConfirmacionVenta(titulo, mensaje, accion) {
    const iconoContenedor = document.getElementById('modalIcono');
    const icono = document.getElementById('modalIconoElemento');
    const tituloModal = document.getElementById('modalTitulo');
    const mensajeModal = document.getElementById('modalMensaje');
    const botonCancelar = document.getElementById('modalBtnCancelar');
    const botonConfirmar = document.getElementById('modalBtnConfirmar');
    const botones = document.getElementById('modalBotones');

    if (!modalConfirmacionInstancia) return;

    accionConfirmada = accion;
    accionAlCerrarExito = null;

    iconoContenedor.className = 'modal-icono';
    icono.className = 'bi bi-cart-check-fill';
    tituloModal.textContent = titulo;
    mensajeModal.textContent = mensaje;
    botonCancelar.style.display = '';
    botonConfirmar.className = 'boton boton-grande boton-principal flex-fill';
    botonConfirmar.innerHTML = `${window.icono('vender')} Sí, registrar`;
    botones.className = 'd-flex gap-2 mt-4';

    modalConfirmacionInstancia.show();
}

function mostrarAviso(titulo, mensaje) {
    if (!modalConfirmacionInstancia) {
        // Fallback si el modal no llegó a inicializarse: evita que el error se pierda en silencio
        window.alert(`${titulo}\n\n${mensaje}`);
        return;
    }

    const iconoContenedor = document.getElementById('modalIcono');
    const icono = document.getElementById('modalIconoElemento');
    const tituloModal = document.getElementById('modalTitulo');
    const mensajeModal = document.getElementById('modalMensaje');
    const botonCancelar = document.getElementById('modalBtnCancelar');
    const botonConfirmar = document.getElementById('modalBtnConfirmar');
    const botones = document.getElementById('modalBotones');

    accionConfirmada = null;
    accionAlCerrarExito = null;
    window.Sensacion?.error();

    iconoContenedor.className = 'modal-icono';
    icono.className = 'bi bi-exclamation-triangle-fill';
    tituloModal.textContent = titulo;
    mensajeModal.textContent = mensaje;
    botonCancelar.style.display = 'none';
    botonConfirmar.className = 'boton boton-grande boton-neutro w-100';
    botonConfirmar.innerHTML = `${window.icono('confirmar')} Entendido`;
    botones.className = 'd-flex mt-4';

    modalConfirmacionInstancia.show();
}

function mostrarExito(titulo, mensaje, accionCerrar) {
    if (!modalConfirmacionInstancia) {
        // Fallback si el modal no llegó a inicializarse: no perder la acción de cierre (ej. ir a la nota)
        window.alert(`${titulo}\n\n${mensaje}`);
        if (typeof accionCerrar === 'function') accionCerrar();
        return;
    }

    const iconoContenedor = document.getElementById('modalIcono');
    const icono = document.getElementById('modalIconoElemento');
    const tituloModal = document.getElementById('modalTitulo');
    const mensajeModal = document.getElementById('modalMensaje');
    const botonCancelar = document.getElementById('modalBtnCancelar');
    const botonConfirmar = document.getElementById('modalBtnConfirmar');
    const botones = document.getElementById('modalBotones');

    accionConfirmada = null;
    accionAlCerrarExito = accionCerrar;

    iconoContenedor.className = 'modal-icono exito';
    icono.className = 'bi bi-check-circle-fill';
    tituloModal.textContent = titulo;
    mensajeModal.textContent = mensaje;
    botonCancelar.style.display = 'none';
    botonConfirmar.className = 'boton boton-grande boton-principal w-100';
    botonConfirmar.innerHTML = `${window.icono('confirmar')} Aceptar`;
    botones.className = 'd-flex mt-4';

    modalConfirmacionInstancia.show();
}

function redondearADecimo(valor) {
    return Math.round(Number(valor) * 10) / 10;
}

// Última lista de productos guardada en el celular: el POS se muestra al
// instante aunque la señal sea mala, y se actualiza en segundo plano.
// Los precios no corren riesgo: el servidor valida el precio mínimo al registrar.
const CLAVE_PRODUCTOS_GUARDADOS = 'pos_productos_cache';

function leerProductosGuardados() {
    try {
        const guardado = JSON.parse(localStorage.getItem(CLAVE_PRODUCTOS_GUARDADOS));
        return guardado && Array.isArray(guardado.productos) && guardado.productos.length
            ? guardado.productos
            : null;
    } catch (error) {
        return null;
    }
}

function guardarProductos(lista) {
    try {
        localStorage.setItem(CLAVE_PRODUCTOS_GUARDADOS, JSON.stringify({ fecha: Date.now(), productos: lista }));
    } catch (error) {
        // Sin espacio en el navegador: solo se pierde la copia, no la venta
    }
}

async function cargarProductos() {
    const guardados = leerProductosGuardados();
    if (guardados) {
        productos = guardados;
        mostrarProductos();
    }

    try {
        const frescos = await Datos.productosPos();
        guardarProductos(frescos);

        // Solo se vuelve a dibujar si algo cambió, para no mover la pantalla
        if (!guardados || JSON.stringify(frescos) !== JSON.stringify(guardados)) {
            productos = frescos;
            mostrarProductos();
        }
    } catch (error) {
        console.error(error);

        // Con una lista guardada se sigue vendiendo con ella
        if (guardados) return;

        productosContainer.innerHTML = `
            <div class="col-12">
                <div class="pos-aviso">
                    No se pudieron cargar los productos.
                </div>
            </div>
        `;
    }
}

// Busca una clave en el objeto producto normalizando espacios y mayúsculas,
// para no depender de que el encabezado de la hoja venga exactamente igual.
function obtenerValorNormalizado(producto, nombreClave) {
    const clave = Object.keys(producto).find(
        key => key.trim().toLowerCase() === nombreClave.trim().toLowerCase()
    );
    return clave ? producto[clave] : undefined;
}

function obtenerNombre(producto) {
    const valor = obtenerValorNormalizado(producto, 'Nombre');
    return (valor && String(valor).trim()) || 'Sin nombre';
}

function obtenerImagen(producto) {
    const valor = obtenerValorNormalizado(producto, 'Nombre imagen');
    return valor ? String(valor).trim() : '';
}

function obtenerPropiedad(producto) {
    const valor = obtenerValorNormalizado(producto, 'propiedad');
    return valor ? String(valor).trim() : '';
}

function convertirPrecio(valor) {
    if (valor === null || valor === undefined || valor === '') {
        return 0;
    }

    let texto = String(valor)
        .replace(/Bs\.?/gi, '')
        .replace(/\s/g, '')
        .trim();

    // Asume formato boliviano/europeo: "," es decimal, "." es separador de miles
    // cuando aparecen ambos (ej: "1.234,56"). Si los datos vienen en formato
    // inglés ("1,234.56"), esto los interpretaría mal — ajustar si aplica.
    if (texto.includes(',') && texto.includes('.')) {
        texto = texto.replace(/\./g, '').replace(',', '.');
    } else if (texto.includes(',')) {
        texto = texto.replace(',', '.');
    }

    const numero = parseFloat(texto);

    return isNaN(numero) ? 0 : numero;
}

function obtenerPrecioPaquete(producto) {
    return convertirPrecio(producto['Precio venta']);
}

function obtenerDescuentoPaquete(producto) {
    return convertirPrecio(producto['Descuento maximo']);
}

function obtenerPrecioUnidad(producto) {
    return convertirPrecio(producto['Precio Venta Unidad']);
}

function obtenerDescuentoUnidad(producto) {
    return convertirPrecio(producto['Descuento maximo unidad']);
}

function obtenerNroUnidades(producto) {
    const valor = obtenerValorNormalizado(producto, 'nro unidades');
    const val = parseInt(valor, 10);
    return isNaN(val) || val <= 0 ? 1 : val;
}

// ---------------------------------------------------------------------
// Cálculo de precio/subtotal proporcional (unificado, antes duplicado
// en 6-7 lugares distintos con riesgo de divergencia entre ellos)
// ---------------------------------------------------------------------

// Precio unitario "efectivo" cuando el switch de proporcional está activo.
function calcularPrecioProporcional(item) {
    if (item.cantidad === item.nroUnidades) {
        return Number((item.precioPaquete / item.nroUnidades).toFixed(2));
    }
    const subtotalCalculado = (item.precioPaquete / item.nroUnidades) * item.cantidad;
    return redondearADecimo(subtotalCalculado / item.cantidad);
}

// Subtotal de la línea (cantidad x precio), respetando el modo proporcional.
function calcularSubtotalItem(item) {
    if (item.tipo === 'Unidad' && item.proporcionalActivo) {
        if (item.cantidad === item.nroUnidades) {
            return item.precioPaquete;
        }
        return redondearADecimo((item.precioPaquete / item.nroUnidades) * item.cantidad);
    }
    return item.cantidad * item.precio;
}

// Si el ítem está en modo proporcional, recalcula su precio unitario en base
// a la cantidad actual. Se llama tras cualquier cambio de cantidad.
function actualizarPrecioSiProporcional(item) {
    if (item.tipo === 'Unidad' && item.proporcionalActivo) {
        item.precio = calcularPrecioProporcional(item);
    }
}

let debounceBusqueda = null;

// -----------------------------------------------------------------------------
// Búsqueda tolerante: sin tildes ni mayúsculas, con las palabras clave del
// producto y aceptando una letra de más, de menos o cambiada ("pacena", "coka").
// -----------------------------------------------------------------------------
function normalizarBusqueda(texto) {
    return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ¿Están a una letra de distancia? (una de más, de menos o cambiada)
function casiIgual(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diferencias = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++diferencias > 1) return false;
        if (a.length > b.length) i++;
        else if (a.length < b.length) j++;
        else { i++; j++; }
    }
    return diferencias + (a.length - i) + (b.length - j) <= 1;
}

const indiceBusqueda = new WeakMap();
function palabrasDe(producto) {
    if (!indiceBusqueda.has(producto)) {
        const texto = normalizarBusqueda(`${obtenerNombre(producto)} ${producto['Palabras Clave'] || ''}`);
        indiceBusqueda.set(producto, { texto, palabras: texto.split(' ') });
    }
    return indiceBusqueda.get(producto);
}

// 0 = no coincide; más alto = mejor coincidencia
function puntajeBusqueda(producto, terminos) {
    const { texto, palabras } = palabrasDe(producto);
    let puntaje = 0;
    for (const termino of terminos) {
        if (palabras.some(p => p.startsWith(termino))) puntaje += 3;
        else if (texto.includes(termino)) puntaje += 2;
        else if (termino.length >= 4 && palabras.some(p => casiIgual(termino, p) || casiIgual(termino, p.slice(0, termino.length)))) puntaje += 1;
        else return 0;
    }
    if (texto.startsWith(terminos.join(' '))) puntaje += 2;
    return puntaje;
}

// Más vendidos de los últimos 30 días (ids de producto) y agarre por presentación
let masVendidos = [];
const costoPorPresentacion = new Map();

async function cargarExtras() {
    // Opcional: sin db/pos_rapido.sql (o con una versión vieja guardada) el POS sigue igual
    if (typeof Datos.posExtras !== 'function') return;
    let extras = null;
    try {
        extras = await Datos.posExtras();
    } catch (error) {
        console.warn('Más vendidos no disponible:', error);
    }
    if (!extras) return;
    masVendidos = Array.isArray(extras.mas_vendidos) ? extras.mas_vendidos : [];
    costoPorPresentacion.clear();
    (extras.costos || []).forEach(c => costoPorPresentacion.set(c.presentacion_id, Number(c.costo)));
    mostrarProductos();
    if (carrito.length) renderizarCarrito();
}

function encabezadoSeccion(icono, titulo, ayuda) {
    const div = document.createElement('div');
    div.className = 'col-12 pos-seccion';
    div.innerHTML = `<h2><i class="bi ${icono}" aria-hidden="true"></i> ${escaparHTML(titulo)}</h2>${ayuda ? `<small>${escaparHTML(ayuda)}</small>` : ''}`;
    return div;
}

// Clave de un producto en el carrito y en el catálogo
function claveCarrito(nombre, propiedad) {
    return `${nombre}${propiedad || ''}`;
}

// Actualiza solo los numeritos de "Paq." y "Unid." de cada tarjeta, sin volver a
// construir el catálogo (reconstruirlo en cada toque trababa la pantalla).
function actualizarInsignias() {
    const cantidades = new Map();
    carrito.forEach(item => {
        const clave = claveCarrito(item.nombre, item.propiedad);
        const c = cantidades.get(clave) || { Paquete: 0, Unidad: 0 };
        c[item.tipo] += item.cantidad;
        cantidades.set(clave, c);
    });
    productosContainer.querySelectorAll('.producto-columna[data-clave]').forEach(columna => {
        const c = cantidades.get(columna.dataset.clave) || { Paquete: 0, Unidad: 0 };
        [['.btn-agregar-paquete', c.Paquete], ['.btn-agregar-unidad', c.Unidad]].forEach(([selector, cantidad]) => {
            const boton = columna.querySelector(selector);
            if (!boton) return;
            let insignia = boton.querySelector('.btn-badge');
            if (cantidad > 0) {
                if (!insignia) {
                    insignia = document.createElement('span');
                    insignia.className = 'btn-badge';
                    boton.appendChild(insignia);
                }
                if (insignia.textContent !== String(cantidad)) insignia.textContent = cantidad;
            } else if (insignia) {
                insignia.remove();
            }
        });
    });
}

function mostrarProductos() {
    const textoBusqueda = normalizarBusqueda(buscarProducto.value);

    if (!textoBusqueda) {
        productosContainer.innerHTML = '';
        // Sin búsqueda: primero los más vendidos, luego el resto
        const favoritos = masVendidos
            .map(id => productos.find(p => p._idProducto === id))
            .filter(Boolean);
        if (favoritos.length) {
            productosContainer.appendChild(encabezadoSeccion('bi-star-fill', 'Más vendidos', 'Mantén presionado Paq. o Unid. para elegir la cantidad'));
            favoritos.forEach(p => productosContainer.appendChild(crearTarjetaProducto(p)));
            productosContainer.appendChild(encabezadoSeccion('bi-grid', 'Todos los productos', ''));
        }
        productos.filter(p => !favoritos.includes(p)).forEach(p => productosContainer.appendChild(crearTarjetaProducto(p)));
        return;
    }

    const terminos = textoBusqueda.split(' ');
    const productosFiltrados = productos
        .map(producto => ({ producto, puntaje: puntajeBusqueda(producto, terminos) }))
        .filter(x => x.puntaje > 0)
        .sort((a, b) => b.puntaje - a.puntaje)
        .map(x => x.producto);

    if (productosFiltrados.length === 0) {
        productosContainer.innerHTML = `
            <div class="col-12">
                <div class="pos-aviso pos-vacio">
                    <i class="bi bi-search" style="font-size: 28px;" aria-hidden="true"></i>
                    <strong>No hay productos con "${escaparHTML(buscarProducto.value.trim())}"</strong>
                    <span>Prueba con otra palabra o revisa cómo está escrito.</span>
                    <button type="button" class="boton boton-neutro boton-chico" id="btnLimpiarBusquedaPos">
                        <i class="bi bi-x-lg" aria-hidden="true"></i> Limpiar búsqueda
                    </button>
                </div>
            </div>
        `;
        document.getElementById('btnLimpiarBusquedaPos').addEventListener('click', () => {
            buscarProducto.value = '';
            mostrarProductos();
            buscarProducto.focus();
        });
        return;
    }

    productosContainer.innerHTML = '';

    productosFiltrados.forEach(producto => {
        productosContainer.appendChild(
            crearTarjetaProducto(producto)
        );
    });
}

function crearTarjetaProducto(producto) {
    const columna = document.createElement('div');
    columna.className = 'producto-columna';

    const nombre = obtenerNombre(producto);
    const imagen = obtenerImagen(producto);
    const propiedad = obtenerPropiedad(producto); // Se mantiene la lectura interna para la lógica del carrito, pero no se muestra visualmente

    const precioPaquete = obtenerPrecioPaquete(producto);
    const descuentoPaquete = obtenerDescuentoPaquete(producto);
    const precioUnidad = obtenerPrecioUnidad(producto);
    const descuentoUnidad = obtenerDescuentoUnidad(producto);

    // Calculamos si este producto ya tiene unidades en el carrito para mostrar un indicador visual rápido
    const cantidadEnCarritoPaquete = carrito
        .filter(item => item.nombre === nombre && item.tipo === 'Paquete' && item.propiedad === propiedad)
        .reduce((acc, item) => acc + item.cantidad, 0);

    const cantidadEnCarritoUnidad = carrito
        .filter(item => item.nombre === nombre && item.tipo === 'Unidad' && item.propiedad === propiedad)
        .reduce((acc, item) => acc + item.cantidad, 0);

    const tarjeta = document.createElement('div');
    tarjeta.className = 'producto-card';
    columna.dataset.clave = claveCarrito(nombre, propiedad);

    const insignia = cantidad => cantidad > 0 ? `<span class="btn-badge">${cantidad}</span>` : '';

    tarjeta.innerHTML = `
        <div>
            <div class="producto-nombre">${escaparHTML(nombre)}</div>
        </div>

        <div class="producto-precios">
            <div class="precio-col paquete">
                <div class="precio-etiqueta">Paquete</div>
                <div class="precio-valor">Bs ${precioPaquete.toFixed(2)}</div>
                <div class="precio-desc" title="Desc. hasta Bs ${descuentoPaquete.toFixed(2)}">Desc: <span class="precio-moneda">Bs </span>${descuentoPaquete.toFixed(2)}</div>
            </div>
            <div class="precio-col unidad">
                <div class="precio-etiqueta">Unidad</div>
                <div class="precio-valor">Bs ${precioUnidad.toFixed(2)}</div>
                <div class="precio-desc" title="Desc. hasta Bs ${descuentoUnidad.toFixed(2)}">Desc: <span class="precio-moneda">Bs </span>${descuentoUnidad.toFixed(2)}</div>
            </div>
        </div>

        <div class="producto-acciones">
            <button type="button" class="btn-agregar btn-agregar-paquete" ${precioPaquete <= 0 ? 'disabled' : ''}>
                ${window.icono('paquete')} Paq.
                ${insignia(cantidadEnCarritoPaquete)}
            </button>
            <button type="button" class="btn-agregar btn-agregar-unidad" ${precioUnidad <= 0 ? 'disabled' : ''}>
                ${window.icono('unidad')} Unid.
                ${insignia(cantidadEnCarritoUnidad)}
            </button>
        </div>
    `;

    // Función auxiliar para aplicar el efecto visual de "pulso" y un feedback flotante rápido
    function dispararAnimacionAgregado(boton, tipoAgregado, cantidad = 1) {
        boton.classList.add('animate-pop');
        setTimeout(() => {
            boton.classList.remove('animate-pop');
        }, 250);

        const toastFlotante = document.createElement('div');
        toastFlotante.className = 'toast-agregado';
        toastFlotante.style.cssText = 'bottom: 45%; opacity: 0; transition: all 0.2s ease-in-out;';
        toastFlotante.innerHTML = `<i class="bi bi-check2"></i> +${cantidad} ${tipoAgregado}`;

        tarjeta.appendChild(toastFlotante);

        setTimeout(() => {
            toastFlotante.style.opacity = '1';
            toastFlotante.style.bottom = '55%';
        }, 10);

        setTimeout(() => {
            toastFlotante.style.opacity = '0';
            setTimeout(() => toastFlotante.remove(), 200);
        }, 800);
    }

    // Un toque agrega 1; mantener presionado abre el menú de cantidad
    const configurarAgregar = (boton, tipo, precio, minimo, etiqueta) => {
        const agregar = cantidad => {
            agregarAlCarrito(producto, tipo, precio, minimo, cantidad);
            dispararAnimacionAgregado(boton, etiqueta, cantidad);
            window.Sensacion?.tocar();
            actualizarInsignias();
        };
        boton.addEventListener('click', () => {
            if (boton.dataset.presionLarga) {
                delete boton.dataset.presionLarga;
                return;
            }
            agregar(1);
        });
        activarPresionLarga(boton, () => abrirMenuCantidad(boton, tipo, agregar));
    };

    configurarAgregar(tarjeta.querySelector('.btn-agregar-paquete'), 'Paquete', precioPaquete, descuentoPaquete, 'Paq.');
    configurarAgregar(tarjeta.querySelector('.btn-agregar-unidad'), 'Unidad', precioUnidad, descuentoUnidad, 'Unid.');

    columna.appendChild(tarjeta);
    return columna;
}

// Nota: el re-render del catálogo tras agregar se hace explícitamente con
// setTimeout(mostrarProductos, 650) desde los listeners de arriba, para dar
// tiempo a la animación. Por eso esta función ya no re-renderiza productos.
function agregarAlCarrito(producto, tipo, precioInicial, precioMinimo, cantidad = 1) {
    const nombre = obtenerNombre(producto);
    const propiedad = obtenerPropiedad(producto);
    const nroUnidades = obtenerNroUnidades(producto);
    const precioPaquete = obtenerPrecioPaquete(producto);
    const presentacionId = tipo === 'Unidad' ? producto._idUnidad : producto._idPaquete;

    const productoExistente = carrito.find(
        item =>
            item.nombre === nombre &&
            item.tipo === tipo &&
            item.propiedad === propiedad
    );

    if (productoExistente) {
        productoExistente.cantidad += cantidad;
        actualizarPrecioSiProporcional(productoExistente);
    } else {
        carrito.push({
            nombre: nombre,
            tipo: tipo,
            propiedad: propiedad,
            presentacionId: presentacionId,
            cantidad: cantidad,
            precio: precioInicial,
            precioMinimo: precioMinimo,
            precioOriginalUnidad: precioInicial,
            precioPaquete: precioPaquete,
            nroUnidades: nroUnidades,
            proporcionalActivo: false
        });
    }

    renderizarCarrito();
}

// -----------------------------------------------------------------------------
// Mantener presionado (≈0,45 s) para elegir la cantidad
// -----------------------------------------------------------------------------
function activarPresionLarga(boton, alPresionar) {
    let temporizador = null;
    let inicio = null;
    const cancelar = () => { clearTimeout(temporizador); temporizador = null; };
    boton.addEventListener('pointerdown', evento => {
        if (boton.disabled || (evento.pointerType === 'mouse' && evento.button !== 0)) return;
        inicio = { x: evento.clientX, y: evento.clientY };
        cancelar();
        temporizador = setTimeout(() => {
            temporizador = null;
            boton.dataset.presionLarga = '1';
            window.Sensacion?.tocar();
            alPresionar();
        }, 450);
    });
    boton.addEventListener('pointermove', evento => {
        // Si el dedo se mueve (está desplazando la lista), no es una presión larga
        if (inicio && Math.hypot(evento.clientX - inicio.x, evento.clientY - inicio.y) > 10) cancelar();
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(tipo => boton.addEventListener(tipo, cancelar));
    boton.addEventListener('contextmenu', evento => evento.preventDefault());
}

const menuCantidad = document.getElementById('menuCantidad');
const menuCantidadOpciones = document.getElementById('menuCantidadOpciones');
let alElegirCantidad = null;

function abrirMenuCantidad(boton, tipo, alElegir) {
    alElegirCantidad = alElegir;
    const opciones = [3, 5, 8, 10]; // las mismas para paquetes y unidades
    document.getElementById('menuCantidadTitulo').textContent =
        tipo === 'Paquete' ? '¿Cuántos paquetes?' : '¿Cuántas unidades?';
    menuCantidadOpciones.innerHTML = opciones.map(n => `<button type="button" data-cantidad="${n}">${n}</button>`).join('');
    menuCantidad.hidden = false;

    // Encima del botón, sin salirse de la pantalla
    const r = boton.getBoundingClientRect();
    const m = menuCantidad.getBoundingClientRect();
    const izquierda = Math.min(Math.max(12, r.left + r.width / 2 - m.width / 2), window.innerWidth - m.width - 12);
    const arriba = r.top - m.height - 8 >= 12 ? r.top - m.height - 8 : r.bottom + 8;
    menuCantidad.style.left = `${izquierda}px`;
    menuCantidad.style.top = `${arriba}px`;
    menuCantidadOpciones.querySelector('button').focus({ preventScroll: true });
}

function cerrarMenuCantidad() {
    menuCantidad.hidden = true;
    alElegirCantidad = null;
}

menuCantidadOpciones.addEventListener('click', evento => {
    const boton = evento.target.closest('[data-cantidad]');
    if (!boton || !alElegirCantidad) return;
    const elegir = alElegirCantidad;
    cerrarMenuCantidad();
    elegir(Number(boton.dataset.cantidad));
});

document.addEventListener('pointerdown', evento => {
    if (!menuCantidad.hidden && !menuCantidad.contains(evento.target) && !evento.target.closest('.btn-agregar')) {
        cerrarMenuCantidad();
    }
});
document.addEventListener('keydown', evento => {
    if (evento.key === 'Escape' && !menuCantidad.hidden) cerrarMenuCantidad();
});
window.addEventListener('scroll', () => { if (!menuCantidad.hidden) cerrarMenuCantidad(); }, { passive: true });

// -----------------------------------------------------------------------------
// Deshacer: un aviso de 5 segundos tras quitar un producto o vaciar el carrito
// -----------------------------------------------------------------------------
const avisoDeshacer = document.getElementById('avisoDeshacer');
let accionDeshacer = null;
let temporizadorDeshacer = null;

function mostrarDeshacer(texto, alDeshacer) {
    accionDeshacer = alDeshacer;
    document.getElementById('avisoDeshacerTexto').textContent = texto;
    avisoDeshacer.hidden = false;
    clearTimeout(temporizadorDeshacer);
    temporizadorDeshacer = setTimeout(ocultarDeshacer, 5000);
}

function ocultarDeshacer() {
    clearTimeout(temporizadorDeshacer);
    avisoDeshacer.hidden = true;
    accionDeshacer = null;
}

document.getElementById('btnDeshacer').addEventListener('click', () => {
    const accion = accionDeshacer;
    ocultarDeshacer();
    if (accion) accion();
});

// -----------------------------------------------------------------------------
// Precio por debajo del agarre (solo si la base envió costos: admin / encargado)
// -----------------------------------------------------------------------------
function costoDe(item) {
    return costoPorPresentacion.get(item.presentacionId) || 0;
}

function precioFinal(item) {
    return (item.tipo === 'Unidad' && item.proporcionalActivo) ? calcularPrecioProporcional(item) : item.precio;
}

function bajoAgarre(item) {
    const costo = costoDe(item);
    return costo > 0 && precioFinal(item) < costo;
}

function crearItemCarrito(item, index) {
    const subtotal = calcularSubtotalItem(item);

    const itemHTML = document.createElement('div');
    itemHTML.className = 'item-carrito';

    let switchProporcionalHTML = '';
    if (item.tipo === 'Unidad') {
        switchProporcionalHTML = `
            <div class="form-check form-switch item-proporcional">
                <input class="form-check-input check-proporcional" type="checkbox" role="switch" id="prop_${index}" ${item.proporcionalActivo ? 'checked' : ''}>
                <label class="form-check-label" for="prop_${index}">
                    Precio de paquete (${item.nroUnidades} un.)
                </label>
            </div>
        `;
    }


    itemHTML.innerHTML = `
        <div class="item-cabecera">
            <div>
                <span class="item-tipo">${window.icono(item.tipo === 'Paquete' ? 'paquete' : 'unidad')} ${escaparHTML(item.tipo)}</span>
                <div class="item-nombre">${escaparHTML(item.nombre)}</div>
            </div>
            <button type="button" class="boton boton-icono boton-peligro-suave btn-eliminar" title="Quitar producto" aria-label="Quitar producto">
                ${window.icono('eliminar')}
            </button>
        </div>

        <div class="item-campos">
            <div>
                <span class="campo-etiqueta">Precio unit.</span>
                <div class="campo-control">
                    <span class="campo-prefijo">Bs</span>
                    <input type="number" class="input-precio" aria-label="Precio unitario" min="${item.precioMinimo}" step="0.10" value="${item.precio.toFixed(2)}">
                </div>
            </div>
            <div>
                <span class="campo-etiqueta">Cantidad</span>
                <div class="campo-control cantidad">
                    <button type="button" class="btn-paso btn-restar" aria-label="Restar">−</button>
                    <input type="number" class="input-cantidad" aria-label="Cantidad" min="1" value="${item.cantidad}">
                    <button type="button" class="btn-paso btn-sumar" aria-label="Sumar">+</button>
                </div>
            </div>
        </div>

        <div class="item-pie">
            <span>Mín: Bs ${item.precioMinimo.toFixed(2)}</span>
            <span class="item-subtotal">Subtotal: <strong>Bs ${subtotal.toFixed(2)}</strong></span>
        </div>
        ${bajoAgarre(item) ? `<div class="aviso-agarre" role="note"><i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> Por debajo del agarre (Bs ${costoDe(item).toFixed(2)})</div>` : ''}

        ${switchProporcionalHTML}
    `;

    itemHTML.querySelector('.btn-restar').addEventListener('click', () => {
        cambiarCantidad(index, -1);
    });

    itemHTML.querySelector('.btn-sumar').addEventListener('click', () => {
        cambiarCantidad(index, 1);
    });

    const inputCantidad = itemHTML.querySelector('.input-cantidad');
    inputCantidad.addEventListener('change', () => {
        let nuevaCantidad = parseInt(inputCantidad.value, 10);
        if (isNaN(nuevaCantidad) || nuevaCantidad <= 0) {
            nuevaCantidad = 1;
            inputCantidad.value = 1;
        }

        carrito[index].cantidad = nuevaCantidad;
        actualizarPrecioSiProporcional(carrito[index]);

        renderizarCarrito();
    });

    // Se quita al instante; el aviso permite deshacerlo
    itemHTML.querySelector('.btn-eliminar').addEventListener('click', () => eliminarDelCarrito(index));

    const checkProporcional = itemHTML.querySelector('.check-proporcional');
    if (checkProporcional) {
        checkProporcional.addEventListener('change', () => {
            item.proporcionalActivo = checkProporcional.checked;
            if (item.proporcionalActivo) {
                item.precio = calcularPrecioProporcional(item);
            } else {
                item.precio = item.precioOriginalUnidad;
            }
            renderizarCarrito();
        });
    }

    const inputPrecio = itemHTML.querySelector('.input-precio');

    inputPrecio.addEventListener('change', () => {
        let nuevoPrecio = redondearADecimo(convertirPrecio(inputPrecio.value));

        if (nuevoPrecio < item.precioMinimo) {
            nuevoPrecio = item.precioMinimo;

            mostrarAviso(
                'Precio no permitido',
                `El precio mínimo permitido es Bs ${item.precioMinimo.toFixed(2)}.`
            );
        }

        item.precio = nuevoPrecio;
        if (item.tipo === 'Unidad') {
            item.proporcionalActivo = false;
        }
        renderizarCarrito();
    });

    return itemHTML;
}

function renderizarCarrito() {
    if (carrito.length === 0) {
        const carritoVacio = `
            <div class="carrito-vacio text-center">
                <i class="bi bi-cart-x"></i>
                <p class="mt-2">No hay productos agregados</p>
            </div>
        `;

        if (carritoContainer) {
            carritoContainer.innerHTML = carritoVacio;
        }

        if (carritoContainerMovil) {
            carritoContainerMovil.innerHTML = carritoVacio;
        }

        if (resumenVenta) {
            resumenVenta.classList.add('d-none');
        }

        actualizarResumen();
    actualizarInsignias();
        return;
    }

    carritoContainer.innerHTML = '';
    carritoContainerMovil.innerHTML = '';

    carrito.forEach((item, index) => {
        carritoContainer.appendChild(
            crearItemCarrito(item, index)
        );

        carritoContainerMovil.appendChild(
            crearItemCarrito(item, index)
        );
    });

    actualizarResumen();
    actualizarInsignias();
}

function cambiarCantidad(index, cambio) {
    if (!carrito[index]) return;

    carrito[index].cantidad += cambio;

    if (carrito[index].cantidad <= 0) {
        carrito.splice(index, 1);
    } else {
        actualizarPrecioSiProporcional(carrito[index]);
    }

    renderizarCarrito();
    actualizarInsignias();
}

function eliminarDelCarrito(index) {
    const [quitado] = carrito.splice(index, 1);
    if (!quitado) return;

    renderizarCarrito();
    actualizarInsignias();
    mostrarDeshacer(`Se quitó ${quitado.nombre}`, () => {
        carrito.splice(Math.min(index, carrito.length), 0, quitado);
        renderizarCarrito();
        actualizarInsignias();
    });
}

function actualizarResumen() {
    let cantidadProductos = 0;
    let total = 0;

    carrito.forEach(item => {
        cantidadProductos += item.cantidad;
        total += calcularSubtotalItem(item);
    });

    totalProductos.textContent = cantidadProductos;
    totalVenta.textContent = `Bs ${total.toFixed(2)}`;

    if (carrito.length > 0) {
        resumenVenta.classList.remove('d-none');
    } else {
        resumenVenta.classList.add('d-none');
    }
}

if (btnLimpiar) {
    btnLimpiar.addEventListener('click', () => {
        if (carrito.length === 0) return;

        // Se vacía al instante; el aviso permite deshacerlo
        const copia = carrito.slice();
        carrito = [];
        renderizarCarrito();
        actualizarInsignias();
        mostrarDeshacer(`Se vació el carrito (${copia.length} ${copia.length === 1 ? 'producto' : 'productos'})`, () => {
            carrito = copia;
            renderizarCarrito();
            actualizarInsignias();
        });
    });
}

function generarCodigoVenta() {
    const fecha = new Date();

    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    const hora = String(fecha.getHours()).padStart(2, '0');
    const minuto = String(fecha.getMinutes()).padStart(2, '0');
    const segundo = String(fecha.getSeconds()).padStart(2, '0');
    
    return `V-${anio}${mes}${dia}-${hora}${minuto}${segundo}`;
}

function cambiarEstadoBotonesVenta(cargando) {
    const botones = [
        btnRegistrarVenta,
        btnRegistrarVentaMovil
    ];

    botones.forEach(boton => {
        if (!boton) return;

        boton.disabled = cargando;

        if (cargando) {
            boton.innerHTML = `
                <span class="spinner-border spinner-border-sm me-2"></span>
                Registrando...
            `;
        } else {
            boton.innerHTML = `
                <i class="bi bi-check-circle-fill"></i>
                Registrar venta
            `;
        }
    });
}

// Consulta al backend si una venta con este código ya quedó registrada.
// Se usa para distinguir "de verdad falló" de "falló la respuesta pero el
// dato sí se guardó" (típico con señal móvil débil).
async function verificarVentaRegistrada(codigoVenta) {
    try {
        return await Datos.ventaExiste(codigoVenta);
    } catch (errorVerificacion) {
        console.error('No se pudo verificar el estado de la venta:', errorVerificacion);
        return false;
    }
}

// Nombre del cliente (opcional). Hay un campo en el detalle de escritorio y otro en el del celular.
const camposCliente = [...document.querySelectorAll('.input-cliente-venta')];

function nombreClienteVenta() {
    const campo = camposCliente.find(c => c.value.trim());
    return campo ? campo.value.trim().replace(/\s+/g, ' ') : '';
}

function limpiarClienteVenta() {
    camposCliente.forEach(c => { c.value = ''; });
}

camposCliente.forEach(campo => {
    campo.addEventListener('input', () => {
        camposCliente.forEach(otro => { if (otro !== campo) otro.value = campo.value; });
    });
});

function finalizarVentaExitosa(codigoVenta, detalle, cliente) {
    const fechaVenta = new Date();

    const venta = {
        codigoVenta: codigoVenta,
        cliente: cliente || 'S/N',
        fecha: fechaVenta.toLocaleString('es-BO'),
        detalle: JSON.parse(JSON.stringify(detalle)),
        total: detalle.reduce((total, item) => total + (item.cantidad * item.precio), 0)
    };

    sessionStorage.setItem('notaVenta', JSON.stringify(venta));

    limpiarClienteVenta();
    ocultarDeshacer();
    window.Sensacion?.exito();
    carrito = [];
    renderizarCarrito();
    actualizarInsignias();

    mostrarExito(
        'Venta registrada',
        `La venta fue registrada correctamente. Código: ${codigoVenta}.`,
        () => {
            window.location.href = './nota.html';
        }
    );
}

// Detalle del carrito con el precio final de cada línea (venta y préstamo)
function detalleDelCarrito() {
    return carrito.map(item => ({
        nombre: item.nombre,
        tipo: item.tipo,
        propiedad: item.propiedad || '',
        presentacionId: item.presentacionId,
        proporcional: Boolean(item.tipo === 'Unidad' && item.proporcionalActivo),
        cantidad: item.cantidad,
        precio: (item.tipo === 'Unidad' && item.proporcionalActivo)
            ? calcularPrecioProporcional(item)
            : item.precio
    }));
}

async function enviarVenta() {
    if (ventaEnProceso) return;

    ventaEnProceso = true;
    cambiarEstadoBotonesVenta(true);

    let codigoVenta = generarCodigoVenta();
    const detalle = detalleDelCarrito();
    const cliente = nombreClienteVenta();

    try {
        // La venta es idempotente por código: reenviarla nunca la duplica.
        const resultado = await Datos.registrarVenta(codigoVenta, detalle, cliente);

        if (!resultado.success) {
            const rechazo = new Error(resultado.message || 'No se pudo registrar la venta');
            rechazo.rechazadaPorServidor = true;
            throw rechazo;
        }

        // El servidor puede haber ajustado el código si coincidía con otro usuario
        codigoVenta = resultado.codigoVenta || codigoVenta;
        finalizarVentaExitosa(codigoVenta, detalle, cliente);
    } catch (error) {
        console.error(error);

        // La petición falló (timeout, red cortada, respuesta ilegible, etc.)
        // pero en móvil con señal débil es común que el servidor sí haya
        // procesado la venta y solo se perdió la respuesta de vuelta.
        // Antes de mostrar el error, verificamos si el código ya existe.
        const yaRegistrada = error && error.rechazadaPorServidor
            ? false
            : await verificarVentaRegistrada(codigoVenta);

        if (yaRegistrada) {
            finalizarVentaExitosa(codigoVenta, detalle, cliente);
        } else {
            ventaEnProceso = false;
            cambiarEstadoBotonesVenta(false);

            const mensajeError = error && error.name === 'AbortError'
                ? 'La conexión tardó demasiado. Verifica tu señal e intenta nuevamente.'
                : (error.message || 'No se pudo registrar la venta. Intenta nuevamente.');

            mostrarAviso('Error al registrar', mensajeError);
            return;
        }
    }

    ventaEnProceso = false;
    cambiarEstadoBotonesVenta(false);
}

function registrarVenta() {
    if (ventaEnProceso) return;

    if (carrito.length === 0) {
        mostrarAviso(
            'Carrito vacío',
            'Agrega al menos un producto antes de registrar la venta.'
        );
        return;
    }

    let cantidadProductos = 0;
    let totalVentaCalculado = 0;

    carrito.forEach(item => {
        cantidadProductos += item.cantidad;
        totalVentaCalculado += calcularSubtotalItem(item);
    });

    mostrarConfirmacionVenta(
        '¿Registrar venta?',
        `Se registrarán ${cantidadProductos} producto(s) por un total de Bs ${totalVentaCalculado.toFixed(2)}. Cliente: ${nombreClienteVenta() || 'S/N'}.` +
            (carrito.some(bajoAgarre) ? ` Atención: ${carrito.filter(bajoAgarre).length} producto(s) por debajo del precio de agarre.` : ''),
        enviarVenta
    );
}

if (btnRegistrarVenta) {
    btnRegistrarVenta.addEventListener(
        'click',
        registrarVenta
    );
}

if (btnRegistrarVentaMovil) {
    btnRegistrarVentaMovil.addEventListener(
        'click',
        registrarVenta
    );
}

// -----------------------------------------------------------------------------
// Préstamo: el carrito se registra a nombre de una persona sin cobrarlo.
// Se cobra (pasa a venta) o se marca devuelto en prestamos.html.
// -----------------------------------------------------------------------------
const dialogoPrestamo = document.getElementById('dialogoPrestamo');
const formPrestamo = document.getElementById('formPrestamo');
const prestamoNombre = document.getElementById('prestamoNombre');
const prestamoCelular = document.getElementById('prestamoCelular');
const prestamoNota = document.getElementById('prestamoNota');
const prestamoError = document.getElementById('prestamoError');
const btnConfirmarPrestamo = document.getElementById('btnConfirmarPrestamo');

function errorPrestamo(texto) {
    prestamoError.textContent = texto || '';
    prestamoError.hidden = !texto;
}

function abrirPrestamo() {
    if (ventaEnProceso) return;
    if (carrito.length === 0) {
        mostrarAviso('Carrito vacío', 'Agrega los productos que se lleva la persona antes de registrar el préstamo.');
        return;
    }

    // El detalle del celular es un modal de Bootstrap: se cierra para que no tome el foco
    const modalCarrito = document.getElementById('modalCarrito');
    const instancia = modalCarrito && bootstrap.Modal.getInstance(modalCarrito);
    if (instancia) instancia.hide();

    const cantidad = carrito.reduce((suma, item) => suma + item.cantidad, 0);
    const total = carrito.reduce((suma, item) => suma + calcularSubtotalItem(item), 0);
    document.getElementById('resumenPrestamo').textContent =
        `${cantidad} producto(s) · Bs ${total.toFixed(2)}`;
    errorPrestamo('');
    if (!prestamoNombre.value.trim()) prestamoNombre.value = nombreClienteVenta();
    dialogoPrestamo.showModal();
    prestamoNombre.focus();
}

function cerrarPrestamo() {
    if (ventaEnProceso) return;
    dialogoPrestamo.close();
}

function finalizarPrestamo(codigo, detalle, persona) {
    sessionStorage.setItem('notaPrestamo', JSON.stringify({
        codigo,
        fecha: new Date().toLocaleString('es-BO'),
        persona: persona.nombre,
        celular: persona.celular,
        observaciones: persona.observaciones,
        detalle: JSON.parse(JSON.stringify(detalle))
    }));

    carrito = [];
    limpiarClienteVenta();
    ocultarDeshacer();
    window.Sensacion?.exito();
    renderizarCarrito();
    actualizarInsignias();
    formPrestamo.reset();
    dialogoPrestamo.close();

    mostrarExito(
        'Préstamo registrado',
        `${persona.nombre} se lleva los productos. Código: ${codigo}. Cóbralo o márcalo como devuelto en Préstamos.`,
        () => { window.location.href = './nota.html?tipo=prestamo'; }
    );
}

async function enviarPrestamo(evento) {
    evento.preventDefault();
    if (ventaEnProceso) return;

    const persona = {
        nombre: prestamoNombre.value.trim(),
        celular: prestamoCelular.value.trim(),
        observaciones: prestamoNota.value.trim()
    };
    if (!persona.nombre) {
        errorPrestamo('Escribe el nombre de la persona que se lleva los productos.');
        prestamoNombre.focus();
        return;
    }
    if (carrito.length === 0) {
        errorPrestamo('El carrito está vacío.');
        return;
    }

    ventaEnProceso = true;
    errorPrestamo('');
    const textoBoton = btnConfirmarPrestamo.innerHTML;
    btnConfirmarPrestamo.disabled = true;
    btnConfirmarPrestamo.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Registrando...';

    let codigo = generarCodigoVenta().replace(/^V-/, 'P-');
    const detalle = detalleDelCarrito();

    try {
        let registrado = false;
        try {
            const resultado = await Datos.registrarPrestamo(codigo, detalle, persona);
            if (!resultado.success) {
                errorPrestamo(resultado.message || 'No se pudo registrar el préstamo.');
                return;
            }
            codigo = resultado.codigo || codigo;
            registrado = true;
        } catch (error) {
            // Igual que la venta: con señal débil puede haberse guardado y perderse la respuesta
            console.error(error);
            try {
                registrado = await Datos.prestamoExiste(codigo);
            } catch (errorVerificacion) {
                registrado = false;
            }
            if (!registrado) {
                errorPrestamo(error && error.name === 'AbortError'
                    ? 'La conexión tardó demasiado. Verifica tu señal e intenta nuevamente.'
                    : (error.message || 'No se pudo registrar el préstamo. Intenta nuevamente.'));
                return;
            }
        }

        ventaEnProceso = false;
        finalizarPrestamo(codigo, detalle, persona);
    } finally {
        ventaEnProceso = false;
        btnConfirmarPrestamo.disabled = false;
        btnConfirmarPrestamo.innerHTML = textoBoton;
    }
}

['btnPrestamo', 'btnPrestamoMovil'].forEach(id => {
    const boton = document.getElementById(id);
    if (boton) boton.addEventListener('click', abrirPrestamo);
});

if (dialogoPrestamo) {
    formPrestamo.addEventListener('submit', enviarPrestamo);
    dialogoPrestamo.querySelectorAll('[data-cerrar]').forEach(boton => boton.addEventListener('click', cerrarPrestamo));
    dialogoPrestamo.addEventListener('cancel', evento => {
        if (ventaEnProceso) evento.preventDefault();
    });
}

// Debounce ligero para no reconstruir todo el catálogo en cada tecla
buscarProducto.addEventListener('input', () => {
    clearTimeout(debounceBusqueda);
    debounceBusqueda = setTimeout(mostrarProductos, 180);
});

function escaparHTML(texto) {
    const div = document.createElement('div');
    div.textContent = texto;
    return div.innerHTML;
}

iniciarModalConfirmacion();
cargarProductos().then(cargarExtras);
