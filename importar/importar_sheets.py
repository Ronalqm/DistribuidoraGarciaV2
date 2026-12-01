# -*- coding: utf-8 -*-
"""
Convierte las hojas "productos" y "ventas" de Google Sheets en SQL para
pegar en Supabase > SQL Editor.

Uso:
  1. En Google Sheets, en cada hoja: Archivo > Descargar > Valores separados
     por comas (.csv). Guardarlas en esta carpeta como:
         importar/productos.csv
         importar/ventas.csv
  2. Ejecutar:   python importar/importar_sheets.py
  3. Pegar en el SQL Editor, EN ORDEN, los archivos de importar/sql/:
         01_productos.sql   y luego   02_ventas_1.sql, 02_ventas_2.sql, ...
     Cada uno termina con una tabla de resultado (cuántos se importaron y
     qué filas fallaron). Se pueden volver a ejecutar sin duplicar nada:
     los productos se actualizan y las ventas ya importadas se saltan.

No usa llaves ni contraseñas: el SQL corre en el SQL Editor como dueño del
proyecto. Los productos pasan por guardar_producto (las mismas reglas que
la vista Productos), actuando como el administrador activo.
"""
import csv
import io
import json
import os
import re
import sys
import unicodedata
from collections import OrderedDict
from datetime import datetime

# Carpeta con los CSV: por defecto la de este script (o la que se pase como argumento)
CARPETA = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
SALIDA = os.path.join(CARPETA, 'sql')
LINEAS_POR_ARCHIVO = 3000   # el SQL Editor se pone lento con archivos muy grandes

avisos = []


def aviso(texto):
    avisos.append(texto)


# ---------------------------------------------------------------- lectura

def clave(texto):
    """'Descuento máximo ' -> 'descuento maximo'"""
    t = unicodedata.normalize('NFKD', str(texto or '')).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', t).strip().lower()


def espacios(texto):
    return re.sub(r'\s+', ' ', str(texto or '')).strip()


def leer_hoja(nombre):
    ruta = None
    for ext in ('.csv', '.tsv', '.txt'):
        r = os.path.join(CARPETA, nombre + ext)
        if os.path.exists(r):
            ruta = r
            break
    if not ruta:
        return None
    texto = open(ruta, 'rb').read().decode('utf-8-sig')
    primera = texto.split('\n', 1)[0]
    sep = '\t' if '\t' in primera else (';' if primera.count(';') > primera.count(',') else ',')
    filas = list(csv.reader(io.StringIO(texto), delimiter=sep))
    if not filas:
        return []
    cab = [clave(c) for c in filas[0]]
    salida = []
    for n, f in enumerate(filas[1:], start=2):   # n = número de fila en la hoja
        if not any(c.strip() for c in f):
            continue
        salida.append((n, {cab[i]: (f[i] if i < len(f) else '') for i in range(len(cab))}))
    print(f'Leída {os.path.basename(ruta)}: {len(salida)} filas')
    return salida


def campo(fila, *nombres):
    for n in nombres:
        if n in fila:
            return fila[n].strip()
    return ''


def monto(texto, hoja, n, col):
    """'Bs 1.234,50' / 'Bs 4,00' / '32' -> 1234.5 / 4.0 / 32.0 ; vacío -> None"""
    t = re.sub(r'(?i)bs\.?|\s| ', '', texto or '')
    if t in ('', '-'):
        return None
    if ',' in t:
        t = t.replace('.', '').replace(',', '.')
    elif re.fullmatch(r'\d{1,3}(\.\d{3})+', t):
        t = t.replace('.', '')
    try:
        return round(float(t), 2)
    except ValueError:
        aviso(f'{hoja} fila {n}: "{col}" no es un monto válido ("{texto}"); se deja vacío')
        return None


def booleano(texto, defecto):
    t = clave(texto)
    if t == '':
        return defecto
    if t in ('1', 'si', 'true', 'verdadero', 'x', 'yes', 's'):
        return True
    if t in ('0', 'no', 'false', 'falso', 'n'):
        return False
    return defecto


