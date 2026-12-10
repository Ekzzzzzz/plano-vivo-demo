// Regresiones del terreno ficticio: empalme con el portón, costuras al partir una
// tesela y continuidad del asfalto donde se encuentran dos segmentos de la carretera.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crearValle } from "../demo/generar/valle.ts";
import { pintarValle } from "../demo/generar/aereo.ts";

const publico = new URL("../web/public/", import.meta.url);
const { detalle } = JSON.parse(readFileSync(new URL("suelo/suelo.json", publico)));
const plano = JSON.parse(readFileSync(new URL("datos/plano.json", publico)));
const valle = crearValle(detalle.valle);
function pintar(oeste, norte, w, h, px) {
  const img = new Uint8ClampedArray(w * h * 4).fill(230);
  pintarValle(img, { oeste, norte, w, h, dx: px, dy: px }, valle);
  return img;
}

test("el afirmado desemboca en el pórtico del plano publicado", () => {
  const acceso = valle.caminos.find(v => v.tipo === "acceso");
  const [x, y] = acceso.eje.at(-1);
  assert.ok(Math.hypot(x - (plano.portico.c[0] - plano.centro[0]) * detalle.kx,
    y - (plano.portico.c[1] - plano.centro[1]) * detalle.ky) < 0.1);
});

test("una chacra con árboles se pinta igual en un bloque que en cuatro teselas", () => {
  const [x, y] = valle.arboles[0].c.map(Math.round);
  const lado = 64, w = lado * 2, px = 0.5;
  const oeste = x - lado * px, norte = y + lado * px;
  const todo = pintar(oeste, norte, w, w, px);
  assert.ok(new Set(todo).size > 40);
  for (const u of [0, lado]) for (const v of [0, lado]) {
    const cuarto = pintar(oeste + u * px, norte - v * px, lado, lado, px);
    for (let j = 0; j < lado; j++) {
      const i = ((v + j) * w + u) * 4;
      assert.deepEqual(cuarto.subarray(j * lado * 4, (j + 1) * lado * 4), todo.subarray(i, i + lado * 4));
    }
  }
});

test("la berma de una curva no corta la calzada al cambiar de segmento", () => {
  const eje = valle.caminos.find(c => c.tipo === "asfalto").eje;
  const k = Math.floor(eje.length / 2), [x, y] = eje[k];
  const [vx, vy] = [eje[k+1][0]-x, eje[k+1][1]-y], largo = Math.hypot(vx, vy);
  const img = pintar(x - 12, y + 12, 96, 96, 0.25);
  for (let m = -8; m <= 8; m++) {
    const col = Math.floor(48 + (m * vx - 2 * vy) / largo * 4);
    const fila = Math.floor(48 - (m * vy + 2 * vx) / largo * 4);
    assert.ok(img[(fila * 96 + col) * 4] < 122, `carril interrumpido a ${m} m de la junta`);
  }
});
