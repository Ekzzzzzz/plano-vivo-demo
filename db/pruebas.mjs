import assert from 'node:assert/strict';
import { before, after, beforeEach, afterEach, describe, it } from 'node:test';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { openSync, closeSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const proyecto = 'muestra-uno';
const tablas = ['proyectos', 'sectores', 'editores_proyecto', 'lotes', 'historial_cambios', 'importaciones'];
async function rows(sql, args) { return (await db.query(sql, args)).rows; }
async function valor(sql, args) { return Object.values((await rows(sql, args))[0])[0]; }
async function rol(nombre, uid = '') {
  await db.exec('reset role');
  if (nombre !== 'propietario') await db.exec('set local role ' + nombre);
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
}
async function errorSQL(operacion, esperado) {
  await db.exec('savepoint fallo_esperado');
  try { await assert.rejects(operacion, esperado); }
  finally {
    await db.exec('rollback to savepoint fallo_esperado');
    await db.exec('release savepoint fallo_esperado');
  }
}
function exportar(p = proyecto) { return valor('select public.exportar_lotes($1)', [p]); }
function importar(doc, revisar = true) {
  return valor('select public.importar_lotes($1::jsonb,$2)', [JSON.stringify(doc), revisar]);
}
async function huella() {
  const salida = {};
  for (const tabla of ['lotes', 'historial_cambios', 'importaciones'])
    salida[tabla] = await rows('select * from public.' + tabla + ' order by 1,2,3,4');
  return salida;
}
const campos = {
  disponible: ['estado','area_m2','precio_contado','planes'], separado: ['estado','area_m2'], vendido: ['estado'],
};
const mapa = p => valor('select public.mapa_publico($1)', [p]);
const guardar = (cambios, revision, p = proyecto) => valor("select public.guardar_lote($1,'S1-A-1',$2,$3)", [
  p, revision, JSON.stringify(cambios),
]);
const precioPanel = async () => guardar({precio_contado:70000}, await valor(
  "select revision from public.lotes where proyecto=$1 and codigo='S1-A-1'", [proyecto]));

describe('Esquema, panel e intercambio por proyecto', () => {
  before(async () => {
    // Se simulan también los grants amplios que puede heredar una tabla nueva en public.
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create role authenticator noinherit;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    await db.exec(await readFile(new URL('esquema.sql', import.meta.url), 'utf8'));
    console.log(await valor('select version()'));
    await db.query('insert into auth.users values ($1),($2)', [A, B]);
    await db.exec(`
      insert into public.proyectos values ('muestra-uno','Ejemplo 1'),('muestra-dos','Ejemplo 2');
      insert into public.sectores values ('muestra-uno','S1'),('muestra-dos','S1');
      insert into public.lotes(proyecto,sector,manzana,lote,area_m2,precio_contado,nota) values
        ('muestra-uno','S1','A','1',120.25,50000,'solo equipo'),
        ('muestra-uno','S1','A','2',140,null,null),
        ('muestra-dos','S1','A','1',130,90000,'otro equipo');
    `);
    await db.query('update public.proyectos set campos = $1 where proyecto = $2',[JSON.stringify(campos), proyecto]);
    await db.query('update public.sectores set aprobado = true where proyecto = $1',[proyecto]);
    await db.query("insert into public.editores_proyecto values ($1,'muestra-uno'),($2,'muestra-dos')", [A,B]);
  });
  beforeEach(async () => { await db.exec('begin'); await rol('authenticated', A); });
  afterEach(async () => { await db.exec('rollback'); });
  after(async () => { await db.close(); });

  it('catálogo multiproyecto, claves compuestas, FK y límites se imponen en PostgreSQL', async () => {
    await rol('propietario', A);
    const alta = (sector, manzana, lote) => db.query(`insert into public.lotes
      (proyecto,sector,manzana,lote,area_m2) values ('muestra-uno',$1,$2,$3,120)`, [sector, manzana, lote]);
    assert.equal(await valor("select count(*) from public.lotes where codigo='S1-A-1'"), 2);
    await errorSQL(() => alta('S1','A','1'), /duplicate/i);
    await errorSQL(() => alta('S2','A','1'), /foreign key/i);
    await errorSQL(() => alta('S1','A-B','1'), /check/i);
    for (const [campo, v] of [['estado', 'libre'], ['precio_contado', '-1'], ['precio_contado', '1.001'],
      ['precio_contado','NaN'], ['precio_contado','Infinity'], ['area_m2','0']]) {
      await errorSQL(() => db.query('update public.lotes set ' + campo + '=$1', [v]), /invalid|check/i);
    }
    for (const planes of [[{meses:18,inicial:null,cuota:50}], [{meses:12,inicial:0,cuota:-1}], {}])
      await errorSQL(() => db.query('update public.lotes set planes=$1::jsonb',[JSON.stringify(planes)]), /planes/);
  });

  it('anónimo sin permisos en tablas, RPC, secuencias ni esquema privado', async () => {
    await rol('anon');
    for (const tabla of tablas) {
      await errorSQL(() => db.exec('select * from public.' + tabla), /permission denied/);
      await errorSQL(() => db.exec('delete from public.' + tabla), /permission denied/);
      assert.equal(await valor("select has_table_privilege(current_user,$1,'INSERT')", [tabla]), false);
    }
    await errorSQL(() => db.exec('update public.lotes set precio_contado=70000'), /permission denied/);
    await errorSQL(() => guardar({nota:'prueba'},0), /permission denied/);
    await errorSQL(() => exportar(), /permission denied/);
    await errorSQL(() => importar({}), /permission denied/);
    await errorSQL(() => db.query("select public.mapa_publico('muestra-uno')"), /permission denied/);
    await errorSQL(() => db.query('select * from mapa_privado.exportaciones'), /permission denied/);
    await errorSQL(() => db.query("select nextval('public.historial_cambios_id_seq')"), /permission denied/);
  });

  it('RLS del editor aísla las seis tablas y los RPC validan el proyecto', async () => {
    const original = await exportar();
    original.filas[0].estado = 'separado';
    await importar(original, false);
    await rol('authenticated', B);
    for (const tabla of tablas)
      assert.equal(await valor('select count(*) from public.' + tabla + ' where proyecto=$1',[proyecto]), 0);
    await errorSQL(() => guardar({nota:'prueba'},0), /Sin acceso/);
    await errorSQL(() => exportar(), /Sin acceso/);
    await errorSQL(() => importar(original, false), /Sin acceso/);
    assert.equal((await exportar('muestra-dos')).filas.length, 1);
    await errorSQL(() => db.query("insert into public.editores_proyecto values ($1,$2)", [B,proyecto]), /permission denied/);
    for (const campo of ['estado','area_m2','precio_contado','planes','nota','revision','ultima_importacion','manzana','proyecto'])
      await errorSQL(() => db.exec('update public.lotes set ' + campo + '=' + campo), /permission denied/);
    await errorSQL(() => db.exec('delete from public.lotes'), /permission denied/);
    await errorSQL(() => db.exec('insert into public.lotes default values'), /permission denied/);
    await rol('authenticated');
    assert.equal(await valor('select count(*) from public.lotes'), 0);
  });

  it('el guardado por revisión registra valores, actor, fecha y origen; el historial es inmutable', async () => {
    await errorSQL(() => guardar({estado:'vendido'}, null), /revisión vista/);
    const aplicado = await guardar({estado:'vendido',area_m2:150.01,precio_contado:0}, 0);
    assert.equal(aplicado.conflicto,false);
    assert.ok(aplicado.vigente.revision > 0);
    assert.deepEqual(await guardar({nota:'otro intento'},0), {...aplicado,conflicto:true});
    assert.deepEqual(await guardar({estado:'vendido'},aplicado.vigente.revision), aplicado);
    assert.equal(await valor('select count(*) from public.historial_cambios'),1);
    const [h] = await rows('select * from public.historial_cambios');
    assert.deepEqual([h.proyecto,h.codigo,h.usuario,h.origen,h.importacion_id],
      [proyecto,'S1-A-1',A,'panel',null]);
    assert.ok(new Date(h.cambiado_en).getTime() > 0);
    assert.deepEqual(h.anterior, {estado:'disponible',area_m2:120.25,precio_contado:50000,planes:[],nota:'solo equipo'});
    assert.deepEqual(h.nuevo, {...h.anterior,estado:'vendido',area_m2:150.01,precio_contado:0});
    for (const sentencia of ['update public.historial_cambios set codigo=codigo',
      'delete from public.historial_cambios','truncate public.historial_cambios','insert into public.historial_cambios default values'])
      await errorSQL(() => db.exec(sentencia), /permission denied/);
    await rol('propietario');
    for (const sentencia of ['update public.historial_cambios set usuario=usuario','delete from public.historial_cambios',
      'truncate public.historial_cambios']) await errorSQL(() => db.exec(sentencia), /inmutable/);
  });

  it('exportación ordenada, fila de origen, marca con zona y reimportación idempotente', async () => {
    const doc = await exportar();
    assert.deepEqual(Object.keys(doc), ['proyecto','exportado_en','filas']);
    assert.equal(doc.proyecto, proyecto);
    assert.match(doc.exportado_en, /T.*\+00:00$/);
    assert.deepEqual(Object.keys(doc.filas[0]), ['fila','codigo','estado','area_m2','precio_contado','planes','nota','revision_vista']);
    assert.deepEqual(doc.filas.map(f => [f.fila,f.codigo]), [[2,'S1-A-1'],[3,'S1-A-2']]);
    assert.equal(doc.filas[1].precio_contado, null);
    doc.exportado_en = new Date(doc.exportado_en).toISOString();
    const antes = await huella();
    assert.deepEqual(await importar(doc,false), {cambios:[],importacion_id:null,solo_revisar:false});
    assert.deepEqual(await huella(), antes);
  });

  it('preview exacta sin escrituras, aplicación total y procedencia de cada edición', async () => {
    const doc = await exportar();
    const plazos = [{meses:48,inicial:null,cuota:500},{meses:12,inicial:10000,cuota:null}];
    const originales = structuredClone(doc.filas);
    Object.assign(doc.filas[0], {estado:'separado',area_m2:130.81,precio_contado:null,nota:'muestra',planes:plazos});
    Object.assign(doc.filas[1], {precio_contado:0,planes:[]});
    const antes = await huella();
    const previa = await valor('select public.importar_lotes($1)', [JSON.stringify(doc)]);
    assert.equal(previa.solo_revisar, true);
    assert.equal(previa.importacion_id, null);
    assert.deepEqual(await huella(), antes);
    for (const [i,c] of previa.cambios.entries()) {
      const {fila,codigo,revision_vista,...anterior} = originales[i];
      const {fila: _f,codigo: _c,revision_vista: _r,...nuevo} = doc.filas[i];
      nuevo.planes = [...nuevo.planes].sort((a,b) => a.meses-b.meses);
      assert.deepEqual(c, {fila,codigo,anterior,nuevo,conflicto:false});
    }
    assert.equal(previa.cambios.length, 2);
    const aplicado = await importar(doc,false);
    assert.deepEqual(aplicado.cambios, previa.cambios);
    const [imp] = await rows('select * from public.importaciones');
    assert.deepEqual([imp.id,imp.usuario,imp.filas,imp.cambios], [aplicado.importacion_id,A,2,2]);
    const historial = await rows('select * from public.historial_cambios order by codigo');
    assert.equal(historial.length, 2);
    for (const [i,h] of historial.entries()) {
      assert.deepEqual([h.origen,h.importacion_id,h.usuario,h.codigo,h.anterior,h.nuevo],
        ['importacion',imp.id,A,previa.cambios[i].codigo,previa.cambios[i].anterior,previa.cambios[i].nuevo]);
    }
    assert.deepEqual((await importar(doc,false)).cambios, []);
    await precioPanel();
    assert.equal(await valor("select origen from public.historial_cambios order by id desc limit 1"), 'panel');
  });

  it('valida de nuevo la fila 14 y revierte todo el archivo si una fila falla', async () => {
    const doc = await exportar();
    doc.filas[0].estado = 'vendido';
    doc.filas[1].fila = 14;
    const antes = await huella();
    const plan = {meses:12, inicial:null, cuota:null};
    for (const invalido of [
      {estado:null},{estado:'Vendido'},{area_m2:null},{area_m2:0},{area_m2:'130'},{area_m2:120.005},
      {precio_contado:-1},{precio_contado:'50000'},{precio_contado:0.001},{nota:4},{codigo:'S1-A-999'},
      {planes:null},{planes:[null]},{planes:[plan,plan]},{planes:[{...plan,meses:'12'}]},
      {planes:[{...plan,meses:18}]},{planes:[{...plan,inicial:-1}]},{planes:[{...plan,cuota:50.005}]},
      {planes:[{...plan,inicial:'0'}]},{planes:[{meses:12,cuota:0}]},{planes:[{...plan,otro:1}]},
      {extra:'borrar'},{nota:undefined}
    ]) {
      const archivo = structuredClone(doc);
      Object.assign(archivo.filas[1], invalido);
      await errorSQL(() => importar(archivo,false), /Fila 14/);
    }
    for (const repetido of [{codigo:'S1-A-1'},{fila:2}]) {
      const archivo = structuredClone(doc);
      Object.assign(archivo.filas[1], repetido);
      await errorSQL(() => importar(archivo,false), /repetido/);
    }
    assert.deepEqual(await huella(), antes);
  });

  it('rechaza cabeceras inválidas, una marca ajena y filas sin identificador de origen', async () => {
    const doc = await exportar();
    await rol('authenticated',B);
    // B todavía no ha emitido ninguna marca. La marca auténtica de A pertenece a otro proyecto.
    await errorSQL(() => importar({...doc, proyecto:'muestra-dos'}), /exportación/);
    await rol('authenticated',A);
    for (const d of [null,[],{...doc,exportado_en:undefined},{...doc,x:1},{...doc,filas:null},
      {...doc,filas:[]},{...doc,exportado_en:'2026-12-09'},{...doc,exportado_en:7},
      {...doc,filas:[{...doc.filas[0],fila:1.2}]},{...doc,filas:[{...doc.filas[0],fila:'2'}]}])
      await errorSQL(() => importar(d,false), /inválid|lista|sin filas|fecha ISO|número de fila/i);
    await errorSQL(() => importar(doc,null), /Cabecera/);
  });

  it('un cambio entre preview y confirmación impide pisar el lote y revierte las demás filas', async () => {
    const doc = await exportar();
    doc.filas[0].estado = 'separado';
    doc.filas[1].estado = 'vendido';
    assert.ok((await importar(doc)).cambios.every(c => !c.conflicto));
    await precioPanel();
    const intermedia = await huella();
    const previa = await importar(doc);
    assert.deepEqual(previa.cambios.map(c => c.conflicto), [true,false]);
    await errorSQL(() => importar(doc,false), /Fila 2: conflicto en S1-A-1/);
    assert.deepEqual(await huella(), intermedia);
    doc.filas[0] = (await exportar()).filas[0];
    assert.deepEqual((await importar(doc,false)).cambios.map(c => c.codigo), ['S1-A-2']);
  });

  it('una importación posterior también produce conflicto; la nueva descarga permite resolverlo', async () => {
    const t1 = await exportar();
    const t2 = await exportar();
    assert.notEqual(t1.exportado_en,t2.exportado_en);
    t2.filas[0].nota = 'cambio de ejemplo';
    await importar(t2,false);
    t1.filas[0].estado = 'vendido';
    await errorSQL(() => importar(t1,false), /conflicto/);
    const t3 = await exportar();
    t3.filas[0].estado = 'vendido';
    assert.equal((await importar(t3,false)).cambios.length, 1);
  });

  it('sin fecha admite la primera carga y evita sobrescribir un lote ya editado', async () => {
    const doc = await exportar();
    doc.exportado_en = null;
    doc.filas[0].estado = 'separado';
    assert.equal((await importar(doc,false)).cambios.length, 1);
    assert.deepEqual((await importar(doc,false)).cambios, []);
    doc.filas[0].estado = 'vendido';
    assert.equal((await importar(doc)).cambios[0].conflicto, true);
    await errorSQL(() => importar(doc,false), /conflicto/);
  });

  it('el Worker solo puede leer la proyección pública y distingue vacío de inexistente', async () => {
    await rol('propietario');
    await db.exec("insert into public.proyectos values ('vacio','Ejemplo vacío')");
    await rol('publicador');
    for (const tabla of tablas) await errorSQL(() => db.exec('select * from public.' + tabla), /permission denied/);
    await errorSQL(() => exportar(), /permission denied/);
    await errorSQL(() => importar({}), /permission denied/);
    const publico = await mapa(proyecto);
    assert.ok(Number.isSafeInteger(publico.revision) && publico.revision > 0);
    assert.match(publico.publicado_en, /^\d{4}-.*T.*Z$/);
    assert.deepEqual(publico, {v:2,proyecto,revision:publico.revision,publicado_en:publico.publicado_en,
      sectores:['S1'],campos,lotes:{'S1-A-1':['disponible',120.25,50000,[]],'S1-A-2':['disponible',140,null,[]]}});
    assert.deepEqual(await mapa(proyecto), publico);
    for (const p of ['muestra-dos','vacio']) {
      assert.deepEqual((await mapa(p)).sectores, []);
      assert.deepEqual((await mapa(p)).lotes, {});
    }
    assert.equal(await mapa('desconocido'), null);
  });

  it('v2 aplica la matriz por estado y la aprobación por sector en cada revisión', async () => {
    await errorSQL(() => db.exec('update public.sectores set aprobado=true'), /permission denied/);
    await errorSQL(() => db.exec('update public.proyectos set campos=campos'), /permission denied/);
    await rol('propietario', A);
    for (const disponible of [['estado','nota'],['planes'],['estado','estado'],['estado',null],{}])
      await errorSQL(() => db.query('update public.proyectos set campos=$1 where proyecto=$2',
        [JSON.stringify({...campos,disponible}), proyecto]), /check/i);
    await db.exec(`
      insert into public.sectores(proyecto,sector) values ('muestra-uno','S2');
      insert into public.lotes(proyecto,sector,manzana,lote,estado,area_m2,precio_contado,planes,nota)
      values ('muestra-uno','S2','B','1','disponible',150,70000,'[]','sector pendiente'),
        ('muestra-uno','S1','A','3','vendido',150,80000,'[{"meses":12,"inicial":0,"cuota":200}]','nota privada');
      update public.lotes set estado='separado', precio_contado=90000 where proyecto='muestra-uno' and lote='2';
    `);
    await rol('authenticated',A);
    await guardar({precio_contado:0,planes:[{meses:24,inicial:null,cuota:100},{meses:12,inicial:0,cuota:null}]},0);
    await rol('publicador');
    const visible = await mapa(proyecto);
    assert.deepEqual(visible.sectores,['S1']);
    assert.deepEqual(visible.lotes,{
      'S1-A-1':['disponible',120.25,0,[[12,0,null],[24,null,100]]],
      'S1-A-2':['separado',140,null,null],
      'S1-A-3':['vendido',null,null,null],
    });
    await rol('propietario');
    await db.query('update public.proyectos set campos=$1 where proyecto=$2',
      [JSON.stringify({...campos,disponible:['estado']}),proyecto]);
    const restringido = await mapa(proyecto);
    assert.ok(restringido.revision > visible.revision);
    assert.deepEqual(restringido.lotes['S1-A-1'],['disponible',null,null,null]);
    await db.query('update public.sectores set aprobado=false where proyecto=$1',[proyecto]);
    const retirado = await mapa(proyecto);
    assert.ok(retirado.revision > restringido.revision);
    assert.deepEqual(retirado.sectores,[]);
    assert.deepEqual(retirado.lotes,{});
    await rol('publicador');
    assert.deepEqual(await valor('select public.mapa_publico($1,true)',[proyecto]),{revision:retirado.revision});
  });

  it('al cambiar un plano, comprueba códigos en ambos sentidos para GeoJSON y SVG', async () => {
    const base = fileURLToPath(new URL('../.tmp/',import.meta.url));
    await mkdir(base,{recursive:true});
    const dir = await mkdtemp(base + 'plano-');
    try {
      const archivo = dir + '/catalogo.json';
      await writeFile(archivo,JSON.stringify(await exportar()));
      const geo = ids => JSON.stringify({type:'FeatureCollection',proyecto,sector:'S1',features:ids.map(id =>
        ({type:'Feature',id,geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[0,1],[0,0]]]}}))});
      const svg = ids => '<svg xmlns="http://www.w3.org/2000/svg" data-proyecto="muestra-uno" data-sector="S1">' +
        '<g id="lotes">' + ids.map(id => '<path id="' + id + '" d="M0 0h1v1z"/>').join('') + '</g></svg>';
      for (const [tipo,crear] of [['geojson',geo],['svg',svg]]) {
        const plano = dir + '/sector.' + tipo;
        const args = [fileURLToPath(new URL('../planos/verificar_plano.py', import.meta.url)),archivo,'S1',plano];
        await writeFile(plano,crear(['S1-A-2','S1-A-1']));
        function verificar() {
          const salida = dir + '/resultado.txt';
          const fd = openSync(salida,'w');
          try {
            const r = spawnSync('python3',args,{stdio:['ignore',fd,fd]});
            if (r.error) throw r.error;
            return {status:r.status, texto:readFileSync(salida,'utf8')};
          } finally { closeSync(fd); }
        }
        const valido = verificar();
        assert.equal(valido.status,0);
        assert.match(valido.texto, /2 polígonos/);
        for (const [ids,errores] of [[['S1-A-1','S1-A-3'],[/Polígono sin fila: S1-A-3/,/Fila sin polígono: S1-A-2/]],
          [['S1-A-1','S1-A-1'],[/repetido/]]]) {
          await writeFile(plano,crear(ids));
          const r = verificar();
          assert.equal(r.status,1);
          for (const error of errores) assert.match(r.texto,error);
        }
      }
    } finally { await rm(dir,{force:true,recursive:true}); }
  });

  it('mide el mapa público y prueba exportación y preview con siete sectores de 630 lotes', async () => {
    await rol('propietario');
    await db.exec(`
      insert into public.proyectos values ('volumen','Ejemplo de volumen');
      insert into public.sectores select 'volumen','S'||s,true from generate_series(1,7) s;
      insert into public.lotes(proyecto,sector,manzana,lote,estado,area_m2,precio_contado,nota,planes)
      select 'volumen','S'||s,chr(65 + (n-1)/30),((n-1)%30+1)::text,
        (array['disponible','separado','vendido'])[(s+n)%3+1]::public.estado_lote,
        120 + ((n*31+s*113)%15000)::numeric/100,
        case when n%10<>0 then 50000 + ((s+n)%7)*5000 end,'muestra interna',
        (select jsonb_agg(jsonb_build_object('meses',m,'inicial',5000*((s+n)%7),
          'cuota',100*(1+(s*n+m)%30))) from unnest(array[12,24,36,48]) m)
      from generate_series(1,7) s cross join generate_series(1,630) n;
    `);
    await db.query("update public.proyectos set campos=$1 where proyecto='volumen'",[JSON.stringify(campos)]);
    await db.query("insert into public.editores_proyecto values ($1,'volumen')", [A]);
    // Un instante fijo permite reproducir también los bytes comprimidos del encabezado.
    await db.exec("update public.proyectos set publicado_en='2026-12-09T15:00:00Z' where proyecto='volumen'");
    await rol('publicador');
    const mapa = await valor("select public.mapa_publico('volumen')");
    assert.equal(Object.keys(mapa.lotes).length,4410);
    assert.equal(Object.hasOwn(mapa.lotes, 'S7-U-30'),true);
    assert.equal(mapa.lotes['S7-U-30'][2],null);
    const cuerpo = Buffer.from(JSON.stringify(mapa));
    assert.equal(mapa.sectores.length,7);
    assert.ok(Object.values(mapa.lotes).some(t => t[3]?.length === 4));
    assert.ok(gzipSync(cuerpo,{level:6}).length <= 80000);
    console.log('4.410 lotes · JSON compacto UTF-8: %d bytes · gzip nivel 6: %d bytes',
      cuerpo.length, gzipSync(cuerpo,{level:6}).length);
    await rol('authenticated', A);
    const doc = await exportar('volumen');
    assert.equal(doc.filas.length,4410);
    assert.deepEqual((await importar(doc)).cambios, []);
    for (const f of doc.filas) f.nota = null;
    const aplicado = await importar(doc,false);
    assert.equal(aplicado.cambios.length,4410);
    assert.equal(await valor('select count(*) from public.historial_cambios where importacion_id=$1',
      [aplicado.importacion_id]),4410);
  });
});