def fecha(texto, n):
    t = espacios(texto)
    for f in ('%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M', '%d/%m/%Y', '%Y-%m-%d %H:%M:%S', '%Y-%m-%d'):
        try:
            return datetime.strptime(t, f).strftime('%Y-%m-%d %H:%M:%S')
        except ValueError:
            pass
    aviso(f'ventas fila {n}: fecha no reconocida ("{texto}")')
    return None


# ---------------------------------------------------------------- productos

def preparar_productos(filas):
    lista = []
    vistos = {}
    for n, f in filas:
        nombre = espacios(campo(f, 'nombre'))
        if not nombre:
            aviso(f'productos fila {n}: sin nombre, se salta')
            continue
        prop = espacios(campo(f, 'propiedad'))
        k = (nombre.lower(), prop.lower())
        if k in vistos:
            aviso(f'productos fila {n}: "{nombre}" ({prop or "sin propiedad"}) repetido (ya está en la fila {vistos[k]}); se usa el último')
        vistos[k] = n

        nro_txt = campo(f, 'nro unidades')
        try:
            nro = int(float(nro_txt.replace(',', '.'))) if nro_txt else 1
        except ValueError:
            aviso(f'productos fila {n}: "Nro unidades" no es un número ("{nro_txt}"); se usa 1')
            nro = 1

        pk = monto(campo(f, 'precio venta'), 'productos', n, 'Precio venta')
        pk_min = monto(campo(f, 'descuento maximo'), 'productos', n, 'Descuento maximo')
        un = monto(campo(f, 'precio venta unidad'), 'productos', n, 'Precio Venta Unidad')
        un_min = monto(campo(f, 'descuento maximo unidad'), 'productos', n, 'Descuento maximo unidad')
        agarre = monto(campo(f, 'precio agarre'), 'productos', n, 'Precio Agarre')
        retornable = booleano(campo(f, 'retornable'), False)

        # "Descuento maximo" es el precio mínimo; vacío = sin rebaja
        if pk is not None and pk_min is None:
            pk_min = pk
        if un is not None and un_min is None:
            un_min = un
        if pk is not None and pk_min is not None and pk_min > pk:
            aviso(f'productos fila {n}: "{nombre}" tiene precio mínimo de paquete ({pk_min}) mayor al precio ({pk}); fallará')
        if un is not None and un_min is not None and un_min > un:
            aviso(f'productos fila {n}: "{nombre}" tiene precio mínimo por unidad ({un_min}) mayor al precio ({un}); fallará')
        if pk is None and not retornable:
            aviso(f'productos fila {n}: "{nombre}" no tiene "Precio venta"; fallará')

        datos = OrderedDict(
            nombre=nombre,
            propietario=prop or None,
            categoria=espacios(campo(f, 'categoria')) or None,
            nombre_imagen=espacios(campo(f, 'nombre imagen')) or None,
            palabras_clave=campo(f, 'palabras clave'),
            disponible=booleano(campo(f, 'disponible'), True),
            retornable=retornable,
            nro_unidades=nro,
            precio_paquete=pk,
            minimo_paquete=pk_min,
            precio_unidad=un if nro > 1 else None,
            minimo_unidad=un_min if nro > 1 else None,
            costo_paquete=agarre,
        )
        lista.append({'fila': n, 'datos': {k2: v for k2, v in datos.items() if v is not None}})
    return lista


