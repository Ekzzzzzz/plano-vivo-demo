-- Migración inicial. Ejecutar entera como propietario de la migración en Supabase.
begin;
create schema mapa_privado;
revoke all on schema mapa_privado from public, anon, authenticated, service_role;

create role publicador login noinherit;
grant usage on schema public to publicador;

create type public.estado_lote as enum ('disponible', 'separado', 'vendido');
create domain public.decimal_lote as numeric
  check (value >= 0 and value <= 9999999999999.99 and value = trunc(value, 2));

create function mapa_privado.planes_validos(planes jsonb) returns boolean
language plpgsql immutable strict set search_path = pg_catalog, pg_temp as $$
declare
  plan jsonb;
  campo text;
  plazos integer[] := '{}';
  plazo integer;
begin
  if jsonb_typeof(planes) <> 'array' then return false; end if;
  if jsonb_array_length(planes) > 4 then return false; end if;
  for plan in select value from jsonb_array_elements(planes) loop
    if jsonb_typeof(plan) <> 'object'
       or not (plan ?& array['meses','inicial','cuota'])
       or plan - array['meses','inicial','cuota'] <> '{}'
       or jsonb_typeof(plan->'meses') <> 'number'
       or plan->'meses' not in ('12'::jsonb,'24'::jsonb,'36'::jsonb,'48'::jsonb)
    then return false; end if;
    if plan->'inicial' = 'null' and plan->'cuota' = 'null' then return false; end if;
    plazo := (plan->>'meses')::numeric::integer;
    if plazo = any(plazos) then return false; end if;
    plazos := array_append(plazos, plazo);
    foreach campo in array array['inicial','cuota'] loop
      if jsonb_typeof(plan->campo) not in ('number','null') then return false; end if;
      if (plan->>campo)::numeric not between 0 and 9999999999999.99
         or (plan->>campo)::numeric <> trunc((plan->>campo)::numeric, 2)
      then return false; end if;
    end loop;
  end loop;
  return true;
end $$;

create function mapa_privado.ordenar_planes(planes jsonb) returns jsonb
language sql immutable strict set search_path = pg_catalog, pg_temp as $$
  -- Además quita los ceros de escala (130.000… pasa a 130): nadie infla el JSON público.
  select coalesce(jsonb_agg(jsonb_build_object('meses', (value->>'meses')::numeric::integer,
      'inicial', trim_scale((value->>'inicial')::numeric), 'cuota', trim_scale((value->>'cuota')::numeric))
    order by (value->>'meses')::numeric), '[]')
  from jsonb_array_elements(planes);
$$;

-- La lista positiva impide que una configuración errónea habilite campos internos.
create function mapa_privado.campos_validos(matriz jsonb) returns boolean
language plpgsql immutable strict set search_path = pg_catalog, pg_temp as $$
declare
  estado text;
  lista jsonb;
  estados constant text[] := array['disponible','separado','vendido'];
begin
  if jsonb_typeof(matriz) <> 'object' or not (matriz ?& estados) or matriz - estados <> '{}' then
    return false;
  end if;
  foreach estado in array estados loop
    lista := matriz->estado;
    if jsonb_typeof(lista) <> 'array' or not (lista ? 'estado') then return false; end if;
    if exists (select 1 from jsonb_array_elements_text(lista) campo
               group by campo having campo is null or campo not in ('estado','area_m2','precio_contado','planes')
                 or count(*) > 1) then return false; end if;
  end loop;
  return true;
end $$;

