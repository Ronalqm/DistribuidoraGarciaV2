'use strict';

Datos.requerirSesion();

const lista = document.getElementById('listaProductos');
const buscador = document.getElementById('buscarProducto');
const filtros = document.getElementById('filtros');
const filtroCategoria = document.getElementById('filtroCategoria');
const filtroPropiedad = document.getElementById('filtroPropiedad');
const btnNuevo = document.getElementById('btnNuevoProducto');
const resumen = document.getElementById('resumenProductos');
const dialogo = document.getElementById('dialogoProducto');
const aviso = document.getElementById('aviso');

let productos = [];
let esAdmin = false;
let filtroActual = 'todos';
let guardando = false;
let temporizadorAviso = null;

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

function escaparHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function normalizar(valor) {
    return String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function bs(valor) {
    return 'Bs ' + (Number(valor) || 0).toFixed(2);
}

function mostrarAviso(texto, error = false) {
    aviso.textContent = texto;
    aviso.className = 'aviso' + (error ? ' error' : '');
    aviso.hidden = false;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => { aviso.hidden = true; }, 3500);
}

function rutaImagen(nombre) {
    return './Imagenes productos/' + encodeURIComponent(nombre) + '.jpg';
}

function textoError(error) {
    return error instanceof Datos.ErrorDatos
        ? error.message
        : 'No se pudo conectar. Revisa tu conexión e intenta de nuevo.';
}

// -----------------------------------------------------------------------------
// Carga y lista
// -----------------------------------------------------------------------------

function filasEsqueleto() {
    const linea = (ancho, alto) => `<span class="esqueleto-linea" style="width: ${ancho};${alto ? ` height: ${alto};` : ''}"></span>`;
    return `
        <tr class="producto-fila esqueleto" aria-hidden="true">
            <td>${linea('70%', '16px')}<div class="mt-2">${linea('45%')}</div></td>
            <td>${linea('60%')}<div class="mt-2">${linea('40%')}</div></td>
            <td>${linea('60%')}<div class="mt-2">${linea('40%')}</div></td>
            <td class="col-disp">${linea('6rem', '22px')}</td>
            <td class="col-acc">${linea('5rem', '40px')}</td>
        </tr>`.repeat(6);
}

async function cargarProductos() {
    lista.innerHTML = filasEsqueleto();
    lista.setAttribute('aria-busy', 'true');

    try {
        const [datos, admin] = await Promise.all([
            Datos.productosAdmin(),
            Datos.esAdmin().catch(() => false)
        ]);
        productos = datos;
        esAdmin = admin;
        btnNuevo.hidden = !esAdmin;
        llenarSelectores();
        renderizar();
    } catch (error) {
        console.error('Error al cargar productos:', error);
        lista.innerHTML = `
            <tr><td colspan="5" class="estado-lista">
                ${escaparHTML(textoError(error))}
                <div class="mt-3"><button type="button" class="boton boton-neutro" id="btnReintentar">${icono('reintentar')} Reintentar</button></div>
            </td></tr>`;
        document.getElementById('btnReintentar').addEventListener('click', cargarProductos);
    } finally {
        lista.removeAttribute('aria-busy');
    }
}

function valoresUnicos(campo) {
    return [...new Set(productos.map(p => p[campo]).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'es'));
}

function llenarSelectores() {
    for (const [select, campo, todos] of [
        [filtroCategoria, 'categoria', 'Todas las categorías'],
        [filtroPropiedad, 'propietario', 'Todas las propiedades']
    ]) {
        const actual = select.value;
        select.innerHTML = `<option value="">${todos}</option>` +
            valoresUnicos(campo).map(v => `<option value="${escaparHTML(v)}">${escaparHTML(v)}</option>`).join('');
        select.value = valoresUnicos(campo).includes(actual) ? actual : '';
    }
}

function cumpleFiltro(producto, filtro) {
    if (filtro === 'inactivos') return !producto.activo;
    if (!producto.activo) return false;
    if (filtro === 'disponibles') return producto.disponible;
    if (filtro === 'sinstock') return !producto.disponible;
    return true;
}

