#!/usr/bin/env node
// Regenera todos los datos ficticios de la demo "Brisas de Arenisca" desde el masterplan:
//
//   node demo/generar/generar.mjs            (desde la raíz del repo; usa demo/lugar.json si existe)
//   node demo/generar/generar.mjs --lugar otro-lugar.json
//
// Escribe:
//   web/public/datos/plano.json          geometría estática (formato del plan; sin estado ni precio)
//   web/public/datos/mapa-publico.json   copia del build del contrato público v2 (estado, área, precio, planes)
//   demo/semilla/semilla.sql y .json     lo que carga la base local de la demo
//   compartido/plantilla/catalogo.json   catálogo del validador; luego corre generar.py (plantilla y ejemplos)
//   planos/ejemplos/sector-compartido/   SVG del sector S1, hitos, catálogo, JSON v2 y el GeoJSON convertido
//   planos/ejemplos/cad/                 recorte DXF (UTM) de la manzana A, su variante abierta, hitos y catálogo
//
// Todo es reproducible: misma entrada, mismos archivos. Con otro centro o rumbo sale el mismo plano movido.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { masterplan } from './masterplan.mjs';
import { CAMPOS, FINANCIAMIENTO, comercial, tupla } from './comercial.mjs';
import { casosDeBorde, filasCatalogo, publicoV2, recorteDxf, sectorSvg } from './planos.mjs';
import { centroide, proyeccion, redondear } from './geo.mjs';

export const PROYECTO = 'brisas-de-arenisca';
export const NOMBRE = 'Brisas de Arenisca';
// Fecha fija: así dos corridas dan los mismos bytes. La base pone la suya al publicar.
const PUBLICADO_EN = '2026-12-09T15:00:00.000Z';

// Valor provisional, solo si todavía no existe demo/lugar.json (lo escribe la pieza marca): una pampa
// desértica de la costa central, sin ningún proyecto real en particular.
export const LUGAR_PROVISIONAL = {
  centro: [-76.62, -12.55], rumbo: 20, cota_plataforma_m: 85, radio_plataforma_m: 520,
  zona: 'provisional', justificacion: 'valor provisional de la pieza datos hasta que exista demo/lugar.json',
};

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function leerLugar(ruta = join(RAIZ, 'demo/lugar.json')) {
  if (!existsSync(ruta)) return { ...LUGAR_PROVISIONAL, provisional: true };
  const lugar = JSON.parse(readFileSync(ruta, 'utf8'));
  const [lng, lat] = lugar.centro ?? [];
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(lugar.rumbo)) {
    throw new Error(`${ruta}: se esperaba { "centro": [lng, lat], "rumbo": grados, … }`);
  }
  return lugar;
}

/** El plano.json (formato del plan) para un lugar. Devuelve también el masterplan local y la proyección. */
export function construirPlano(lugar) {
  const plan = masterplan();
  const { lonlat } = proyeccion(lugar.centro, lugar.rumbo);
  const ll = (p, d = 7) => lonlat(p).map(x => redondear(x, d));
  const anillo = (poly, d = 7) => poly.map(p => ll(p, d));
  const lng = plan.limite.map(p => ll(p)[0]), lat = plan.limite.map(p => ll(p)[1]);

  const lotes = plan.lotes.map(l => {
    const poly = anillo(l.anillo);
    return {
      id: l.id, sector: l.sector, mz: l.mz, lote: l.lote, poly,
      c: ll(centroide(l.anillo)), area_m2: l.area_m2, frente_m: l.frente_m, fondo_m: l.fondo_m, lados_m: l.lados_m,
      calle: l.calle, esquina: l.esquina, frente_parque: l.frente_parque,
    };
  });
  const plano = {
    v: 1, proyecto: PROYECTO, nombre: NOMBRE,
    centro: lugar.centro, rumbo: lugar.rumbo,
    caja: [[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]],
    limite: anillo(plan.limite),
    etapas: plan.etapas.map(e => ({ id: e.id, nombre: e.nombre, poly: anillo(e.poly) })),
    manzanas: plan.manzanas.map(m => ({ id: m.id, sector: m.sector, poly: anillo(m.poly), etiqueta: ll(m.etiqueta) })),
    lotes,
    calles: plan.calles.map(c => ({ nombre: c.nombre, eje: c.eje.map(p => ll(p)), ancho_m: c.ancho_m })),
    veredas: plan.veredas.map(v => anillo(v)),
    parques: plan.parques.map(p => ({ id: p.id, nombre: p.nombre, poly: anillo(p.poly) })),
    plaza: { poly: anillo(plan.plaza.poly), ovalo: anillo(plan.plaza.ovalo) },
    portico: { c: ll(plan.portico.c), rumbo: lugar.rumbo, ancho_m: plan.portico.ancho_m },
    arboles: plan.arboles.map(([u, w, alto, tipo]) => [...ll([u, w], 6), alto, tipo]),
    lugares: plan.lugares.map(l => ({ id: l.id, nombre: l.nombre, tipo: l.tipo, c: ll(l.c), texto: l.texto })),
    camaras: {
      general: { centro: ll([0, 0]), zoom: 16.2, pitch: 55, rumbo: lugar.rumbo },
      lejos: { centro: ll([-260, 0]), zoom: 13, pitch: 70, rumbo: lugar.rumbo - 50 },
    },
    financiamiento: FINANCIAMIENTO,
    // Fuera del contrato (opcional para la web): club, zona comercial, educación, zona deportiva y mirador.
    areas: plan.areas.map(a => ({ id: a.id, nombre: a.nombre, tipo: a.tipo, poly: anillo(a.poly) })),
  };
  return { plano, plan, lonlat };
}

