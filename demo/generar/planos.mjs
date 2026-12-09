// Los ejemplos de planos/ salen del mismo masterplan: un SVG del sector S1 (como lo entregaría el área de
// diseño, en metros y con la y hacia abajo) y un DXF en UTM de la manzana A, cada uno con sus hitos y su
// catálogo. El conversor de planos/ los convierte después a GeoJSON: la demo muestra la cadena completa.

import { ZonaUTM } from './geo.mjs';
import { CAMPOS, tupla } from './comercial.mjs';

const f3 = x => (Math.round(x * 1000) / 1000).toString();
const f8 = x => Math.round(x * 1e8) / 1e8;

/** Recorta una polilínea a u ≤ umax (los ejes son tramos rectos). */
function recortar(eje, umax) {
  const tramos = [];
  let actual = [];
  for (let i = 0; i < eje.length; i++) {
    const p = eje[i];
    const dentro = p[0] <= umax + 1e-9;
    if (i > 0) {
      const q = eje[i - 1];
      const qDentro = q[0] <= umax + 1e-9;
      if (dentro !== qDentro) {
        const t = (umax - q[0]) / (p[0] - q[0]);
        const corte = [umax, q[1] + (p[1] - q[1]) * t];
        if (qDentro) { actual.push(corte); tramos.push(actual); actual = []; } else actual = [corte];
      }
    }
    if (dentro) actual.push(p);
  }
  if (actual.length > 1) tramos.push(actual);
  const largo = t => t.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - t[i][0], p[1] - t[i][1]), 0);
  return tramos.filter(t => t.length > 1 && largo(t) > 1);
}