function renderizar() {
    const texto = normalizar(buscador.value);
    const categoria = filtroCategoria.value;
    const propiedad = filtroPropiedad.value;

    const base = productos.filter(p =>
        (!categoria || p.categoria === categoria) &&
        (!propiedad || p.propietario === propiedad) &&
        (!texto || normalizar(`${p.nombre} ${p.palabrasClave} ${p.categoria} ${p.propietario}`).includes(texto))
    );

    for (const filtro of ['todos', 'disponibles', 'sinstock', 'inactivos']) {
        filtros.querySelector(`[data-cuenta="${filtro}"]`).textContent = base.filter(p => cumpleFiltro(p, filtro)).length;
    }

    const visibles = base.filter(p => cumpleFiltro(p, filtroActual));
    const activos = productos.filter(p => p.activo);
    resumen.textContent = `${activos.length} productos activos · ${activos.filter(p => !p.disponible).length} sin stock`;

    if (!visibles.length) {
        lista.innerHTML = '<tr><td colspan="5" class="estado-lista">No hay productos con esos filtros.</td></tr>';
        return;
    }

    lista.innerHTML = visibles.map(filaProducto).join('');
}

function filaProducto(p) {
    const meta = [p.categoria, p.propietario].filter(Boolean).join(' · ') || 'Sin categoría';
    const unidad = p.precioUnidad !== null
        ? `<span class="precio-etq">Unidad</span><span class="precio-val">${bs(p.precioUnidad)}</span><span class="precio-min">Mín. ${bs(p.minimoUnidad)}</span>`
        : `<span class="precio-etq">Unidad</span><span class="precio-min">No se vende suelto</span>`;

    const disponibilidad = esAdmin
        ? `<label class="interruptor form-switch">
               <input class="form-check-input" type="checkbox" role="switch" data-id="${p.id}"
                      ${p.disponible ? 'checked' : ''} ${p.activo ? '' : 'disabled'}
                      aria-label="Disponible: ${escaparHTML(p.nombre)}">
               <span class="interruptor-texto ${p.disponible ? 'si' : 'no'}">${p.disponible ? 'Disponible' : 'Sin stock'}</span>
           </label>`
        : `<span class="estado-pastilla ${p.disponible ? 'si' : 'no'}">${p.disponible ? 'Disponible' : 'Sin stock'}</span>`;

    return `
        <tr class="producto-fila${p.activo ? '' : ' inactivo'}">
            <td>
                <div class="prod-celda">
                    <div class="prod-foto">
                        <img src="${escaparHTML(rutaImagen(p.nombreImagen || p.nombre))}" alt="" loading="lazy"
                             onerror="this.parentElement.classList.add('sin-foto'); this.remove();">
                        <i class="bi bi-box-seam" aria-hidden="true"></i>
                    </div>
                    <div class="prod-texto">
                        <div class="prod-nombre">${escaparHTML(p.nombre)}</div>
                        <div class="prod-meta">${escaparHTML(meta)}</div>
                        ${p.activo ? '' : '<span class="etiqueta-inactivo">Inactivo</span>'}
                    </div>
                </div>
            </td>
            <td>
                ${p.seVende ? `
                    <span class="precio-etq">Paquete · ${p.nroUnidades} un.</span>
                    <span class="precio-val">${bs(p.precioPaquete)}</span>
                    <span class="precio-min">Mín. ${bs(p.minimoPaquete)}</span>
                    ${esAdmin && p.costoPaquete > 0 ? `<span class="precio-min">Agarre ${bs(p.costoPaquete)}</span>` : ''}
                ` : `<span class="precio-etq">Paquete</span><span class="precio-min">No se vende</span>`}
                ${p.retornable && p.nroUnidades > 1 ? `<span class="precio-min">Garantía: caja de ${p.nroUnidades} botellas</span>` : ''}
            </td>
            <td>${unidad}</td>
            <td class="col-disp">${disponibilidad}</td>
            <td class="col-acc text-end">${esAdmin ? `<button type="button" class="boton boton-chico boton-info btn-editar" data-editar="${p.id}">${icono('editar')} Editar</button>` : ''}</td>
        </tr>`;
}

