// Estados, precios y planes ficticios pero creíbles para la demo.
//
// - Estados: la etapa 1 (lanzada antes) va más vendida que la 2. Las ventas se agrupan como en una venta real:
//   cada manzana tiene su "avance" y dentro de ella se venden antes las esquinas y los lotes frente a parque.
// - Precio por m² (soles): base por etapa, más por esquina, frente a parque y frente a avenida, con un poco de
//   variación por manzana. El precio total se redondea a S/ 100.
// - Planes (contrato v2: hasta 4, a 12, 24, 36 y 48 meses): inicial del 20 % y cuotas sin intereses (TEA 0),
//   igual que el cotizador de la web (`financiamiento` de plano.json).

import { azar } from './azar.mjs';

export const CAMPOS = {
  disponible: ['estado', 'area_m2', 'precio_contado', 'planes'],
  separado: ['estado', 'area_m2'],
  vendido: ['estado'],
};

export const FINANCIAMIENTO = {
  moneda: 'PEN', separacion: 1000, inicial_min_pct: 10, inicial_max_pct: 60,
  plazos_meses: [12, 24, 36, 48, 60], tea: 0,
};

const REPARTO = {
  S1: { vendido: 0.5, separado: 0.17 },
  S2: { vendido: 0.1, separado: 0.13 },
};
const BASE_M2 = { S1: 385, S2: 345 };
const PLAZOS = [12, 24, 36, 48];
const INICIAL = 0.2;

const r2 = x => Math.round(x * 100) / 100;

export function planes(precio) {
  const inicial = Math.round(precio * INICIAL / 100) * 100;
  return PLAZOS.map(meses => ({ meses, inicial, cuota: r2((precio - inicial) / meses) }));
}

/** Devuelve, por código, { estado, area_m2, precio_contado, planes, nota } (la fila comercial de la base). */
export function comercial(lotes) {
  const rnd = azar(9122026);
  const avance = new Map();
  const ajuste = new Map();
  for (const l of lotes) {
    const clave = `${l.sector}-${l.mz}`;
    if (!avance.has(clave)) {
      avance.set(clave, rnd());
      ajuste.set(clave, 1 + (rnd() - 0.5) * 0.06);
    }
  }
  const puntaje = new Map(lotes.map(l => [l.id,
    avance.get(`${l.sector}-${l.mz}`) + 0.3 * (l.esquina || l.frente_parque ? 1 : 0) + 0.35 * rnd()]));

  const estado = new Map();
  for (const sector of Object.keys(REPARTO)) {
    const delSector = lotes.filter(l => l.sector === sector).sort((a, b) => puntaje.get(b.id) - puntaje.get(a.id));
    const vendidos = Math.round(delSector.length * REPARTO[sector].vendido);
    const separados = Math.round(delSector.length * REPARTO[sector].separado);
    // Los separados salen de la franja que sigue a los vendidos, pero no todos: unos pocos quedan sueltos.
    const resto = delSector.slice(vendidos);
    const candidatos = resto.slice(0, Math.round(separados * 1.6));
    const elegidos = new Set(candidatos.filter(() => rnd() < 0.62).slice(0, separados).map(l => l.id));
    for (const l of resto) if (elegidos.size < separados && !elegidos.has(l.id) && rnd() < 0.08) elegidos.add(l.id);
    delSector.forEach((l, i) => estado.set(l.id, i < vendidos ? 'vendido' : elegidos.has(l.id) ? 'separado' : 'disponible'));
  }

  const filas = new Map();
  for (const l of lotes) {
    const factor = (1 + (l.esquina ? 0.08 : 0) + (l.frente_parque ? 0.1 : 0) + (l.avenida ? 0.05 : 0))
      * ajuste.get(`${l.sector}-${l.mz}`);
    const precio = Math.round(l.area_m2 * BASE_M2[l.sector] * factor / 100) * 100;
    filas.set(l.id, { estado: estado.get(l.id), area_m2: l.area_m2, precio_contado: precio, planes: planes(precio), nota: null });
  }
  return filas;
}

/** La tupla pública v2 de un lote según la matriz de campos. */
export function tupla(f, campos = CAMPOS) {
  const visible = campos[f.estado];
  return [
    f.estado,
    visible.includes('area_m2') ? f.area_m2 : null,
    visible.includes('precio_contado') ? f.precio_contado : null,
    visible.includes('planes') ? f.planes.map(p => [p.meses, p.inicial, p.cuota]) : null,
  ];
}