SQL_PRODUCTOS = r"""-- =====================================================================
-- IMPORTAR PRODUCTOS desde Google Sheets (generado por importar_sheets.py)
-- Pegar completo en Supabase > SQL Editor y ejecutar. Se puede repetir:
-- si el producto ya existe (mismo nombre y propiedad) se actualiza.
-- =====================================================================
drop table if exists _resultado;
create temp table _resultado (estado text, fila int, producto text, detalle text);

do $imp$
declare
  v_admin uuid;
  r       record;
  v_id    uuid;
begin
  -- Se actúa como el administrador activo (guardar_producto lo exige)
  select p.id into v_admin
    from public.perfiles p join public.roles ro on ro.id = p.rol_id
   where ro.nombre = 'administrador' and p.activo
   order by p.created_at limit 1;
  if v_admin is null then
    raise exception 'No hay un administrador activo: ejecuta antes el paso del administrador';
  end if;
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  if not public.es_admin() then
    raise exception 'No se pudo actuar como administrador';
  end if;

  for r in
    select (e->>'fila')::int as fila, e->'datos' as datos
      from jsonb_array_elements($datos$__DATOS__$datos$::jsonb) e
  loop
    begin
      select pr.id into v_id
        from public.productos pr
        left join public.propietarios o on o.id = pr.propietario_id
       where lower(regexp_replace(trim(pr.nombre), '\s+', ' ', 'g')) = lower(r.datos->>'nombre')
         and lower(coalesce(o.nombre, '')) = lower(coalesce(r.datos->>'propietario', ''))
       limit 1;

      perform public.guardar_producto(
        case when v_id is null then r.datos else r.datos || jsonb_build_object('id', v_id) end);

      insert into _resultado values
        (case when v_id is null then 'nuevo' else 'actualizado' end, r.fila, r.datos->>'nombre', null);
    exception when others then
      insert into _resultado values ('ERROR', r.fila, r.datos->>'nombre', sqlerrm);
    end;
  end loop;
end $imp$;

-- Resultado: primero el resumen, después las filas con error (fila = número en la hoja)
select resultado, fila, producto, detalle from (
  select 0 as orden, estado || ': ' || count(*) as resultado, null::int as fila, null as producto, null as detalle
    from _resultado group by estado
  union all
  select 1, 'ERROR', fila, producto, detalle from _resultado where estado = 'ERROR'
) x order by orden, fila, resultado;
"""


# ---------------------------------------------------------------- ventas

def preparar_ventas(filas):
    ventas = OrderedDict()
    for n, f in filas:
        codigo = espacios(campo(f, 'codigo venta', 'codigo'))
        if not codigo:
            aviso(f'ventas fila {n}: sin código de venta, se salta')
            continue
        if not re.fullmatch(r'[A-Za-z0-9-]{3,60}', codigo):
            aviso(f'ventas fila {n}: código "{codigo}" con caracteres no válidos, se salta')
            continue
        detalle = espacios(campo(f, 'detalle'))
        if ' - ' in detalle:
            producto, presentacion = detalle.rsplit(' - ', 1)
        else:
            producto, presentacion = detalle, 'Paquete'
            aviso(f'ventas fila {n}: "{detalle}" no dice " - Paquete" ni " - Unidad"; se toma como Paquete')
        producto, presentacion = espacios(producto), espacios(presentacion)

        cantidad_txt = campo(f, 'cantidad').replace(',', '.')
        try:
            cantidad = float(cantidad_txt)
        except ValueError:
            aviso(f'ventas fila {n}: cantidad no válida ("{cantidad_txt}"), se salta la venta {codigo}')
            cantidad = None
        precio = monto(campo(f, 'precio unitario'), 'ventas', n, 'Precio unitario')
        total = monto(campo(f, 'total'), 'ventas', n, 'Total')
        if cantidad is not None and precio is not None and total is not None and abs(cantidad * precio - total) > 0.01:
            aviso(f'ventas fila {n}: {cantidad} x {precio} = {round(cantidad * precio, 2)} pero el Total dice {total}; se guarda {round(cantidad * precio, 2)}')

        f_venta = fecha(campo(f, 'fecha'), n)
        v = ventas.setdefault(codigo, {'codigo': codigo, 'fecha': f_venta, 'lineas': [], 'invalida': False})
        if f_venta is None or cantidad is None or precio is None:
            v['invalida'] = True
        v['lineas'].append({'fila': n, 'producto': producto, 'presentacion': presentacion,
                            'propiedad': espacios(campo(f, 'propiedad')),
                            'cantidad': cantidad, 'precio': precio})
    buenas = []
    for v in ventas.values():
        if v.pop('invalida'):
            aviso(f'ventas: la venta {v["codigo"]} tiene datos inválidos y no se importa')
            continue
        buenas.append(v)
    return buenas