// -----------------------------------------------------------------------------
// Disponible / Sin stock
// -----------------------------------------------------------------------------

lista.addEventListener('change', async evento => {
    const casilla = evento.target.closest('input[data-id]');
    if (!casilla) return;

    const producto = productos.find(p => p.id === casilla.dataset.id);
    const nuevo = casilla.checked;
    casilla.disabled = true;

    try {
        await Datos.cambiarEstadoProducto(producto.id, { disponible: nuevo });
        producto.disponible = nuevo;
        renderizar();
        mostrarAviso(`${producto.nombre}: ${nuevo ? 'disponible' : 'sin stock'}`);
    } catch (error) {
        casilla.checked = !nuevo;
        casilla.disabled = false;
        mostrarAviso(textoError(error), true);
    }
});

lista.addEventListener('click', evento => {
    const boton = evento.target.closest('[data-editar]');
    if (boton) abrirFormulario(productos.find(p => p.id === boton.dataset.editar));
});

// -----------------------------------------------------------------------------
// Formulario: nuevo / editar
// -----------------------------------------------------------------------------

function abrirFormulario(producto) {
    const p = producto || {
        id: '', nombre: '', categoria: '', propietario: '', nombreImagen: '', palabrasClave: '',
        disponible: true, activo: true, retornable: false,
        seVende: true,
        nroUnidades: '', precioPaquete: '', minimoPaquete: '', precioUnidad: null, minimoUnidad: null, costoPaquete: ''
    };
    const nuevo = !p.id;
    const opciones = campo => valoresUnicos(campo).map(v => `<option value="${escaparHTML(v)}"></option>`).join('');
    const num = v => (v === null || v === undefined || v === '') ? '' : Number(v);
    // Montos con coma decimal, como se escriben en el teclado del celular
    const monto = v => num(v) === '' ? '' : String(Math.round(Number(v) * 100) / 100).replace('.', ',');

    dialogo.innerHTML = `
        <form id="formProducto" novalidate>
            <header class="dlg-cabecera">
                <h3 id="tituloDialogo">${nuevo ? 'Nuevo producto' : 'Editar producto'}</h3>
                <button type="button" class="boton boton-icono boton-neutro" data-accion="cerrar" aria-label="Cerrar">${icono('cerrar')}</button>
            </header>

            <div class="dlg-cuerpo">
                <section class="bloque">
                    <div class="rejilla">
                        <div class="campo ancho">
                            <label for="fNombre">Nombre</label>
                            <input type="text" id="fNombre" maxlength="200" required value="${escaparHTML(p.nombre)}">
                        </div>
                        <div class="campo">
                            <label for="fCategoria">Categoría</label>
                            <input type="text" id="fCategoria" list="listaCategorias" maxlength="100" value="${escaparHTML(p.categoria)}">
                            <datalist id="listaCategorias">${opciones('categoria')}</datalist>
                        </div>
                        <div class="campo">
                            <label for="fPropiedad">Propiedad</label>
                            <input type="text" id="fPropiedad" list="listaPropiedades" maxlength="100" value="${escaparHTML(p.propietario)}">
                            <datalist id="listaPropiedades">${opciones('propietario')}</datalist>
                        </div>
                    </div>
                    <p class="ayuda">Si escribes una categoría o propiedad nueva, se crea al guardar.</p>
                </section>

                <section class="bloque">
                    <h4 class="bloque-titulo">Paquete</h4>
                    <div class="rejilla">
                        <div class="campo ancho">
                            <label for="fUnidades">Unidades por paquete</label>
                            <input type="number" id="fUnidades" min="1" step="1" inputmode="numeric" value="${num(p.nroUnidades)}">
                        </div>
                        <div class="campo">
                            <label for="fPrecioPaquete">Precio (Bs)</label>
                            <input type="text" id="fPrecioPaquete" class="campo-monto" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${monto(p.precioPaquete)}">
                        </div>
                        <div class="campo">
                            <label for="fMinimoPaquete">Precio mínimo (Bs)</label>
                            <input type="text" id="fMinimoPaquete" class="campo-monto" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${monto(p.minimoPaquete)}">
                        </div>
                        <div class="campo ancho">
                            <label for="fCostoPaquete">Precio de agarre del paquete (Bs)</label>
                            <input type="text" id="fCostoPaquete" class="campo-monto" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${p.costoPaquete ? monto(p.costoPaquete) : ''}">
                            <p class="ayuda" id="ayudaCosto">Lo que te cuesta el paquete. No lo ven los clientes ni los vendedores.</p>
                        </div>
                    </div>
                </section>

                <section class="bloque" id="bloqueUnidad">
                    <h4 class="bloque-titulo">Unidad</h4>
                    <div class="rejilla">
                        <div class="campo">
                            <label for="fPrecioUnidad">Precio (Bs)</label>
                            <input type="text" id="fPrecioUnidad" class="campo-monto" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${monto(p.precioUnidad)}">
                        </div>
                        <div class="campo">
                            <label for="fMinimoUnidad">Precio mínimo (Bs)</label>
                            <input type="text" id="fMinimoUnidad" class="campo-monto" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${monto(p.minimoUnidad)}">
                        </div>
                    </div>
                    <p class="ayuda">Déjalo vacío si este producto no se vende suelto.</p>
                </section>

                <section class="bloque opciones">
                    <label class="interruptor form-switch">
                        <span>Disponible</span>
                        <input class="form-check-input" type="checkbox" role="switch" id="fDisponible" ${p.disponible ? 'checked' : ''}>
                    </label>
                    <label class="interruptor form-switch">
                        <span>Retornable (se presta con garantía)</span>
                        <input class="form-check-input" type="checkbox" role="switch" id="fRetornable" ${p.retornable ? 'checked' : ''}>
                    </label>
                    <p class="ayuda" id="ayudaSinVenta" ${p.retornable ? '' : 'hidden'}>En Garantías se cuentan cajas y botellas con las Unidades por paquete (ej. 12). Si es un envase que no se vende, deja vacíos los precios.</p>
                    <p class="ayuda">El monto de cada garantía se escribe al registrarla en Garantías.</p>
                </section>

                <section class="bloque">
                    <div class="rejilla">
                        <div class="campo ancho">
                            <label for="fPalabras">Palabras clave para buscar</label>
                            <input type="text" id="fPalabras" maxlength="300" placeholder="Ej. coca, gaseosa" value="${escaparHTML(p.palabrasClave)}">
                        </div>
                        <div class="campo ancho">
                            <label for="fImagen">Nombre de la imagen</label>
                            <input type="text" id="fImagen" maxlength="200" value="${escaparHTML(p.nombreImagen)}">
                            <p class="ayuda">Nombre del archivo en "Imagenes productos", sin ".jpg". Vacío usa el nombre del producto.</p>
                            <div class="vista-previa" id="vistaPrevia"></div>
                        </div>
                    </div>
                </section>

                <div class="dlg-error" id="errorFormulario" role="alert" hidden></div>
            </div>

            <footer class="dlg-pie">
                ${nuevo ? '' : `<button type="button" class="boton ${p.activo ? 'boton-peligro-suave' : 'boton-info reactivar'} btn-desactivar" data-accion="estado">${icono('desactivar')} ${p.activo ? 'Desactivar producto' : 'Reactivar producto'}</button>`}
                <div class="dlg-pie-derecha">
                    <button type="button" class="boton boton-neutro" data-accion="cerrar">${icono('cerrar')} Cancelar</button>
                    <button type="submit" class="boton boton-principal" id="btnGuardar">${icono('guardar')} Guardar</button>
                </div>
            </footer>
        </form>`;

    dialogo.dataset.id = p.id;
    dialogo.dataset.activo = String(p.activo);
    actualizarFormulario();
    dialogo.showModal();
    if (nuevo) document.getElementById('fNombre').focus();
}