const json = datos => JSON.stringify(datos) + '\n';
const jsonLegible = datos => JSON.stringify(datos, null, 2) + '\n';
const sql = v => v === null ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`;

function escribir(ruta, contenido) {
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, contenido);
}

function python(args, opciones = {}) {
  for (const interprete of ['python3.14', 'python3']) {
    const r = spawnSync(interprete, ['-B', ...args], { encoding: 'utf8', ...opciones });
    if (r.error?.code === 'ENOENT') continue;
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`${interprete} ${args.join(' ')} falló:\n${r.stderr}`);
    return r.stdout;
  }
  throw new Error('Falta Python 3.14 (python3.14 o python3) para el conversor de planos/ y la plantilla');
}

function semilla(filas) {
  const lineas = [
    '-- Semilla de la demo "Brisas de Arenisca" (datos ficticios). Generada por demo/generar/generar.mjs: no editar.',
    '-- Se corre como dueño de la base, después de db/esquema.sql. Ver demo/semilla/LEEME.md.',
    'begin;',
    `insert into public.proyectos (proyecto, nombre, campos) values (${sql(PROYECTO)}, ${sql(NOMBRE)}, ${sql(JSON.stringify(CAMPOS))}::jsonb);`,
    `insert into public.sectores (proyecto, sector, aprobado) values (${sql(PROYECTO)}, 'S1', true), (${sql(PROYECTO)}, 'S2', true);`,
    'insert into public.lotes (proyecto, sector, manzana, lote, estado, area_m2, precio_contado, planes, nota) values',
  ];
  lineas.push(filas.map(f => {
    const [sector, manzana, lote] = f.codigo.split('-');
    return `  (${[PROYECTO, sector, manzana, lote, f.estado, f.area_m2, f.precio_contado].map(sql).join(', ')}, ${sql(JSON.stringify(f.planes))}::jsonb, ${sql(f.nota)})`;
  }).join(',\n') + ';');
  lineas.push('commit;', '');
  return lineas.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--lugar');
  const lugar = leerLugar(i >= 0 ? resolve(args[i + 1]) : undefined);
  if (lugar.provisional) console.log('Aviso: no existe demo/lugar.json; se usa el lugar provisional', JSON.stringify(lugar.centro));

  const { plano, plan, lonlat } = construirPlano(lugar);
  const filasComerciales = comercial(plan.lotes);
  const orden = plan.lotes.map(l => l.id);
  const filas = orden.map(codigo => ({ codigo, ...filasComerciales.get(codigo) }));

  // 1. Web: geometría estática y copia del build del contrato v2.
  escribir(join(RAIZ, 'web/public/datos/plano.json'), json(plano));
  const mapa = {
    v: 2, proyecto: PROYECTO, revision: 1, publicado_en: PUBLICADO_EN, sectores: ['S1', 'S2'], campos: CAMPOS,
    lotes: Object.fromEntries(filas.map(f => [f.codigo, tupla(f)])),
  };
  escribir(join(RAIZ, 'web/public/datos/mapa-publico.json'), json(mapa));

  // 2. Semilla de la base local.
  escribir(join(RAIZ, 'demo/semilla/semilla.sql'), semilla(filas));
  escribir(join(RAIZ, 'demo/semilla/semilla.json'), jsonLegible({
    proyecto: PROYECTO, nombre: NOMBRE, campos: CAMPOS,
    sectores: [{ sector: 'S1', aprobado: true }, { sector: 'S2', aprobado: true }],
    lotes: filas.map(f => {
      const [sector, manzana, lote] = f.codigo.split('-');
      return { sector, manzana, lote, estado: f.estado, area_m2: f.area_m2, precio_contado: f.precio_contado, planes: f.planes, nota: f.nota };
    }),
  }));

  // 3. Plantilla Excel/CSV: catálogo del validador y ejemplos (los arma generar.py).
  escribir(join(RAIZ, 'compartido/plantilla/catalogo.json'), jsonLegible({
    proyecto: PROYECTO,
    lotes: filas.map(f => ({ codigo: f.codigo, area_m2: f.area_m2, estado: f.estado, precio_contado: f.precio_contado, planes: f.planes })),
  }));
  python([join(RAIZ, 'compartido/plantilla/generar.py')]);

  // 4. Sector compartido de planos/: SVG → conversor → GeoJSON.
  const compartido = join(RAIZ, 'planos/ejemplos/sector-compartido');
  const conBordes = casosDeBorde(filasComerciales);
  const svg = sectorSvg({ plan, proyecto: PROYECTO, sector: 'S1', lonlat, desplazamientoVerificacion: 0.144 });
  const filasS1 = filasCatalogo(svg.codigos, conBordes);
  escribir(join(compartido, 'S1.svg'), svg.svg);
  escribir(join(compartido, 'hitos.json'), jsonLegible(svg.hitos));
  escribir(join(compartido, 'catalogo.json'), jsonLegible({ proyecto: PROYECTO, exportado_en: null, filas: filasS1 }));
  escribir(join(compartido, 'mapa-publico-v2.json'), jsonLegible(publicoV2(PROYECTO, ['S1'], filasS1, 42, PUBLICADO_EN)));
  const temporal = join(RAIZ, '.tmp/generar');
  rmSync(temporal, { recursive: true, force: true });
  mkdirSync(temporal, { recursive: true });
  try {
    const informe = JSON.parse(python([join(RAIZ, 'planos/convertir_plano.py'), join(compartido, 'S1.svg'),
      join(compartido, 'hitos.json'), join(compartido, 'catalogo.json'), '--salida', temporal]));
    for (const viejo of readdirSync(compartido).filter(n => /^S1\.[0-9a-f]{16}\.geojson$/.test(n))) rmSync(join(compartido, viejo));
    writeFileSync(join(compartido, informe.archivo), readFileSync(join(temporal, informe.archivo)));
    escribir(join(compartido, 'sector.json'), jsonLegible({
      proyecto: PROYECTO, sector: 'S1', geojson: informe.archivo, catalogo: 'catalogo.json', publico: 'mapa-publico-v2.json',
    }));
    console.log(`planos: S1 convertido (${informe.cantidad_lotes} lotes, ${informe.bytes} bytes, hito de verificación ` +
      `${informe.hitos.find(h => h.uso === 'verificacion').desplazamiento_m} m)`);

    // 5. Recorte CAD (DXF en UTM) de la manzana A.
    const cad = join(RAIZ, 'planos/ejemplos/cad');
    const dxf = recorteDxf({ plan, proyecto: PROYECTO, lonlat, desplazamientoVerificacion: 0.109 });
    escribir(join(cad, 'S1-recorte.dxf'), dxf.recorte);
    escribir(join(cad, 'S1-abierto.dxf'), dxf.abierto);
    escribir(join(cad, 'hitos.json'), jsonLegible(dxf.hitos));
    escribir(join(cad, 'catalogo.json'), jsonLegible({ proyecto: PROYECTO, exportado_en: null, filas: filasCatalogo(dxf.codigos, filasComerciales) }));
    const informeCad = JSON.parse(python([join(RAIZ, 'planos/convertir_plano.py'), join(cad, 'S1-recorte.dxf'),
      join(cad, 'hitos.json'), join(cad, 'catalogo.json'), '--salida', join(temporal, 'cad')]));
    console.log(`planos: recorte CAD convertido (${informeCad.cantidad_lotes} lotes, ${informeCad.crs_ajuste})`);
  } finally {
    rmSync(temporal, { recursive: true, force: true });
  }

  const cuenta = e => filas.filter(f => f.estado === e).length;
  const bytes = Buffer.byteLength(json(plano));
  console.log(`plano.json: ${plano.lotes.length} lotes (${plano.lotes.filter(l => l.sector === 'S1').length} en S1), ` +
    `${plano.manzanas.length} manzanas, ${plano.arboles.length} árboles, ${bytes} bytes`);
  console.log(`mapa-publico.json: disponible ${cuenta('disponible')}, separado ${cuenta('separado')}, vendido ${cuenta('vendido')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
