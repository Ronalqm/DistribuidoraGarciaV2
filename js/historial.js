Datos.requerirSesion();

document.addEventListener("DOMContentLoaded", () => {
    cargarTablaHistorial();

    const btnBuscar = document.getElementById("btnBuscar");
    const inputBuscarCodigo = document.getElementById("inputBuscarCodigo");

    btnBuscar.addEventListener("click", () => {
        const codigo = inputBuscarCodigo.value.trim();
        if (codigo) {
            reabrirFacturaPorCodigo(codigo);
        } else {
            alert("Por favor ingrese un código de venta.");
        }
    });

    inputBuscarCodigo.addEventListener("keypress", (e) => {
        if (e.key === "Enter") {
            btnBuscar.click();
        }
    });
});

/**
 * Consulta las ventas históricas directamente desde Google Sheets
 */
async function obtenerTodosLosRegistrosPlanos() {
    try {
        const datos = await Datos.historial();
        return Array.isArray(datos) ? datos : [];
    } catch (error) {
        console.error("Error al obtener el historial:", error);
        return [];
    }
}

// Filas de muestra mientras llega el historial
function filasEsqueleto() {
    const fila = `
        <tr class="venta-fila esqueleto" aria-hidden="true">
            <td><span class="esqueleto-linea" style="width: 9rem;"></span></td>
            <td><span class="esqueleto-linea" style="width: 8rem;"></span></td>
            <td><span class="esqueleto-linea" style="width: 5rem;"></span></td>
            <td><span class="esqueleto-linea ms-auto" style="width: 4rem;"></span></td>
            <td><span class="esqueleto-linea mx-auto" style="width: 7rem; height: 40px;"></span></td>
        </tr>`;
    return fila.repeat(5);
}

async function cargarTablaHistorial() {
    const tbody = document.getElementById("listaHistorial");
    tbody.innerHTML = filasEsqueleto();
    tbody.setAttribute("aria-busy", "true");

    const registros = await obtenerTodosLosRegistrosPlanos();
    tbody.removeAttribute("aria-busy");

    if (registros.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">No hay registros de ventas disponibles.</td></tr>`;
        return;
    }

    // Agrupar tomando en cuenta la combinación única de Código de Venta + Fecha
    let ventasAgrupadas = {};

    registros.forEach(reg => {
        let codigo = reg.codigoVenta;
        let fecha = reg.fecha || "N/D";
        if (!codigo) return;

        // Clave única combinada
        let claveUnica = `${codigo}_${fecha}`;

        if (!ventasAgrupadas[claveUnica]) {
            ventasAgrupadas[claveUnica] = {
                codigoVenta: codigo,
                fecha: fecha,
                cliente: reg.cliente || clienteGuardado(codigo) || "S/N",
                totalAcumulado: 0,
                cantidadProductos: 0
            };
        }

        ventasAgrupadas[claveUnica].totalAcumulado += Number(reg.total) || 0;
        ventasAgrupadas[claveUnica].cantidadProductos += Number(reg.cantidad) || 0;
    });

    tbody.innerHTML = "";
    
    // Mostramos primero las ventas registradas más recientemente
    Object.values(ventasAgrupadas).reverse().forEach(venta => {
        const fila = document.createElement("tr");
        fila.className = "venta-fila";
        fila.innerHTML = `
            <td><span class="codigo-venta">${venta.codigoVenta}</span></td>
            <td>${venta.fecha}</td>
            <td>${escaparTexto(venta.cliente)}</td>
            <td class="text-end venta-total">Bs ${venta.totalAcumulado.toFixed(2)}</td>
            <td class="text-center">
                <button type="button" class="boton boton-chico boton-info btn-ver-nota" onclick="reabrirFacturaPorCodigoYFecha('${venta.codigoVenta}', '${venta.fecha}')">
                    ${icono('nota')} Ver nota
                </button>
            </td>
        `;
        tbody.appendChild(fila);
    });
}

/**
 * Regenera la Nota de Venta combinando Código de Venta y Fecha
 */
async function reabrirFacturaPorCodigoYFecha(codigoBuscado, fechaBuscada) {
    const registros = await obtenerTodosLosRegistrosPlanos();
    
    // Filtrar todos los items que coincidan en Código de Venta y Fecha
    const itemsDeLaVenta = registros.filter(r => 
        r.codigoVenta && 
        r.codigoVenta.toLowerCase() === codigoBuscado.toLowerCase() &&
        (fechaBuscada ? r.fecha === fechaBuscada : true)
    );

    if (itemsDeLaVenta.length === 0) {
        alert("No se encontraron productos para la nota de venta solicitada.");
        return;
    }

    // Separar "Nombre - Tipo" desde el campo Detalle (ejemplo: "Coca Cola 2 L - Paquete")
    const detalleProcesado = itemsDeLaVenta.map(item => {
        let textoDetalle = item.detalleTexto || "Producto sin nombre - Unidad";
        let partes = textoDetalle.split(" - ");
        let nombreProd = partes[0] ? partes[0].trim() : "Producto sin nombre";
        let tipoProd = partes[1] ? partes[1].trim() : "Unidad";

        return {
            nombre: nombreProd,
            tipo: tipoProd,
            cantidad: Number(item.cantidad) || 1,
            precio: Number(item.precioUnitario) || 0
        };
    });

    // Crear la estructura exacta que consume tu archivo nota.html
    const ventaConstruida = {
        codigoVenta: codigoBuscado,
        fecha: itemsDeLaVenta[0].fecha || "N/D",
        // Nombre guardado con la venta; las ventas antiguas pueden tenerlo solo en este dispositivo
        cliente: itemsDeLaVenta[0].cliente || clienteGuardado(codigoBuscado) || "S/N",
        detalle: detalleProcesado
    };

    // Guardar temporalmente en sessionStorage y redirigir
    sessionStorage.setItem("notaVenta", JSON.stringify(ventaConstruida));
    window.location.href = "nota.html";
}

function escaparTexto(texto) {
    const div = document.createElement("div");
    div.textContent = texto ?? "";
    return div.innerHTML;
}

function clienteGuardado(codigo) {
    try {
        const notas = JSON.parse(localStorage.getItem("historialVentas") || "[]");
        const nota = notas.find(v => v.codigoVenta === codigo);
        return nota && nota.cliente && nota.cliente !== "Cliente General" ? nota.cliente : "";
    } catch (error) {
        return "";
    }
}

// Muestra la factura cuando se busca manualmente desde el cuadro de texto
async function reabrirFacturaPorCodigo(codigoBuscado) {
    const registros = await obtenerTodosLosRegistrosPlanos();
    const coincide = registros.find(r => r.codigoVenta && r.codigoVenta.toLowerCase() === codigoBuscado.toLowerCase());
    
    if (coincide) {
        reabrirFacturaPorCodigoYFecha(coincide.codigoVenta, coincide.fecha);
    } else {
        alert("No se encontró ningún registro con el código: " + codigoBuscado);
    }
}