function actualizarFormulario() {
    const costo = leerMonto(document.getElementById('fCostoPaquete').value) || 0;
    const minimo = leerMonto(document.getElementById('fMinimoPaquete').value) || 0;
    const ayudaCosto = document.getElementById('ayudaCosto');
    ayudaCosto.textContent = costo > 0 && minimo > 0 && costo > minimo
        ? 'Ojo: el agarre es mayor que el precio mínimo, vender al mínimo daría pérdida.'
        : 'Lo que te cuesta el paquete. No lo ven los clientes ni los vendedores.';
    ayudaCosto.classList.toggle('aviso-costo', costo > minimo && costo > 0 && minimo > 0);

    const unidades = Number(document.getElementById('fUnidades').value);
    document.getElementById('bloqueUnidad').hidden = unidades === 1;

    const retornable = document.getElementById('fRetornable').checked;
    document.getElementById('ayudaSinVenta').hidden = !retornable;

    const nombre = document.getElementById('fImagen').value.trim() || document.getElementById('fNombre').value.trim();
    const previa = document.getElementById('vistaPrevia');
    if (!nombre) {
        previa.textContent = 'Sin imagen';
        return;
    }
    const img = new Image();
    img.alt = '';
    img.onerror = () => { previa.textContent = 'No hay imagen con ese nombre'; };
    img.onload = () => { previa.replaceChildren(img); };
    img.src = rutaImagen(nombre);
}

