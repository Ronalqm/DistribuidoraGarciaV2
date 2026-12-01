// Modo claro / oscuro. Se carga en el <head> para evitar un destello al abrir.
// Usa la misma clave 'theme' que index.html, así la elección vale en toda la app.
(function () {
    'use strict';

    const CLAVE = 'theme';

    function leer() {
        try { return localStorage.getItem(CLAVE); } catch (e) { return null; }
    }

    function aplicar(tema) {
        document.documentElement.setAttribute('data-bs-theme', tema === 'dark' ? 'dark' : 'light');
    }

    aplicar(leer());

    // Otra pestaña cambió el tema, o se volvió a esta página con el botón atrás
    window.addEventListener('storage', e => { if (e.key === CLAVE) aplicar(e.newValue); });
    window.addEventListener('pageshow', () => aplicar(leer()));

    // Íconos de Bootstrap Icons (ya cargado en todas las vistas): un ícono por acción.
    // Uso: icono('cobrar') -> <i class="bi bi-cash-coin" aria-hidden="true"></i>
    const ICONOS = {
        vender: 'cart-check-fill',
        carrito: 'cart3',
        prestar: 'box-arrow-up-right',
        cobrar: 'cash-coin',
        devolver: 'arrow-return-left',
        partes: 'pie-chart-fill',
        anular: 'slash-circle',
        eliminar: 'trash3',
        limpiar: 'eraser',
        editar: 'pencil-square',
        nota: 'receipt',
        pdf: 'file-earmark-arrow-down',
        imprimir: 'printer',
        volver: 'arrow-left',
        cerrar: 'x-lg',
        confirmar: 'check-lg',
        guardar: 'floppy',
        agregar: 'plus-lg',
        ingresar: 'box-arrow-in-down',
        fecha: 'calendar-event',
        garantia: 'shield-check',
        paquete: 'boxes',
        unidad: 'box',
        reintentar: 'arrow-clockwise',
        entrar: 'box-arrow-in-right',
        desactivar: 'power',
        lista: 'list-ul',
        ultimo: 'skip-start',
        huella: 'fingerprint'
    };

    window.icono = function (nombre) {
        return '<i class="bi bi-' + (ICONOS[nombre] || nombre) + '" aria-hidden="true"></i>';
    };

    // -------------------------------------------------------------------------
    // Vibración y sonido al confirmar acciones. Se eligen en el menú (⋮) y se
    // recuerdan en este dispositivo. Vibración: activada por defecto (solo en
    // teléfonos que la permiten; iPhone no). Sonido: desactivado por defecto.
    // -------------------------------------------------------------------------
    const PREFERENCIAS = { vibracion: ['pref_vibracion', true], sonido: ['pref_sonido', false] };
    let contextoAudio = null;

    function preferencia(tipo) {
        const [clave, defecto] = PREFERENCIAS[tipo];
        try {
            const valor = localStorage.getItem(clave);
            return valor === null ? defecto : valor === '1';
        } catch (e) {
            return defecto;
        }
    }

    function vibrar(patron) {
        if (!preferencia('vibracion')) return;
        try { if (navigator.vibrate) navigator.vibrate(patron); } catch (e) { /* sin vibración */ }
    }

    // Tonos cortos y suaves generados en el momento (sin archivos de audio)
    function sonar(frecuencias, duracion) {
        if (!preferencia('sonido')) return;
        try {
            const Contexto = window.AudioContext || window.webkitAudioContext;
            if (!Contexto) return;
            contextoAudio = contextoAudio || new Contexto();
            if (contextoAudio.state === 'suspended') contextoAudio.resume();
            const t0 = contextoAudio.currentTime;
            frecuencias.forEach((frecuencia, i) => {
                const oscilador = contextoAudio.createOscillator();
                const volumen = contextoAudio.createGain();
                const inicio = t0 + i * duracion * 0.85;
                oscilador.type = 'sine';
                oscilador.frequency.value = frecuencia;
                volumen.gain.setValueAtTime(0.0001, inicio);
                volumen.gain.exponentialRampToValueAtTime(0.16, inicio + 0.015);
                volumen.gain.exponentialRampToValueAtTime(0.0001, inicio + duracion);
                oscilador.connect(volumen).connect(contextoAudio.destination);
                oscilador.start(inicio);
                oscilador.stop(inicio + duracion + 0.03);
            });
        } catch (e) { /* sin sonido */ }
    }

    window.Sensacion = {
        tocar() { vibrar(12); },                                   // agregar un producto
        exito() { vibrar([30, 50, 30]); sonar([880, 1318.5], 0.13); }, // venta, cobro, devolución...
        error() { vibrar([70, 60, 70]); sonar([330, 247], 0.16); },
        activa: preferencia,
        cambiar(tipo, valor) {
            try { localStorage.setItem(PREFERENCIAS[tipo][0], valor ? '1' : '0'); } catch (e) { /* no se recuerda */ }
        }
    };

    // Carga un script externo una sola vez y solo cuando se necesita
    // (por ejemplo, las librerías de PDF al tocar "PDF"). Devuelve una promesa.
    const scriptsCargando = new Map();
    window.cargarScript = function (url) {
        if (!scriptsCargando.has(url)) {
            scriptsCargando.set(url, new Promise((resolver, fallar) => {
                const script = document.createElement('script');
                script.src = url;
                script.async = true;
                script.onload = () => resolver();
                script.onerror = () => {
                    scriptsCargando.delete(url);
                    fallar(new Error('No se pudo cargar ' + url));
                };
                document.head.appendChild(script);
            }));
        }
        return scriptsCargando.get(url);
    };

    window.Tema = {
        alternar() {
            const nuevo = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
            aplicar(nuevo);
            try { localStorage.setItem(CLAVE, nuevo); } catch (e) { /* solo se pierde el recuerdo */ }
        }
    };
})();