const centro = anillo => {
  let a = 0, cx = 0, cy = 0;
  anillo.forEach((p, i) => {
    const q = anillo[(i + 1) % anillo.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  });
  return [cx / (3 * a), cy / (3 * a)];
};

/** Filas del sobre de importación (como exportar_lotes), ordenadas por código como lo hace la base. */
export function filasCatalogo(codigos, comercial) {
  return [...codigos].sort().map((codigo, i) => ({ fila: i + 2, codigo, ...comercial.get(codigo) }));
}

export function publicoV2(proyecto, sectores, filas, revision, publicado_en) {
  return {
    v: 2, proyecto, revision, publicado_en, sectores, campos: CAMPOS,
    lotes: Object.fromEntries(filas.map(f => [f.codigo, tupla(f)])),
  };
}

/** Casos de borde del sector compartido (para las pruebas de integración de planos/ y de la base). */
export function casosDeBorde(comercial) {
  const copia = new Map([...comercial].map(([k, v]) => [k, structuredClone(v)]));
  const poner = (codigo, cambios) => Object.assign(copia.get(codigo), cambios);
  poner('S1-A-2', { estado: 'disponible', precio_contado: null, planes: [] });
  poner('S1-A-3', { estado: 'disponible', precio_contado: 0, planes: [{ meses: 36, inicial: null, cuota: 900 }] });
  poner('S1-A-4', { estado: 'separado' });
  poner('S1-A-5', { estado: 'vendido' });
  const a1 = copia.get('S1-A-1');
  if (a1.estado !== 'disponible') poner('S1-A-1', { estado: 'disponible' });
  return copia;
}

export function sectorSvg({ plan, proyecto, sector, lonlat, desplazamientoVerificacion }) {
  const umax = plan.corte;
  // Dibujo en metros: x = w + 250, y = 20 - u (la y crece hacia abajo, como en un SVG exportado).
  const X = 250, Y = 20;
  const dib = ([u, w]) => [w + X, Y - u];
  const lotes = plan.lotes.filter(l => l.sector === sector);
  const desfase = [10, 20];   // el grupo de lotes viene con su propia transformación
  const puntos = anillo => anillo.map(dib).map(([x, y]) => `${f3(x - desfase[0])},${f3(y - desfase[1])}`).join(' ');
  const camino = (anillo, cerrar = true, d = [0, 0]) => anillo.map(dib)
    .map(([x, y], i) => `${i ? 'L' : 'M'}${f3(x - d[0])} ${f3(y - d[1])}`).join('') + (cerrar ? 'Z' : '');
  const lineas = [];
  lineas.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 400" data-proyecto="${proyecto}" data-sector="${sector}">`);
  lineas.push('  <g id="lotes" fill="none" stroke="#646464">');
  lineas.push(`    <g transform="translate(${desfase[0]} ${desfase[1]})">`);
  lotes.forEach((l, i) => {
    lineas.push(i % 2 === 0
      ? `      <polygon id="${l.id}" points="${puntos(l.anillo)}"/>`
      : `      <path id="${l.id}" d="${camino(l.anillo, true, desfase)}"/>`);
  });
  lineas.push('    </g>', '  </g>');
  lineas.push('  <g id="manzanas" fill="none" stroke="#8393a0">');
  for (const mz of plan.manzanas.filter(m => m.sector === sector)) {
    lineas.push(`    <path data-nombre="${mz.id}" d="${camino(mz.poly)}"/>`);
  }
  lineas.push('  </g>');
  lineas.push('  <g id="calles" fill="none" stroke="#8393a0">');
  let calles = 0;
  for (const c of plan.calles) {
    for (const tramo of recortar(c.eje, umax)) {
      lineas.push(`    <path data-nombre="${c.nombre}" d="${camino(tramo, false)}"/>`);
      calles++;
    }
  }
  lineas.push('  </g>');
  lineas.push('  <g id="areas-comunes" fill="none" stroke="#8393a0">');
  const comunes = [...plan.parques, ...plan.areas]
    .filter(a => a.poly.every(([u]) => u <= umax + 1e-9))
    .map(a => [a.nombre, camino(a.poly)]);
  // La plaza y su óvalo: el óvalo va con arcos, como lo exporta un programa de dibujo.
  comunes.push(['Plaza central', camino(plan.plaza.poly)]);
  const [cu, cw] = plan.plaza.poly.reduce(([a, b], [u, w]) => [a + u / 4, b + w / 4], [0, 0]);
  const ru = Math.max(...plan.plaza.ovalo.map(([u]) => u)) - cu;
  const rw = Math.max(...plan.plaza.ovalo.map(([, w]) => w)) - cw;
  const [x0, y0] = dib([cu, cw - rw]);
  const [x1, y1] = dib([cu, cw + rw]);
  comunes.push(['Óvalo', `M${f3(x0)} ${f3(y0)}A${f3(rw)} ${f3(ru)} 0 1 1 ${f3(x1)} ${f3(y1)}A${f3(rw)} ${f3(ru)} 0 1 1 ${f3(x0)} ${f3(y0)}Z`]);
  for (const [nombre, d] of comunes) lineas.push(`    <path data-nombre="${nombre}" d="${d}"/>`);
  lineas.push('  </g>');
  lineas.push('  <g id="textos">', `    <text x="20" y="395">Plano de lotización ${sector} · ejemplo ficticio</text>`, '  </g>');

  // Hitos: dos de ajuste en esquinas opuestas del sector y el centro del óvalo para verificar.
  const banda = plan.medidas;
  const hitosLocales = [
    ['esquina-suroeste', [-banda.U, -banda.W], 'ajuste'],
    ['esquina-este', [umax - banda.CALLE / 2, banda.W], 'ajuste'],
    ['ovalo-central', [cu, cw], 'verificacion'],
  ];
  const [lng0, lat0] = lonlat([0, 0]);
  const zona = ZonaUTM.para(lng0, lat0);
  lineas.push('  <g id="hitos">');
  const hitos = hitosLocales.map(([id, p, uso]) => {
    const [x, y] = dib(p);
    lineas.push(`    <circle id="${id}" cx="${f3(x)}" cy="${f3(y)}" r="0.6"/>`);
    let [e, n] = zona.aUtm(lonlat(p));
    if (uso === 'verificacion') e += desplazamientoVerificacion;
    return { id, plano: [Number(f3(x)), Number(f3(y))], destino: [Number(f3(e)), Number(f3(n))], uso };
  });
  lineas.push('  </g>', '</svg>', '');

  const contexto = {
    manzanas: plan.manzanas.filter(m => m.sector === sector).length,
    calles,
    'areas-comunes': comunes.length,
  };
  return {
    svg: lineas.join('\n'), contexto, codigos: lotes.map(l => l.id),
    hitos: { proyecto, sector, crs: zona.epsg, unidades: 'm', hitos },
  };
}

// ---------- DXF ----------

const par = (codigo, valor) => `${codigo}\n${valor}`;

function capas() {
  const lista = [['0', 7], ['LOTES', 7], ['MANZANAS', 6], ['CALLES', 4], ['AREAS_COMUNES', 3], ['TEXTOS', 2], ['HITOS', 1]];
  return [par(0, 'SECTION'), par(2, 'TABLES'), par(0, 'TABLE'), par(2, 'LAYER'), par(70, lista.length),
    ...lista.map(([n, c]) => [par(0, 'LAYER'), par(2, n), par(70, 0), par(62, c), par(6, 'CONTINUOUS')].join('\n')),
    par(0, 'ENDTAB'), par(0, 'ENDSEC')].join('\n');
}

function bloques() {
  const attdef = (tag, y) => [par(0, 'ATTDEF'), par(8, '0'), par(10, 0), par(20, y), par(30, 0), par(40, 0.55),
    par(1, ''), par(3, tag), par(2, tag), par(70, 0)].join('\n');
  const bloque = (nombre, tags) => [par(0, 'BLOCK'), par(8, '0'), par(2, nombre), par(70, 2), par(10, 0), par(20, 0),
    par(30, 0), par(3, nombre), par(1, ''), ...tags.map((t, i) => attdef(t, -i * 0.7)), par(0, 'ENDBLK'), par(8, '0')].join('\n');
  return [par(0, 'SECTION'), par(2, 'BLOCKS'), bloque('ROTULO_LOTE', ['MANZANA', 'LOTE']),
    bloque('ROTULO_CODIGO', ['CODIGO']), par(0, 'ENDSEC')].join('\n');
}

const lwpolyline = (capa, pts, cerrada) => [par(0, 'LWPOLYLINE'), par(8, capa), par(90, pts.length), par(70, cerrada ? 1 : 0),
  ...pts.map(([x, y]) => `${par(10, f3(x))}\n${par(20, f3(y))}`)].join('\n');

const polyline = (capa, pts) => [par(0, 'POLYLINE'), par(8, capa), par(66, 1), par(10, 0), par(20, 0), par(30, 0), par(70, 1),
  ...pts.map(([x, y]) => [par(0, 'VERTEX'), par(8, capa), par(10, f3(x)), par(20, f3(y)), par(30, 0), par(70, 0)].join('\n')),
  par(0, 'SEQEND'), par(8, capa)].join('\n');

const insert = (bloque, [x, y], atributos) => [par(0, 'INSERT'), par(8, 'TEXTOS'), par(2, bloque), par(66, 1),
  par(10, f3(x)), par(20, f3(y)), par(30, 0),
  ...Object.entries(atributos).map(([tag, valor]) => [par(0, 'ATTRIB'), par(8, 'TEXTOS'), par(10, f3(x)), par(20, f3(y)),
    par(30, 0), par(40, 0.55), par(1, valor), par(2, tag), par(70, 0)].join('\n')),
  par(0, 'SEQEND'), par(8, 'TEXTOS')].join('\n');

/**
 * Recorte CAD: la manzana A en coordenadas UTM (metros), con capas, textos, MTEXT, bloques con atributos,
 * polilíneas de los dos tipos, líneas, un arco y un círculo. `abierto` deja sin cerrar el primer lote.
 */
export function recorteDxf({ plan, proyecto, lonlat, manzana = 'A', desplazamientoVerificacion }) {
  const mz = plan.manzanas.find(m => m.id === manzana);
  const lotes = plan.lotes.filter(l => l.mz === manzana);
  const [lng0, lat0] = lonlat([0, 0]);
  const zona = ZonaUTM.para(lng0, lat0);
  const utm = p => zona.aUtm(lonlat(p));
  const u0 = Math.min(...mz.poly.map(p => p[0])), u1 = Math.max(...mz.poly.map(p => p[0]));
  const w0 = Math.min(...mz.poly.map(p => p[1])), w1 = Math.max(...mz.poly.map(p => p[1]));

  const entidades = (abierto) => {
    const e = [];
    lotes.forEach((l, i) => {
      const pts = l.anillo.map(utm);
      e.push(i % 3 === 1 ? polyline('LOTES', pts) : lwpolyline('LOTES', pts, !(abierto && i === 0)));
      const c = utm(centro(l.anillo));
      const [sector, m, numero] = l.id.split('-');
      if (i % 4 === 0) e.push(insert('ROTULO_LOTE', c, { MANZANA: m, LOTE: numero }));
      else if (i % 4 === 1) e.push([par(0, 'TEXT'), par(8, 'TEXTOS'), par(10, f3(c[0])), par(20, f3(c[1])), par(30, 0), par(40, 0.55), par(1, l.id)].join('\n'));
      else if (i % 4 === 2) e.push([par(0, 'MTEXT'), par(8, 'TEXTOS'), par(10, f3(c[0])), par(20, f3(c[1])), par(30, 0), par(40, 0.55), par(1, `{\\fArial|b0;${m}-${numero}}`)].join('\n'));
      else e.push(insert('ROTULO_CODIGO', c, { CODIGO: `${sector}-${m}-${numero}` }));
    });
    e.push(lwpolyline('MANZANAS', mz.poly.map(utm), true));
    // Calles: los ejes de las dos calles que bordean la manzana (LINE) y la curva de la esquina (ARC).
    const calleAbajo = u0 - plan.medidas.CALLE / 2;
    const [a1, a2] = [utm([calleAbajo, w0 - 10]), utm([calleAbajo, w1 + 10])];
    e.push([par(0, 'LINE'), par(8, 'CALLES'), par(10, f3(a1[0])), par(20, f3(a1[1])), par(30, 0), par(11, f3(a2[0])), par(21, f3(a2[1])), par(31, 0)].join('\n'));
    const calleArriba = u1 + plan.medidas.CALLE / 2;
    const [b1, b2] = [utm([calleArriba, w0 - 10]), utm([calleArriba, w1 + 10])];
    e.push([par(0, 'LINE'), par(8, 'CALLES'), par(10, f3(b1[0])), par(20, f3(b1[1])), par(30, 0), par(11, f3(b2[0])), par(21, f3(b2[1])), par(31, 0)].join('\n'));
    const ca = utm([u1 + 9, w1 + 9]);
    e.push([par(0, 'ARC'), par(8, 'CALLES'), par(10, f3(ca[0])), par(20, f3(ca[1])), par(30, 0), par(40, 6), par(50, 0), par(51, 90)].join('\n'));
    // Áreas comunes: el tramo de alameda junto a la manzana y una pileta redonda.
    const alameda = [[u0, -6], [u0, 6], [u1, 6], [u1, -6]].map(utm);
    e.push(lwpolyline('AREAS_COMUNES', alameda.reverse(), true));
    const pileta = utm([(u0 + u1) / 2, 0]);
    e.push([par(0, 'CIRCLE'), par(8, 'AREAS_COMUNES'), par(10, f3(pileta[0])), par(20, f3(pileta[1])), par(30, 0), par(40, 2.5)].join('\n'));
    for (const h of hitos) e.push([par(0, 'POINT'), par(8, 'HITOS'), par(10, f3(h.plano[0])), par(20, f3(h.plano[1])), par(30, 0)].join('\n'));
    return e;
  };

  const locales = [
    ['esquina-oeste', [u0, w0], 'ajuste'],
    ['esquina-este', [u1, w1], 'ajuste'],
    ['alineamiento-sur', [u0, w1], 'verificacion'],
  ];
  const hitos = locales.map(([id, p, uso]) => {
    const [x, y] = utm(p);
    const [lng, lat] = lonlat(p);
    // El hito de verificación lleva un error de medición sintético hacia el norte.
    const dLat = uso === 'verificacion' ? desplazamientoVerificacion / 110574 : 0;
    return { id, plano: [Number(f3(x)), Number(f3(y))], destino: [f8(lng), f8(lat + dLat)], uso };
  });

  const dxf = abierto => [par(0, 'SECTION'), par(2, 'HEADER'), par(9, '$ACADVER'), par(1, 'AC1015'), par(9, '$INSUNITS'), par(70, 6),
    par(0, 'ENDSEC'), capas(), bloques(), par(0, 'SECTION'), par(2, 'ENTITIES'), ...entidades(abierto), par(0, 'ENDSEC'),
    par(0, 'EOF'), ''].join('\n');
  return {
    recorte: dxf(false), abierto: dxf(true), codigos: lotes.map(l => l.id),
    hitos: { proyecto, sector: 'S1', crs: 'EPSG:4326', unidades: 'm', hitos },
  };
}

export { publicoV2 as mapaPublico };