function errorFormulario(texto) {
    const caja = document.getElementById('errorFormulario');
    caja.textContent = texto;
    caja.hidden = false;
    caja.scrollIntoView({ block: 'nearest' });
}

// Montos en Bs: "45,5" o "45.50", hasta 2 decimales. NaN si no es válido.
// (Campos de texto: en un celular en español el teclado escribe coma, y un campo
//  numérico la rechazaba y dejaba el precio vacío.)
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

dialogo.addEventListener('input', evento => {
    const campo = evento.target.closest('.campo-monto');
    if (!campo) return;
    const limpio = limpiarMonto(campo.value);
    if (limpio !== campo.value) campo.value = limpio;
});

function leerFormulario() {
    const valor = id => document.getElementById(id).value.trim();
    const numero = id => valor(id) === '' ? null : Number(valor(id));
    // Precios: coma o punto, hasta 2 decimales (NaN si no es un monto válido)
    const montoDe = id => valor(id) === '' ? null : leerMonto(valor(id));
    const unidades = numero('fUnidades');

    const datos = {
        id: dialogo.dataset.id || null,
        nombre: valor('fNombre'),
        categoria: valor('fCategoria'),
        propietario: valor('fPropiedad'),
        nombre_imagen: valor('fImagen'),
        palabras_clave: valor('fPalabras'),
        disponible: document.getElementById('fDisponible').checked,
        retornable: document.getElementById('fRetornable').checked,
        nro_unidades: unidades,
        precio_paquete: montoDe('fPrecioPaquete'),
        minimo_paquete: montoDe('fMinimoPaquete'),
        precio_unidad: unidades === 1 ? null : montoDe('fPrecioUnidad'),
        minimo_unidad: unidades === 1 ? null : montoDe('fMinimoUnidad'),
        costo_paquete: montoDe('fCostoPaquete')
    };

    // Las mismas reglas que valida la base, para avisar antes de enviar
    if (!datos.nombre) return { error: 'Escribe el nombre del producto.' };

    // Retornable sin ningún precio: envase que no se vende
    const sinVenta = datos.retornable && datos.precio_paquete === null && datos.minimo_paquete === null &&
        datos.precio_unidad === null && datos.minimo_unidad === null;
    if (sinVenta) {
        // Las unidades por paquete se guardan igual: Garantías las usa para contar cajas
        if (unidades !== null && (!Number.isInteger(unidades) || unidades < 1)) {
            return { error: 'Las unidades por paquete deben ser un número entero mayor que cero.' };
        }
        return { datos };
    }
    if (!Number.isInteger(unidades) || unidades < 1) return { error: 'Las unidades por paquete deben ser un número entero mayor que cero.' };
    if (!(datos.precio_paquete > 0)) return { error: 'El precio del paquete debe ser mayor que cero (por ejemplo 60 o 60,50).' };
    if (!(datos.minimo_paquete > 0) || datos.minimo_paquete > datos.precio_paquete) {
        return { error: 'El precio mínimo del paquete debe ser mayor que cero y no superar su precio.' };
    }
    if (datos.precio_unidad === null && datos.minimo_unidad !== null) {
        return { error: 'Escribe el precio por unidad o deja vacíos los dos campos de Unidad.' };
    }
    if (datos.precio_unidad !== null) {
        if (!(datos.precio_unidad > 0)) return { error: 'El precio por unidad debe ser mayor que cero.' };
        if (!(datos.minimo_unidad > 0) || datos.minimo_unidad > datos.precio_unidad) {
            return { error: 'El precio mínimo por unidad debe ser mayor que cero y no superar su precio.' };
        }
    }
    if (datos.costo_paquete !== null && !(datos.costo_paquete >= 0)) return { error: 'Escribe el precio de agarre como un monto, por ejemplo 45 o 45,50.' };

    return { datos };
}