SQL_VENTAS = r"""-- =====================================================================
-- IMPORTAR VENTAS desde Google Sheets (generado por importar_sheets.py)
-- Parte __PARTE__. Ejecutar DESPUÉS de 01_productos.sql.
-- Se puede repetir: las ventas cuyo código ya existe se saltan.
-- Se guardan como ventas en efectivo, cliente S/N, con la fecha de la hoja.
-- El costo (agarre) es el actual del producto: la hoja no trae el de esa fecha.
-- =====================================================================
drop table if exists _resultado;
create temp table _resultado (estado text, codigo text, fila int, detalle text);

do $imp$
declare
  v_admin   uuid;
  v_almacen uuid;
  v         jsonb;
  l         jsonb;
  pr        record;
  v_id      uuid;
  v_fecha   timestamptz;
  v_total   numeric(12,2);
  v_linea   numeric(12,2);
begin
  if public.control_stock_activo() then
    raise exception 'El control de stock está encendido: las ventas viejas descontarían inventario. Apágalo (select public.activar_control_stock(false);) antes de importar';
  end if;
  select p.id into v_admin
    from public.perfiles p join public.roles ro on ro.id = p.rol_id
   where ro.nombre = 'administrador' and p.activo
   order by p.created_at limit 1;
  v_almacen := public.almacen_principal();
  if v_almacen is null then
    raise exception 'No hay almacén principal';
  end if;

  for v in select * from jsonb_array_elements($datos$__DATOS__$datos$::jsonb) loop
    if exists (select 1 from public.ventas where codigo = v->>'codigo') then
      insert into _resultado values ('ya existía', v->>'codigo', null, null);
      continue;
    end if;

    begin
      v_id    := gen_random_uuid();
      v_fecha := (v->>'fecha')::timestamp at time zone 'America/La_Paz';
      v_total := 0;

      insert into public.ventas
        (id, codigo, fecha, usuario_id, almacen_id, subtotal, descuento, total, estado,
         observaciones, nombre_cliente, created_at)
      values
        (v_id, v->>'codigo', v_fecha, v_admin, v_almacen, 0, 0, 0, 'completada',
         'Importada de Google Sheets', 'S/N', v_fecha);

      for l in select * from jsonb_array_elements(v->'lineas') loop
        -- Producto por nombre (+ propiedad si coincide) y presentación por nombre;
        -- "Unidad" también encuentra la presentación de 1 unidad.
        select pe.id, pe.producto_id, pe.nombre as presentacion, pe.unidades_base,
               p.nombre as producto, p.costo_referencia_unidad, o.nombre as propietario
          into pr
          from public.presentaciones pe
          join public.productos p on p.id = pe.producto_id
          left join public.propietarios o on o.id = p.propietario_id
         where lower(regexp_replace(trim(p.nombre), '\s+', ' ', 'g')) = lower(l->>'producto')
           and (lower(pe.nombre) = lower(l->>'presentacion')
                or (lower(l->>'presentacion') = 'unidad' and pe.unidades_base = 1)
                or (lower(l->>'presentacion') = 'paquete'))
         order by (lower(coalesce(o.nombre, '')) = lower(l->>'propiedad')) desc,
                  (lower(pe.nombre) = lower(l->>'presentacion')) desc,
                  pe.activo desc,
                  pe.unidades_base desc
         limit 1;
        if not found then
          raise exception 'fila %: no existe el producto "%" (%) en la base',
            l->>'fila', l->>'producto', l->>'presentacion';
        end if;

        v_linea := round((l->>'cantidad')::numeric * (l->>'precio')::numeric, 2);
        insert into public.detalle_ventas
          (venta_id, producto_id, presentacion_id, nombre_producto, nombre_presentacion, nombre_propietario,
           cantidad, unidades_base, precio_unitario, descuento_unitario, costo_unitario, total, created_at)
        values
          (v_id, pr.producto_id, pr.id, pr.producto, pr.presentacion, pr.propietario,
           (l->>'cantidad')::numeric, pr.unidades_base, (l->>'precio')::numeric, 0,
           round(coalesce(pr.costo_referencia_unidad, 0) * pr.unidades_base, 4), v_linea, v_fecha);
        v_total := v_total + v_linea;
      end loop;

      update public.ventas set subtotal = v_total, total = v_total where id = v_id;
      if v_total > 0 then
        insert into public.pagos (venta_id, metodo, monto, fecha) values (v_id, 'efectivo', v_total, v_fecha);
      end if;
      insert into _resultado values ('importada', v->>'codigo', null, null);
    exception when others then
      insert into _resultado values ('ERROR', v->>'codigo', null, sqlerrm);
    end;
  end loop;
end $imp$;

-- Resultado: primero el resumen, después las ventas con error
select resultado, codigo, detalle from (
  select 0 as orden, estado || ': ' || count(*) as resultado, null as codigo, null as detalle
    from _resultado group by estado
  union all
  select 1, 'ERROR', codigo, detalle from _resultado where estado = 'ERROR'
) x order by orden, codigo, resultado;
"""


