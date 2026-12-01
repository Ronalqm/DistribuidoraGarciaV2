// Cabecera común: se dibuja en el elemento [data-cabecera] de cada vista.
//   data-titulo     título de la vista
//   data-activa     pos | reportes | historial | garantias | prestamos | compras | nota
//   data-sin-sesion la vista no carga Datos: sin Bloquear ni Cerrar sesión
(function () {
    'use strict';

    const destino = document.querySelector('[data-cabecera]');
    if (!destino) return;

    const activa = destino.dataset.activa;

    const ENLACES = [
        { id: 'pos', href: './pos.html', icono: 'bi-cart3', texto: 'Punto de venta' },
        { id: 'reportes', href: './reportes.html', icono: 'bi-bar-chart-line', texto: 'Reporte del Dia' },
        { id: 'garantias', href: './garantias.html', icono: 'bi-shield-check', texto: 'Garantías' },
        { id: 'prestamos', href: './prestamos.html', icono: 'bi-box-arrow-up-right', texto: 'Préstamos' },
        { id: 'productos', href: './productos.html', icono: 'bi-box-seam', texto: 'Productos' },
        { id: 'compras', href: './compras.html', icono: 'bi-bag-check', texto: 'Compras' },
        { id: 'dashboard', href: './dashboard.html', icono: 'bi-speedometer2', texto: 'Reporte mensual' },
        { id: 'historial', href: './historial.html', icono: 'bi-clock-history', texto: 'Historial y notas' }
    ];

    const enlaces = ENLACES.map(e => `
        <a class="app-menu-item" role="menuitem" href="${e.href}"${e.id === activa ? ' aria-current="page"' : ''}>
            <i class="bi ${e.icono}"></i> ${e.texto}
        </a>`).join('');

    // Perfil al final del menú: al tocarlo se despliegan Bloquear y Cerrar sesión
    const sesion = 'sinSesion' in destino.dataset ? '' : `
        <div class="app-menu-separador"></div>
        <button type="button" class="app-menu-perfil" data-accion="perfil"
                aria-expanded="false" aria-controls="appSubmenuSesion">
            <span class="app-perfil-avatar" aria-hidden="true"><i class="bi bi-person-fill"></i></span>
            <span class="app-perfil-datos">
                <span class="app-perfil-nombre">Cargando…</span>
                <span class="app-perfil-correo"></span>
                <span class="app-perfil-rol" hidden></span>
            </span>
            <i class="bi bi-chevron-down app-perfil-flecha" aria-hidden="true"></i>
        </button>
        <div class="app-submenu" id="appSubmenuSesion" role="group" aria-label="Sesión" hidden>
            <button type="button" class="app-menu-item" role="menuitem" data-accion="bloquear">
                <i class="bi bi-lock"></i> Bloquear
            </button>
            <button type="button" class="app-menu-item" role="menuitem" data-accion="cerrar-sesion">
                <i class="bi bi-box-arrow-right"></i> Cerrar sesión
            </button>
        </div>`;

    destino.classList.add('app-cabecera');
    destino.innerHTML = `
        <div class="app-marca">
            <img src="./image/logo-256.png" alt="Logo" class="app-logo">
            <div class="app-marca-texto">
                <h1 class="app-titulo"></h1>
                <div class="app-subtitulo">Distribuidora Garcia</div>
            </div>
        </div>
        <div class="app-acciones">
            ${activa === 'pos' ? '' : `
            <a href="./pos.html" class="app-icono-btn" aria-label="Volver al POS" title="Volver al POS">
                <i class="bi bi-arrow-left"></i>
            </a>`}
            <button type="button" class="app-icono-btn" data-accion="tema" aria-label="Cambiar tema" title="Cambiar tema">
                <i class="bi bi-moon-fill app-icono-luna"></i>
                <i class="bi bi-sun-fill app-icono-sol"></i>
            </button>
            <button type="button" class="app-icono-btn" data-accion="menu" aria-label="Abrir menú" aria-haspopup="menu" aria-expanded="false">
                <i class="bi bi-three-dots-vertical"></i>
            </button>
            <div class="app-menu" role="menu" hidden>${enlaces}${sesion}</div>
        </div>`;

    destino.querySelector('.app-titulo').textContent = destino.dataset.titulo || '';

    const ROLES = { administrador: 'Admin', encargado: 'Encargado', supervisor: 'Supervisor', vendedor: 'Vendedor' };
    const iniciales = texto => texto.trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();

    // Se pide la primera vez que se abre el menú (luego sale de la pestaña)
    let perfilPedido = false;
    async function pintarPerfil() {
        const caja = destino.querySelector('.app-menu-perfil');
        if (!caja || perfilPedido || !window.Datos || !window.Datos.miPerfil) return;
        perfilPedido = true;
        const nombre = caja.querySelector('.app-perfil-nombre');
        try {
            const perfil = await window.Datos.miPerfil();
            if (!perfil) { nombre.textContent = 'Sin sesión'; return; }
            const visible = perfil.nombre || perfil.correo.split('@')[0] || 'Usuario';
            nombre.textContent = visible;
            caja.querySelector('.app-perfil-correo').textContent = perfil.correo;
            const ini = iniciales(visible);
            if (ini) caja.querySelector('.app-perfil-avatar').textContent = ini;
            const rol = caja.querySelector('.app-perfil-rol');
            rol.textContent = ROLES[perfil.rol] || perfil.rol;
            rol.dataset.rol = perfil.rol;
            rol.hidden = !perfil.rol;
        } catch (e) {
            perfilPedido = false;      // sin conexión: se reintenta al abrir otra vez
            nombre.textContent = 'Sin conexión';
        }
    }

    const botonMenu = destino.querySelector('[data-accion="menu"]');
    const menu = destino.querySelector('.app-menu');

    function mostrarSubmenu(abrir) {
        const perfil = destino.querySelector('.app-menu-perfil');
        const submenu = destino.querySelector('.app-submenu');
        if (!perfil || !submenu) return;
        submenu.hidden = !abrir;
        perfil.setAttribute('aria-expanded', String(abrir));
        if (abrir) submenu.scrollIntoView({ block: 'nearest' });
    }

    function cerrarMenu() {
        menu.hidden = true;
        botonMenu.setAttribute('aria-expanded', 'false');
        mostrarSubmenu(false);
    }

    destino.addEventListener('click', async evento => {
        const control = evento.target.closest('[data-accion]');
        if (!control) return;

        const accion = control.dataset.accion;
        if (accion === 'menu') {
            if (!menu.hidden) { cerrarMenu(); return; }
            menu.hidden = false;
            botonMenu.setAttribute('aria-expanded', 'true');
            pintarPerfil();
        } else if (accion === 'perfil') {
            mostrarSubmenu(control.getAttribute('aria-expanded') !== 'true');
            pintarPerfil();
        } else if (accion === 'tema') {
            window.Tema.alternar();
        } else if (accion === 'bloquear') {
            window.Datos.bloquear();
            window.location.href = './index.html';
        } else if (accion === 'cerrar-sesion') {
            await window.Datos.cerrarSesion();
            window.location.href = './index.html';
        }
    });

    document.addEventListener('click', evento => {
        if (!menu.hidden && !evento.target.closest('.app-acciones')) cerrarMenu();
    });

    document.addEventListener('keydown', evento => {
        if (evento.key === 'Escape' && !menu.hidden) {
            cerrarMenu();
            botonMenu.focus();
        }
    });
})();
