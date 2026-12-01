const CACHE_KEY = "productos_cache";
const CURRENT_APP_VERSION = "3.2.5";
// Actualiza la versión en el footer automáticamente
const versionElement = document.getElementById('appVersion');
if (versionElement) {
    versionElement.innerText = CURRENT_APP_VERSION;
}

// 1. Limpieza inicial
if (sessionStorage.getItem("force_reload") === "true") {
    sessionStorage.removeItem("force_reload");
    localStorage.removeItem(CACHE_KEY);
    window.history.replaceState({}, document.title, window.location.pathname);
}

if (localStorage.getItem("app_version") !== CURRENT_APP_VERSION) {
    localStorage.removeItem(CACHE_KEY);
    localStorage.setItem("app_version", CURRENT_APP_VERSION);
}

let productos = [];
let categoriaActual = "";

// Se muestra al instante la última lista guardada y siempre se pide la nueva:
// así un cambio de precio o de disponibilidad se ve apenas se abre el catálogo.
async function cargarProductos() {
  let guardados = null;
  try {
    const cacheData = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cacheData && Array.isArray(cacheData.data) && cacheData.data.length) guardados = cacheData.data;
  } catch (e) { guardados = null; }

  const textoGuardado = guardados ? JSON.stringify(guardados) : null;
  if (guardados) {
    productos = guardados;
    ordenarProductosPredeterminado();
    iniciarSistema();
  }

  try {
    const frescos = await Datos.catalogoPublico();
    const textoFresco = JSON.stringify(frescos);
    localStorage.setItem(CACHE_KEY, JSON.stringify({ timestamp: Date.now(), data: frescos }));

    if (textoFresco !== textoGuardado) {
      // Sin mover al cliente de donde estaba mirando
      const scroll = document.querySelector(".productos-scroll");
      const posicion = scroll ? scroll.scrollTop : 0;
      productos = frescos;
      ordenarProductosPredeterminado();
      iniciarSistema();
      if (guardados && scroll) scroll.scrollTop = posicion;
    }
  } catch(error){
    console.error(error);
    if (!guardados) mostrarError();
  }
}

function ordenarProductosPredeterminado(){
  productos.sort((a, b) => {
    const categoriaA = (a["Categoria"] || "").toLowerCase();
    const categoriaB = (b["Categoria"] || "").toLowerCase();
    if(categoriaA < categoriaB) return -1;
    if(categoriaA > categoriaB) return 1;
    const nombreA = (a["Nombre"] || "").toLowerCase();
    const nombreB = (b["Nombre"] || "").toLowerCase();
    return nombreA.localeCompare(nombreB);
  });
}

function iniciarSistema(){
  cargarCategorias();
  filtrarYOrdenarProductos();
}

// Función para abrir el modal
function abrirModal(nombre, precioVenta, imagen, descuentoMax, nroUnidades) {
    const modal = new bootstrap.Modal(document.getElementById('productoModal'));
    
    document.getElementById('modalImagen').src = `./Imagenes productos/${imagen}.jpg`;
    document.getElementById('modalNombre').innerText = nombre;
    
    // Mostramos las unidades en el modal
    document.getElementById('modalUnidades').innerText = `Contiene: ${nroUnidades} unidades por paquete`;
    
    const cardDesc = document.getElementById('cardDescuento');
    const cardPrecio = cardDesc.previousElementSibling;

    // Convertimos ambos valores a números
    const precioNormal = parseFloat(precioVenta) || 0;
    const precioOferta = parseFloat(descuentoMax) || 0;

    document.getElementById('modalPrecioNormal').innerText = `Bs. ${precioNormal.toFixed(2)}`;

    if (precioOferta > 0 && precioOferta !== precioNormal) {
        // Mostrar oferta
        cardDesc.style.display = "";
        cardPrecio.classList.remove("col-12");
        cardPrecio.classList.add("col-6");

        document.getElementById('modalPrecioDescuento').innerText = `Bs. ${precioOferta.toFixed(2)}`;
    } else {
        // Ocultar oferta
        cardDesc.style.display = "none";

        // El precio regular ocupa todo el ancho
        cardPrecio.classList.remove("col-6");
        cardPrecio.classList.add("col-12");
    }
    
    // Mensaje para WhatsApp incluyendo el nombre y las unidades
    const mensaje = encodeURIComponent(`¡Hola! Quisiera pedir el producto: ${nombre} (${nroUnidades} unidades)`);
    document.getElementById('btnPedirWhatsapp').href = `https://wa.me/59168266950?text=${mensaje}`;
    
    modal.show();
}

