-- Añadido de la demo (pieza admin, 9-dic): imágenes subidas desde el panel y visitas agendadas.
-- Se aplica DESPUÉS de db/esquema.sql y como su mismo propietario (en Supabase, el editor SQL).
-- No cambia nada de esquema.sql: usa sus roles, mapa_privado.exigir_editor y la tabla de editores.
begin;

-- ---------------------------------------------------------------- imágenes
create sequence mapa_privado.revision_medios as bigint maxvalue 9007199254740991 cache 1;

create table public.medios (
  id bigint generated always as identity primary key,
  proyecto text not null references public.proyectos,
  destino text not null check (destino in ('proyecto', 'lote', 'lugar')),
  clave text check (clave ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and char_length(clave) <= 40),
  -- Solo archivos WebP del bucket público `medios`, dentro de la carpeta del proyecto (nada externo).
  url text not null check (char_length(url) <= 500),
  titulo text not null default '' check (char_length(titulo) <= 120),
  ancho integer check (ancho between 1 and 10000),
  alto integer check (alto between 1 and 10000),
  usuario uuid not null,
  creado_en timestamptz not null default clock_timestamp(),
  check ((destino = 'proyecto') = (clave is null)),
  check (url ~ ('^(https://[a-z0-9.-]+(:[0-9]+)?)?(/[a-z0-9-]+)*/storage/v1/object/public/medios/'
    || proyecto || '/[A-Za-z0-9._-]+[.]webp$'))
);
create index medios_por_proyecto on public.medios(proyecto, destino, clave, id);

-- Revisión de las imágenes de cada proyecto: sube en cada alta o baja (la web la usa para su ETag y su gancho).
create table mapa_privado.medios_revision (
  proyecto text primary key references public.proyectos,
  revision bigint not null
);

create function mapa_privado.avanzar_medios() returns trigger language plpgsql
set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into mapa_privado.medios_revision
      select proyecto, nextval('mapa_privado.revision_medios') from (select distinct proyecto from siguientes) s
      on conflict (proyecto) do update set revision = excluded.revision;
  else
    insert into mapa_privado.medios_revision
      select proyecto, nextval('mapa_privado.revision_medios') from (select distinct proyecto from anteriores) s
      on conflict (proyecto) do update set revision = excluded.revision;
  end if;
  return null;
end $$;
create trigger medios_alta after insert on public.medios referencing new table as siguientes
  for each statement execute function mapa_privado.avanzar_medios();
create trigger medios_baja after delete on public.medios referencing old table as anteriores
  for each statement execute function mapa_privado.avanzar_medios();

create function public.registrar_medio(p_proyecto text, p_destino text, p_clave text, p_url text,
  p_titulo text default '', p_ancho integer default null, p_alto integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  nuevo public.medios;
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  if p_destino = 'lote' and not exists (select 1 from public.lotes where proyecto = p_proyecto and codigo = p_clave) then
    raise exception 'El lote % no existe en el proyecto', p_clave using errcode = '22023';
  end if;
  if p_destino = 'lugar' and (p_clave is null or p_clave !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'Indique el lugar (por ejemplo, plaza)' using errcode = '22023';
  end if;
  insert into public.medios (proyecto, destino, clave, url, titulo, ancho, alto, usuario)
    values (p_proyecto, p_destino, case when p_destino = 'proyecto' then null else p_clave end, p_url,
      coalesce(btrim(p_titulo), ''), p_ancho, p_alto, auth.uid())
    returning * into nuevo;
  return to_jsonb(nuevo) - 'usuario';
end $$;

create function public.quitar_medio(p_proyecto text, p_id bigint) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  delete from public.medios where proyecto = p_proyecto and id = p_id;
  return found;
end $$;

-- Lo que publica el Worker en KV `medios:<proyecto>` (y lo que lee el adaptador local). NULL = proyecto desconocido.
create function public.medios_publicos(p_proyecto text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select jsonb_build_object('v', 1, 'revision', coalesce(r.revision, 0),
    'proyecto', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
        'ancho', m.ancho, 'alto', m.alto)) order by m.id desc)
      from public.medios m where m.proyecto = p.proyecto and m.destino = 'proyecto'), '[]'),
    'lotes', coalesce((select jsonb_object_agg(x.clave, x.lista) from (
        select m.clave, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
          'ancho', m.ancho, 'alto', m.alto)) order by m.id desc) as lista
        from public.medios m where m.proyecto = p.proyecto and m.destino = 'lote' group by m.clave) x), '{}'),
    'lugares', coalesce((select jsonb_object_agg(x.clave, x.medio) from (
        select distinct on (m.clave) m.clave, jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
          'ancho', m.ancho, 'alto', m.alto)) as medio
        from public.medios m where m.proyecto = p.proyecto and m.destino = 'lugar' order by m.clave, m.id desc) x), '{}'))
  from public.proyectos p left join mapa_privado.medios_revision r using (proyecto)
  where p.proyecto = p_proyecto;