def literal_json(obj):
    texto = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    if '$datos$' in texto:
        sys.exit('Los datos contienen el texto "$datos$"; no se puede generar el SQL')
    return texto


def escribir(nombre, contenido):
    os.makedirs(SALIDA, exist_ok=True)
    ruta = os.path.join(SALIDA, nombre)
    with open(ruta, 'w', encoding='utf-8', newline='\n') as f:
        f.write(contenido)
    print(f'  -> {os.path.relpath(ruta, os.path.dirname(CARPETA))} ({os.path.getsize(ruta) // 1024 + 1} KB)')


def main():
    hp = leer_hoja('productos')
    hv = leer_hoja('ventas')
    if hp is None and hv is None:
        sys.exit('No encontré importar/productos.csv ni importar/ventas.csv')

    if os.path.isdir(SALIDA):
        for f in os.listdir(SALIDA):
            if f.endswith('.sql'):
                os.remove(os.path.join(SALIDA, f))

    nombres_productos = set()
    if hp is not None:
        productos = preparar_productos(hp)
        nombres_productos = {p['datos']['nombre'].lower() for p in productos}
        escribir('01_productos.sql', SQL_PRODUCTOS.replace('__DATOS__', literal_json(productos)))
        print(f'Productos a importar: {len(productos)}')

    if hv is not None:
        ventas = preparar_ventas(hv)
        if nombres_productos:
            faltan = OrderedDict()
            for v in ventas:
                for l in v['lineas']:
                    if l['producto'].lower() not in nombres_productos:
                        faltan.setdefault(l['producto'], []).append(l['fila'])
            for nombre, filas_v in faltan.items():
                ej = ', '.join(map(str, filas_v[:5])) + (' …' if len(filas_v) > 5 else '')
                aviso(f'ventas: "{nombre}" no está en la hoja productos ({len(filas_v)} filas, ej. {ej}); '
                      f'esas ventas fallarán salvo que el producto ya exista en la base')
        partes, actual, lineas = [], [], 0
        for v in ventas:
            if actual and lineas + len(v['lineas']) > LINEAS_POR_ARCHIVO:
                partes.append(actual)
                actual, lineas = [], 0
            actual.append(v)
            lineas += len(v['lineas'])
        if actual:
            partes.append(actual)
        for i, parte in enumerate(partes, 1):
            escribir(f'02_ventas_{i}.sql',
                     SQL_VENTAS.replace('__PARTE__', f'{i} de {len(partes)}').replace('__DATOS__', literal_json(parte)))
        total = sum(l['cantidad'] * l['precio'] for v in ventas for l in v['lineas'])
        print(f'Ventas a importar: {len(ventas)} ({sum(len(v["lineas"]) for v in ventas)} líneas, total Bs {total:,.2f})')

    if avisos:
        print(f'\nAVISOS ({len(avisos)}):')
        for a in avisos:
            print(' -', a)
    else:
        print('\nSin avisos.')


if __name__ == '__main__':
    main()