function mostrarProductos(lista){
  const container = document.getElementById("productosContainer");
  const scrollElement = document.querySelector(".productos-scroll");
  if (scrollElement) scrollElement.scrollTop = 0; 

  if(lista.length === 0){
    container.innerHTML = `
      <div class="col-12 px-2 py-4">
        <div class="alert alert-light text-center border-0 shadow-sm rounded-4 text-muted">
          <i class="bi bi-box-seam d-block fs-2 mb-2 text-secondary"></i>
          No se encontraron productos que coincidan
        </div>
      </div>
    `;
    actualizarContador(0);
    return;
  }

  let html = "";
  lista.forEach(producto => {
    const imagen = producto["Nombre imagen"] || "default.png";
    const nombreProd = producto["Nombre"] || "";
    const precioVenta = producto["Precio venta"] || "0";
    const descMax = producto["Descuento maximo"] || "";
    const precioUnidad = producto["Precio Venta Unidad"] || "0";
    const descUnidad = producto["Descuento maximo unidad"] || "";
    const esDisponible = producto["Disponible"] !== 0 && producto["Disponible"] !== "0";  
    const nroUnidades = producto["Nro unidades"] || "0";  
    
    // Escapamos comillas para el onclick
    const nombreSeguro = nombreProd.replace(/'/g, "\\'");

    html += `
    <div class="col-6 col-md-4 col-lg-3 col-xl-2 p-1">
        <div class="card producto-card ${!esDisponible ? 'sin-stock' : ''}" 
            onclick="abrirModal('${nombreSeguro}', '${precioVenta}', '${imagen}', '${descMax}' , '${nroUnidades}')"
            style="cursor: pointer;">
        ${!esDisponible ? '<span class="badge badge-sin-stock">Sin Stock</span>' : ''}
        <img src="./Imagenes productos/${imagen}.jpg" alt="${nombreProd}" class="producto-imagen" loading="lazy" onerror="this.src='./Imagenes productos/default.png'">
        <div class="card-body p-2 d-flex flex-column justify-content-between gap-2">
            <div class="producto-nombre" title="${nombreProd}">${nombreProd}</div>
            <div class="precio-container d-flex flex-column gap-1">
            <div class="precio-fila">
                <span class="precio-tag">Paquete</span>
                <span class="precio-monto">Bs ${precioVenta}</span>
            </div>
            <div class="precio-fila">
                <span class="precio-tag">Unidad</span>
                <span class="precio-monto precio-color">Bs ${precioUnidad}</span>
            </div>
            </div>
        </div>
        </div>
    </div>
    `;
  });
  container.innerHTML = html;
  actualizarContador(lista.length);
}

function actualizarContador(total){
  document.getElementById("contadorProductos").innerText = `${total} productos`;
}

function cargarCategorias(){
  const container = document.getElementById("categoriasBotones");
  if (!container) return;
  container.innerHTML = "";
  const categorias = ["Todas", ...new Set(productos.map(p => p["Categoria"]).filter(Boolean))];
  if (categoriaActual && !categorias.includes(categoriaActual)) categoriaActual = "";

  categorias.forEach(cat => {
    const button = document.createElement("button");
    button.className = "btn-categoria";
    if ((cat === "Todas" && categoriaActual === "") || cat === categoriaActual) button.classList.add("activa");
    button.textContent = cat;
    button.onclick = () => {
      document.querySelectorAll(".btn-categoria").forEach(btn => btn.classList.remove("activa"));
      button.classList.add("activa");
      categoriaActual = cat === "Todas" ? "" : cat;
      filtrarYOrdenarProductos();
    };
    container.appendChild(button);
  });
}

function filtrarYOrdenarProductos(){
  const texto = document.getElementById("buscar").value.toLowerCase().trim();
  const criterioOrden = document.getElementById("ordenarPrecio").value;

  let resultado = productos.filter(producto => {
    const nombre = (producto["Nombre"] || "").toLowerCase();
    // Búsqueda inteligente por palabras clave (si agregas esa columna en tu Excel)
    const keywords = (producto["Palabras Clave"] || "").toLowerCase();
    const textoCompleto = `${nombre} ${keywords}`;

    const coincideTexto = textoCompleto.includes(texto);
    const coincideCategoria = (categoriaActual === "" || producto["Categoria"] === categoriaActual);

    return coincideTexto && coincideCategoria;
  });

  if (criterioOrden === "menorMayor") {
    resultado.sort((a, b) => parseFloat(a["Precio venta"] || 0) - parseFloat(b["Precio venta"] || 0));
  } else if (criterioOrden === "mayorMenor") {
    resultado.sort((a, b) => parseFloat(b["Precio venta"] || 0) - parseFloat(a["Precio venta"] || 0));
  } else {
    resultado.sort((a, b) => (a["Categoria"] || "").localeCompare(b["Categoria"] || "") || (a["Nombre "] || "").localeCompare(b["Nombre "] || ""));
  }

  resultado.sort((a, b) => (b["Disponible"] != 0 && b["Disponible"] != "0" ? 1 : 0) - (a["Disponible"] != 0 && a["Disponible"] != "0" ? 1 : 0));
  mostrarProductos(resultado);
}

function mostrarError(){
  document.getElementById("productosContainer").innerHTML = `<div class="col-12 text-center text-danger py-5 fw-semibold"><i class="bi bi-exclamation-triangle fs-3 d-block mb-2"></i>Error cargando el catálogo.</div>`;
}

function debounce(func, delay){
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), delay);
  };
}

// Event Listeners (Declarados una sola vez sin duplicados)
document.getElementById("buscar").addEventListener("input", debounce(filtrarYOrdenarProductos, 200));
document.getElementById("ordenarPrecio").addEventListener("change", filtrarYOrdenarProductos);

// Inicializar la aplicación
cargarProductos();

// Registro del Service Worker
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`./sw.js?v=${CURRENT_APP_VERSION}`).then(reg => {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            sessionStorage.setItem("force_reload", "true");
            window.location.reload(); 
        });

        reg.onupdatefound = () => {
            const installingWorker = reg.installing;
            if (installingWorker) {
                installingWorker.onstatechange = () => {
                    if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                        const banner = document.getElementById('update-banner');
                        if (banner) banner.style.display = 'block';
                    }
                };
            }
        };
    });
}