$$;

-- ---------------------------------------------------------------- visitas
create table public.visitas (
  id bigint generated always as identity primary key,
  proyecto text not null references public.proyectos,
  lote text check (lote ~ '^[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$'),
  nombre text not null check (char_length(nombre) between 2 and 120),
  contacto text not null check (char_length(contacto) between 5 and 160),
  fecha date not null,
  mensaje text not null default '' check (char_length(mensaje) <= 1000),
  creado_en timestamptz not null default clock_timestamp()
);
create index visitas_por_proyecto on public.visitas(proyecto, fecha, id);

-- Pública (rol anon): la llama la Function de /api/visitas. Datos personales: solo los leen los editores.
create function public.agendar_visita(p_proyecto text, p_lote text, p_nombre text, p_contacto text,
  p_fecha date, p_mensaje text default '')
returns bigint language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  numero bigint;
begin
  if not exists (select 1 from public.proyectos where proyecto = p_proyecto) then
    raise exception 'El proyecto no existe' using errcode = '22023';
  end if;
  if p_lote is not null and not exists (select 1 from public.lotes l join public.sectores s using (proyecto, sector)
      where l.proyecto = p_proyecto and l.codigo = p_lote and s.aprobado) then
    raise exception 'El lote % no existe en el proyecto', p_lote using errcode = '22023';
  end if;
  -- Margen de un día por las zonas horarias; el borde ya exige "desde hoy en Lima".
  if p_fecha is null or p_fecha < current_date - 1 or p_fecha > current_date + 366 then
    raise exception 'Elija una fecha desde hoy y dentro del próximo año' using errcode = '22023';
  end if;
  begin
    insert into public.visitas (proyecto, lote, nombre, contacto, fecha, mensaje)
      values (p_proyecto, p_lote, btrim(p_nombre), btrim(p_contacto), p_fecha, coalesce(btrim(p_mensaje), ''))
      returning id into numero;
  exception when check_violation then
    raise exception 'Revise el nombre, el contacto y el mensaje' using errcode = '22023';
  end;
  return numero;
end $$;

-- ---------------------------------------------------------------- permisos (como en esquema.sql)
alter table public.medios enable row level security;
alter table public.visitas enable row level security;
alter table mapa_privado.medios_revision enable row level security;
revoke all on public.medios, public.visitas, mapa_privado.medios_revision
  from public, anon, authenticated, service_role, publicador;
revoke all on sequence mapa_privado.revision_medios, public.medios_id_seq, public.visitas_id_seq
  from public, anon, authenticated, service_role, publicador;
grant select on public.medios, public.visitas to authenticated;
do $$
declare
  tabla text;
begin
  foreach tabla in array array['medios', 'visitas'] loop
    execute format('create policy lectura_equipo on public.%I for select to authenticated using (%s)', tabla,
      'proyecto in (select e.proyecto from public.editores_proyecto e where e.usuario = (select auth.uid()))');
  end loop;
end $$;

revoke all on function mapa_privado.avanzar_medios() from public, anon, authenticated, service_role, publicador;
revoke all on function public.registrar_medio(text, text, text, text, text, integer, integer),
  public.quitar_medio(text, bigint), public.medios_publicos(text),
  public.agendar_visita(text, text, text, text, date, text)
  from public, anon, authenticated, service_role, publicador;
grant execute on function public.registrar_medio(text, text, text, text, text, integer, integer),
  public.quitar_medio(text, bigint) to authenticated;
grant execute on function public.agendar_visita(text, text, text, text, date, text) to anon, authenticated;
grant execute on function public.medios_publicos(text) to publicador;
commit;