async function guardar(evento) {
    evento.preventDefault();
    if (guardando) return;

    const { datos, error } = leerFormulario();
    if (error) {
        errorFormulario(error);
        return;
    }

    guardando = true;
    const boton = document.getElementById('btnGuardar');
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Guardando...';

    try {
        await Datos.guardarProducto(datos);
        dialogo.close();
        mostrarAviso(`Se guardó "${datos.nombre}".`);
        window.Sensacion?.exito();
        await cargarProductos();
    } catch (err) {
        errorFormulario(textoError(err));
        boton.disabled = false;
        boton.innerHTML = `${icono('guardar')} Guardar`;
    } finally {
        guardando = false;
    }
}

async function cambiarActivo(boton) {
    // Primer toque: pide confirmar. Segundo toque: aplica.
    if (!boton.dataset.confirmar) {
        boton.dataset.confirmar = '1';
        boton.innerHTML = icono('desactivar') + (dialogo.dataset.activo === 'true'
            ? ' Toca otra vez para desactivar'
            : ' Toca otra vez para reactivar');
        return;
    }

    const activar = dialogo.dataset.activo !== 'true';
    boton.disabled = true;
    try {
        await Datos.cambiarEstadoProducto(dialogo.dataset.id, { activo: activar });
        dialogo.close();
        mostrarAviso(activar ? 'Producto reactivado.' : 'Producto desactivado: ya no aparece en el POS ni en el catálogo.');
        await cargarProductos();
    } catch (err) {
        errorFormulario(textoError(err));
        boton.disabled = false;
    }
}

dialogo.addEventListener('click', evento => {
    const control = evento.target.closest('[data-accion]');
    if (!control || guardando) return;
    if (control.dataset.accion === 'cerrar') dialogo.close();
    if (control.dataset.accion === 'estado') cambiarActivo(control);
});

dialogo.addEventListener('input', evento => {
    if (['fUnidades', 'fImagen', 'fNombre', 'fCostoPaquete', 'fMinimoPaquete'].includes(evento.target.id)) actualizarFormulario();
});

dialogo.addEventListener('change', evento => {
    if (evento.target.id === 'fRetornable') actualizarFormulario();
});

dialogo.addEventListener('submit', guardar);

dialogo.addEventListener('cancel', evento => {
    if (guardando) evento.preventDefault();
});

// -----------------------------------------------------------------------------
// Búsqueda y filtros
// -----------------------------------------------------------------------------

let esperaBusqueda = null;
buscador.addEventListener('input', () => {
    clearTimeout(esperaBusqueda);
    esperaBusqueda = setTimeout(renderizar, 150);
});

filtros.addEventListener('click', evento => {
    const chip = evento.target.closest('[data-filtro]');
    if (!chip) return;
    filtroActual = chip.dataset.filtro;
    filtros.querySelectorAll('[data-filtro]').forEach(c => c.classList.toggle('activo', c === chip));
    renderizar();
});

filtroCategoria.addEventListener('change', renderizar);
filtroPropiedad.addEventListener('change', renderizar);
btnNuevo.addEventListener('click', () => abrirFormulario(null));

cargarProductos();