-- Una sola secuencia para todos los proyectos: la revisión pública nunca baja, ni al borrar y
-- volver a crear un proyecto (el Worker publica solo si sube).
create sequence mapa_privado.revision_proyecto as bigint maxvalue 9007199254740991 cache 1;
create table public.proyectos (
  proyecto text primary key check (proyecto ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  nombre text not null check (btrim(nombre) <> ''),
  campos jsonb not null default '{"disponible":["estado"],"separado":["estado"],"vendido":["estado"]}'
    check (mapa_privado.campos_validos(campos)),
  revision bigint not null default nextval('mapa_privado.revision_proyecto')
    check (revision between 0 and 9007199254740991),
  publicado_en timestamptz not null default clock_timestamp()
);
create table public.sectores (
  proyecto text not null references public.proyectos,
  sector text not null check (sector ~ '^[A-Z0-9]+$'),
  aprobado boolean not null default false,
  primary key (proyecto, sector)
);
create table public.editores_proyecto (
  usuario uuid not null references auth.users(id) on delete cascade,
  proyecto text not null references public.proyectos,
  primary key (usuario, proyecto)
);
create table public.importaciones (
  id bigint generated always as identity primary key,
  proyecto text not null references public.proyectos,
  usuario uuid not null,
  creado_en timestamptz not null default clock_timestamp(),
  exportado_en timestamptz,
  filas integer not null check (filas > 0),
  cambios integer not null check (cambios between 1 and filas),
  unique (proyecto, id)
);

create sequence mapa_privado.revision_lote as bigint maxvalue 9007199254740991 cache 1;
create table public.lotes (
  proyecto text not null,
  sector text not null,
  manzana text not null check (manzana ~ '^[A-Z0-9]+$'),
  lote text not null check (lote ~ '^[A-Z0-9]+$'),
  codigo text generated always as (sector || '-' || manzana || '-' || lote) stored,
  estado public.estado_lote not null default 'disponible',
  area_m2 public.decimal_lote not null check (area_m2 > 0),
  precio_contado public.decimal_lote,
  planes jsonb not null default '[]' check (mapa_privado.planes_validos(planes)),
  nota text,
  revision bigint not null default 0,
  ultima_importacion bigint,
  primary key (proyecto, codigo),
  foreign key (proyecto, sector) references public.sectores,
  foreign key (proyecto, ultima_importacion) references public.importaciones(proyecto, id)
);
create table mapa_privado.exportaciones (
  proyecto text not null references public.proyectos,
  exportado_en timestamptz not null,
  revisiones jsonb not null,
  primary key (proyecto, exportado_en)
);
create table public.historial_cambios (
  id bigint generated always as identity primary key,
  proyecto text not null,
  codigo text not null,
  anterior jsonb not null,
  nuevo jsonb not null check (anterior <> nuevo),
  usuario uuid not null,
  cambiado_en timestamptz not null default clock_timestamp(),
  importacion_id bigint,
  origen text generated always as
    (case when importacion_id is null then 'panel' else 'importacion' end) stored,
  foreign key (proyecto, codigo) references public.lotes,
  foreign key (proyecto, importacion_id) references public.importaciones(proyecto, id)
);
create index historial_por_lote on public.historial_cambios(proyecto, codigo, id);
create index historial_por_importacion on public.historial_cambios(proyecto, importacion_id)
  where importacion_id is not null;

create function mapa_privado.comercial(l public.lotes) returns jsonb
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('estado', l.estado, 'area_m2', l.area_m2,
    'precio_contado', l.precio_contado, 'planes', l.planes, 'nota', l.nota);
$$;

create function mapa_privado.normalizar_nota(nota text) returns text
language sql immutable strict set search_path = pg_catalog, pg_temp as $$
  select case when btrim(nota, E' \t\r\n') <> '' then
    replace(replace(nota, E'\r\n', E'\n'), E'\r', E'\n') end;
$$;

create function mapa_privado.auditar_lote() returns trigger language plpgsql
security definer set search_path = pg_catalog, pg_temp as $$
declare
  anterior jsonb;
  nuevo jsonb;
begin
  -- También normaliza el orden de las cuotas al cargar el catálogo.
  if not mapa_privado.planes_validos(new.planes) then
    raise exception 'planes inválidos';
  end if;
  new.nota := mapa_privado.normalizar_nota(new.nota);
  new.planes := mapa_privado.ordenar_planes(new.planes);
  new.area_m2 := trim_scale(new.area_m2);
  new.precio_contado := trim_scale(new.precio_contado);
  if tg_op = 'INSERT' then return new; end if;
  anterior := mapa_privado.comercial(old);
  nuevo := mapa_privado.comercial(new);
  if anterior = nuevo then return new; end if;
  -- Solo el importador tiene permiso para asignar un nuevo ID de importación.
  if new.ultima_importacion is not distinct from old.ultima_importacion then
    new.ultima_importacion := null;
  end if;
  if auth.uid() is null then
    raise exception 'Indique quién hace el cambio: fuera del panel, fije request.jwt.claims con su usuario (ver db/operacion.md)';
  end if;
  new.revision := nextval('mapa_privado.revision_lote');
  insert into public.historial_cambios(proyecto, codigo, anterior, nuevo, usuario, importacion_id)
    values (old.proyecto, old.codigo, anterior, nuevo, auth.uid(), new.ultima_importacion);
  return new;
end $$;
create trigger auditar before insert or update on public.lotes
  for each row execute function mapa_privado.auditar_lote();

create function mapa_privado.historial_inmutable() returns trigger language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  raise exception 'El historial es inmutable';
end $$;
create trigger proteger_historial before update or delete or truncate on public.historial_cambios
  for each statement execute function mapa_privado.historial_inmutable();

-- Un solo incremento por proyecto y sentencia, incluso en una importación masiva.
-- UPDATE toma el bloqueo de la fila de proyectos hasta el commit. Dos transacciones
-- sobre lotes distintos tampoco pueden publicar contenidos distintos con la misma revisión.
create function mapa_privado.avanzar_proyectos() returns trigger language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    update public.proyectos set revision = revision + 1 where proyecto in
      (select proyecto from anteriores union select proyecto from siguientes);
  elsif tg_op = 'INSERT' then
    update public.proyectos set revision = revision + 1 where proyecto in (select proyecto from siguientes);
  else
    update public.proyectos set revision = revision + 1 where proyecto in (select proyecto from anteriores);
  end if;
  return null;
end $$;
do $$
declare
  tabla text;
begin
  foreach tabla in array array['lotes','sectores'] loop
    execute format('create trigger avance_alta after insert on public.%I referencing new table as siguientes
      for each statement execute function mapa_privado.avanzar_proyectos()', tabla);
    execute format('create trigger avance_edicion after update on public.%I referencing old table as anteriores
      new table as siguientes for each statement execute function mapa_privado.avanzar_proyectos()', tabla);
    execute format('create trigger avance_baja after delete on public.%I referencing old table as anteriores
      for each statement execute function mapa_privado.avanzar_proyectos()', tabla);
  end loop;
end $$;
create function mapa_privado.fechar_revision() returns trigger language plpgsql
set search_path = pg_catalog, pg_temp as $$
declare
  siguiente bigint := nextval('mapa_privado.revision_proyecto');
begin
  -- Tras restaurar un respaldo, la secuencia puede ir por detrás de la revisión guardada: se adelanta.
  if siguiente <= old.revision then
    siguiente := old.revision + 1;
    perform setval('mapa_privado.revision_proyecto', siguiente);
  end if;
  new.revision := siguiente;
  new.publicado_en := clock_timestamp();
  return new;
end $$;
create trigger fechar_revision before update on public.proyectos for each row
  when (old.revision <> new.revision or old.campos <> new.campos)
  execute function mapa_privado.fechar_revision();

alter table public.proyectos enable row level security;
alter table public.sectores enable row level security;
alter table public.editores_proyecto enable row level security;
alter table public.lotes enable row level security;
alter table public.historial_cambios enable row level security;
alter table public.importaciones enable row level security;
alter table mapa_privado.exportaciones enable row level security;

-- Supabase puede conceder privilegios por defecto a los roles de su API.
revoke all on public.proyectos, public.sectores, public.editores_proyecto, public.lotes,
  public.historial_cambios, public.importaciones, mapa_privado.exportaciones
  from public, anon, authenticated, service_role, publicador;
revoke all on sequence public.historial_cambios_id_seq, public.importaciones_id_seq,
  mapa_privado.revision_lote, mapa_privado.revision_proyecto from public, anon, authenticated, service_role, publicador;
grant select on public.proyectos, public.sectores, public.editores_proyecto, public.lotes,
  public.historial_cambios, public.importaciones to authenticated;
create policy mi_membresia on public.editores_proyecto for select to authenticated
  using (usuario = (select auth.uid()));

do $$
declare
  tabla text;
  condicion constant text :=
    'proyecto in (select e.proyecto from public.editores_proyecto e where e.usuario = (select auth.uid()))';
begin
  foreach tabla in array array['proyectos','sectores','lotes','historial_cambios','importaciones'] loop
    execute format('create policy lectura_equipo on public.%I for select to authenticated using (%s)',
      tabla, condicion);
  end loop;
end $$;

create function mapa_privado.exigir_editor(p_proyecto text) returns void language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from public.editores_proyecto
    where proyecto = p_proyecto and usuario = (select auth.uid()) for share;
  if not found then
    raise exception 'Sin acceso al proyecto' using errcode = '42501';
  end if;
end $$;

create function public.exportar_lotes(p_proyecto text) returns json language plpgsql
security definer set search_path = pg_catalog, pg_temp set timezone = 'UTC' as $$
declare
  marca timestamptz;
  revisiones jsonb;
  filas json;
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  -- Serializa la emisión de marcas por proyecto y conserva milisegundos para Excel/JS.
  perform 1 from public.proyectos where proyecto = p_proyecto for no key update;
  with catalogo as materialized (
    select l.* from public.lotes l where proyecto = p_proyecto
    order by codigo collate "C"
  ), numerado as (
    select c.*, row_number() over (order by codigo collate "C") + 1 as fila from catalogo c
  )
  select coalesce(jsonb_object_agg(codigo, revision), '{}'), coalesce(json_agg(json_build_object(
    'fila', fila, 'codigo', codigo, 'estado', estado, 'area_m2', area_m2,
    'precio_contado', precio_contado, 'planes', planes, 'nota', nota, 'revision_vista', revision
  ) order by fila), '[]'::json) into revisiones, filas from numerado;
  select greatest(date_trunc('milliseconds', clock_timestamp()),
    max(exportado_en) + interval '1 millisecond') into marca
    from mapa_privado.exportaciones where proyecto = p_proyecto;
  insert into mapa_privado.exportaciones values (p_proyecto, marca, revisiones);
  return json_build_object('proyecto', p_proyecto, 'exportado_en', marca, 'filas', filas);
end $$;

create function mapa_privado.validar_fila(f jsonb) returns void language plpgsql
set search_path = pg_catalog, pg_temp as $$
declare
  campos constant text[] := array['fila','codigo','estado','area_m2','precio_contado','planes','nota'];
  n numeric;
  campo text;
begin
  if jsonb_typeof(f) <> 'object' or jsonb_typeof(f->'fila') is distinct from 'number' then
    raise exception 'Cada registro requiere un número de fila';
  end if;
  n := (f->>'fila')::numeric;
  if n < 1 or n > 2147483647 or n <> trunc(n) then raise exception 'Número de fila inválido: %', n; end if;
  if not (f ?& campos) or f - campos - array['reemplazar_planes','revision_vista'] <> '{}'
     or (f ? 'reemplazar_planes' and jsonb_typeof(f->'reemplazar_planes') <> 'boolean') then raise exception 'Fila %: columnas incorrectas', n; end if;
  if f ? 'revision_vista' and (jsonb_typeof(f->'revision_vista') <> 'number'
     or (f->>'revision_vista') !~ '^(0|[1-9][0-9]{0,15})$') then
    raise exception 'Fila %: revisión vista inválida', n;
  end if;
  if jsonb_typeof(f->'codigo') <> 'string' or f->>'codigo' !~ '^[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$'
    then raise exception 'Fila %: código inválido', n; end if;
  if jsonb_typeof(f->'estado') <> 'string' or f->>'estado' not in ('disponible','separado','vendido')
    then raise exception 'Fila %: estado inválido', n; end if;
  foreach campo in array array['area_m2','precio_contado'] loop
    if campo = 'precio_contado' and f->campo = 'null'::jsonb then continue; end if;
    if jsonb_typeof(f->campo) <> 'number' then raise exception 'Fila %: % requiere un número', n, campo; end if;
    if (f->>campo)::numeric not between 0 and 9999999999999.99 or (f->>campo)::numeric <> trunc((f->>campo)::numeric, 2)
       or (campo = 'area_m2' and (f->>campo)::numeric = 0)
    then raise exception 'Fila %: % fuera de rango o con más de dos decimales', n, campo; end if;
  end loop;
  if not mapa_privado.planes_validos(f->'planes') then raise exception 'Fila %: planes inválidos', n; end if;
  if jsonb_typeof(f->'nota') not in ('null','string') then raise exception 'Fila %: nota inválida', n; end if;
end $$;

create function public.importar_lotes(documento jsonb, solo_revisar boolean default true,
  cambios_revisados jsonb default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  p text := documento->>'proyecto';
  filas jsonb := documento->'filas';
  f jsonb;
  fila_error numeric;
  marca timestamptz;
  revisiones_base jsonb;
  cambios jsonb;
  conflicto jsonb;
  numero bigint;
begin
  if documento is null or jsonb_typeof(documento) <> 'object'
     or not (documento ?& array['proyecto','exportado_en','filas'])
     or documento - array['proyecto','exportado_en','filas'] <> '{}'
     or jsonb_typeof(documento->'proyecto') <> 'string' or solo_revisar is null
  then raise exception 'Cabecera de importación inválida'; end if;
  perform mapa_privado.exigir_editor(p);
  if jsonb_typeof(filas) <> 'array' then raise exception 'Se esperaba una lista de filas'; end if;
  if jsonb_array_length(filas) = 0 then raise exception 'Archivo sin filas'; end if;
  if documento->'exportado_en' <> 'null'::jsonb then
    if jsonb_typeof(documento->'exportado_en') <> 'string'
       or documento->>'exportado_en' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))$'
    then raise exception 'exportado_en requiere una fecha ISO con zona'; end if;
    marca := (documento->>'exportado_en')::timestamptz;
    select e.revisiones into revisiones_base from mapa_privado.exportaciones e
      where e.proyecto = p and e.exportado_en = marca;
    if not found then raise exception 'exportado_en no corresponde a una exportación del proyecto'; end if;
  end if;
  for f in select value from jsonb_array_elements(filas) loop
    perform mapa_privado.validar_fila(f);
  end loop;
  with repetidos as (
    select (value->>'fila')::numeric as fila,
      count(*) over (partition by (value->>'fila')::numeric) as por_fila,
      count(*) over (partition by value->>'codigo') as por_codigo
    from jsonb_array_elements(filas)
  )
  select min(fila) into fila_error from repetidos where por_fila > 1 or por_codigo > 1;
  if fila_error is not null then raise exception 'Fila %: código o número de fila repetido', fila_error; end if;

  -- La comparación usa exactamente las filas bloqueadas al aplicar.
  with entrada as (
    select (value->>'fila')::numeric::integer as fila, value->>'codigo' as codigo,
      value - array['fila','codigo','reemplazar_planes','revision_vista'] as datos, value->'revision_vista' as vista,
      coalesce((value->>'reemplazar_planes')::boolean, false) as reemplazar
    from jsonb_array_elements(filas)
  ), bloqueados as materialized (
    select l.* from public.lotes l join entrada e using (codigo)
    where l.proyecto = p and not solo_revisar
    order by l.codigo collate "C" for no key update of l
  ), catalogo as (
    select * from bloqueados
    union all
    select l.* from public.lotes l join entrada e using (codigo)
      where l.proyecto = p and solo_revisar
  ), comparacion as (
    select e.fila, e.codigo, l.codigo is null as falta,
      (l.revision is distinct from (case when marca is null then 0 else (revisiones_base->>e.codigo)::bigint end)
       or (marca is not null and coalesce(e.vista,'0'::jsonb) is distinct from revisiones_base->e.codigo)) as conflicto,
      e.datos || jsonb_build_object('nota', mapa_privado.normalizar_nota(e.datos->>'nota'),
        'planes', mapa_privado.ordenar_planes((e.datos->'planes') || coalesce((
          select jsonb_agg(plan) from jsonb_array_elements(l.planes) plan
          where not e.reemplazar and not exists (
            select 1 from jsonb_array_elements(e.datos->'planes') recibido where recibido->'meses' = plan->'meses')
        ), '[]'))) as nuevo,
      mapa_privado.comercial(l::public.lotes) as anterior
    from entrada e left join catalogo l using (codigo)
  )
  select min(fila) filter (where falta), coalesce(jsonb_agg(jsonb_build_object(
    'fila',fila,'codigo',codigo,'anterior',anterior,'nuevo',nuevo,'conflicto',comparacion.conflicto)
    order by fila) filter (where anterior <> nuevo), '[]')
    into fila_error, cambios from comparacion;
  if fila_error is not null then raise exception 'Fila %: lote fuera del catálogo del proyecto', fila_error; end if;
  if cambios_revisados is not null and cambios is distinct from cambios_revisados then
    raise exception 'La vista previa cambió. Revise el archivo de nuevo';
  end if;
  if not solo_revisar and jsonb_array_length(cambios) > 0 then
    select value into conflicto from jsonb_array_elements(cambios) where (value->>'conflicto')::boolean limit 1;
    if found then raise exception 'Fila %: conflicto en %, exporte de nuevo', conflicto->>'fila', conflicto->>'codigo'; end if;
    insert into public.importaciones(proyecto,usuario,exportado_en,filas,cambios)
      values (p,auth.uid(),marca,jsonb_array_length(filas),jsonb_array_length(cambios)) returning id into numero;
    update public.lotes l set estado = (c.nuevo->>'estado')::public.estado_lote,
      area_m2 = (c.nuevo->>'area_m2')::numeric, precio_contado = (c.nuevo->>'precio_contado')::numeric,
      planes = c.nuevo->'planes', nota = c.nuevo->>'nota', ultima_importacion = numero
      from jsonb_to_recordset(cambios) as c(codigo text, nuevo jsonb)
      where (l.proyecto,l.codigo) = (p,c.codigo);
  end if;
  return jsonb_build_object('solo_revisar',solo_revisar,'importacion_id',numero,'cambios',cambios);
end $$;

-- La revisión es obligatoria incluso para una edición de un solo campo.
create function public.guardar_lote(p_proyecto text, p_codigo text, p_revision bigint, p_cambios jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  vigente public.lotes;
  datos jsonb;
  conflicto boolean;
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  if p_revision is null or p_revision < 0 then raise exception 'Indique la revisión vista'; end if;
  if p_cambios is null or jsonb_typeof(p_cambios) <> 'object' or p_cambios = '{}'
     or p_cambios - array['estado','area_m2','precio_contado','planes','nota'] <> '{}'
  then raise exception 'Campos de edición inválidos'; end if;
  select * into strict vigente from public.lotes where proyecto = p_proyecto and codigo = p_codigo for no key update;
  conflicto := vigente.revision <> p_revision;
  if not conflicto then
    datos := mapa_privado.comercial(vigente) || p_cambios;
    perform mapa_privado.validar_fila(datos || jsonb_build_object('fila',1,'codigo',p_codigo));
    datos := datos || jsonb_build_object('planes', mapa_privado.ordenar_planes(datos->'planes'),
      'nota', mapa_privado.normalizar_nota(datos->>'nota'));
    if datos <> mapa_privado.comercial(vigente) then
      update public.lotes set estado = (datos->>'estado')::public.estado_lote,
        area_m2 = (datos->>'area_m2')::numeric, precio_contado = (datos->>'precio_contado')::numeric,
        planes = datos->'planes', nota = datos->>'nota', ultima_importacion = null
      where proyecto = p_proyecto and codigo = p_codigo returning * into vigente;
    end if;
  end if;
  return jsonb_build_object('conflicto', conflicto, 'vigente', mapa_privado.comercial(vigente)
    || jsonb_build_object('proyecto', p_proyecto, 'codigo', p_codigo, 'revision', vigente.revision));
end $$;

create function public.mapa_publico(p_proyecto text, solo_revision boolean default false) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case when solo_revision then jsonb_build_object('revision',p.revision) else
    jsonb_build_object('v',2,'proyecto',p.proyecto,'revision',p.revision,
      'publicado_en',to_char(p.publicado_en at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'campos',p.campos,'sectores',coalesce((
        select jsonb_agg(s.sector order by s.sector collate "C") from public.sectores s
        where s.proyecto = p.proyecto and s.aprobado), '[]'),
      'lotes',coalesce((select jsonb_object_agg(l.codigo, jsonb_build_array(l.estado,
        case when p.campos->l.estado::text ? 'area_m2' then l.area_m2 end,
        case when p.campos->l.estado::text ? 'precio_contado' then l.precio_contado end,
        case when p.campos->l.estado::text ? 'planes' then coalesce((
          select jsonb_agg(jsonb_build_array(plan->'meses',plan->'inicial',plan->'cuota') order by posicion)
          from jsonb_array_elements(l.planes) with ordinality as cuotas(plan,posicion)), '[]') end))
        from public.lotes l join public.sectores s using (proyecto,sector)
        where l.proyecto = p.proyecto and s.aprobado), '{}')) end
  from public.proyectos p where p.proyecto = p_proyecto;
$$;

revoke all on all functions in schema mapa_privado from public, anon, authenticated, service_role, publicador;
revoke all on function public.exportar_lotes(text), public.importar_lotes(jsonb,boolean,jsonb),
  public.guardar_lote(text,text,bigint,jsonb), public.mapa_publico(text,boolean)
  from public, anon, authenticated, service_role, publicador;
grant execute on function public.exportar_lotes(text), public.importar_lotes(jsonb,boolean,jsonb),
  public.guardar_lote(text,text,bigint,jsonb) to authenticated;
grant execute on function public.mapa_publico(text,boolean) to publicador;
commit;
