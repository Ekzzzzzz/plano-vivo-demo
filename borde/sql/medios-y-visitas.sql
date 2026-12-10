-- Añadido de la demo (pieza admin, 9-dic): imágenes subidas desde el panel y visitas agendadas.
-- Se aplica DESPUÉS de db/esquema.sql y como su mismo propietario (en Supabase, el editor SQL).
-- No cambia nada de esquema.sql: usa sus roles, mapa_privado.exigir_editor y la tabla de editores.
begin;

-- ---------------------------------------------------------------- imágenes
create sequence if not exists mapa_privado.revision_medios as bigint maxvalue 9007199254740991 cache 1;

-- El propietario configura una única base pública del Storage (ver borde/README.md).
create table if not exists mapa_privado.origen_medios (
  base text primary key check (base = '/supabase' or base ~ '^https://[a-z0-9.-]+(:[0-9]+)?$'),
  unico boolean not null default true unique check (unico)
);

insert into mapa_privado.origen_medios(base)
  select nullif(current_setting('plano.origen_medios', true), '')
  where nullif(current_setting('plano.origen_medios', true), '') is not null
  on conflict (base) do nothing;

create table if not exists public.medios (
  id bigint generated always as identity primary key,
  proyecto text not null references public.proyectos,
  destino text not null check (destino in ('proyecto', 'lote', 'lugar')),
  clave text check (clave ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$' and char_length(clave) <= 40),
  base text not null references mapa_privado.origen_medios,
  archivo text not null check (archivo ~ '^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}[.]webp$'),
  url text generated always as (base || '/storage/v1/object/public/medios/' || proyecto || '/' || archivo) stored,
  retirando boolean not null default false,
  titulo text not null default '' check (char_length(titulo) <= 120),
  ancho integer check (ancho between 1 and 10000),
  alto integer check (alto between 1 and 10000),
  usuario uuid not null,
  creado_en timestamptz not null default clock_timestamp(),
  check ((destino = 'proyecto') = (clave is null))
);
-- Actualización de la primera versión. Conserva los ids y las referencias compartidas.
-- Una URL ajena detiene la transacción para que el propietario revise el registro.
do $$
declare
  origen text;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public'
      and table_name = 'medios' and column_name = 'url' and is_generated = 'NEVER') then
    select base into origen from mapa_privado.origen_medios;
    alter table public.medios add column base text references mapa_privado.origen_medios,
      add column archivo text check (archivo ~ '^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}[.]webp$'),
      add column retirando boolean not null default false;
    if exists (select 1 from public.medios where url is distinct from
        origen || '/storage/v1/object/public/medios/' || proyecto || '/' || substring(url from '[^/]+$')) then
      raise exception 'Revise el origen configurado y las URL de los medios existentes';
    end if;
    update public.medios set base = origen, archivo = substring(url from '[^/]+$');
    alter table public.medios alter column base set not null, alter column archivo set not null, drop column url;
    alter table public.medios add column url text generated always as
      (base || '/storage/v1/object/public/medios/' || proyecto || '/' || archivo) stored;
  end if;
end $$;
create index if not exists medios_por_url on public.medios(url);
create index if not exists medios_por_proyecto on public.medios(proyecto, destino, clave, id);

-- Revisión de las imágenes de cada proyecto: sube en cada alta o baja (la web la usa para su ETag y su gancho).
create table if not exists mapa_privado.medios_revision (
  proyecto text primary key references public.proyectos,
  revision bigint not null
);

create or replace function mapa_privado.avanzar_medios() returns trigger language plpgsql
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
create or replace trigger medios_alta after insert on public.medios referencing new table as siguientes
  for each statement execute function mapa_privado.avanzar_medios();
create or replace trigger medios_baja after delete on public.medios referencing old table as anteriores
  for each statement execute function mapa_privado.avanzar_medios();

create or replace function public.registrar_medio(p_proyecto text, p_destino text, p_clave text, p_url text,
  p_titulo text default '', p_ancho integer default null, p_alto integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  nuevo public.medios;
  origen text;
  nombre text := substring(p_url from '[^/]+$');
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  if p_destino = 'lote' and not exists (select 1 from public.lotes where proyecto = p_proyecto and codigo = p_clave) then
    raise exception 'El lote % no existe en el proyecto', p_clave using errcode = '22023';
  end if;
  if p_destino = 'lugar' and (p_clave is null or p_clave !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'Indique el lugar (por ejemplo, plaza)' using errcode = '22023';
  end if;
  select base into origen from mapa_privado.origen_medios;
  if origen is null then raise exception 'Falta configurar el origen de Storage'; end if;
  if nombre is null or nombre !~ '^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}[.]webp$'
    or p_url <> origen || '/storage/v1/object/public/medios/' || p_proyecto || '/' || nombre then
    raise exception 'La imagen debe pertenecer al Storage del proyecto' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_url, 1));
  if exists (select 1 from public.medios where url = p_url and retirando) then
    raise exception 'La imagen está pendiente de borrado';
  end if;
  insert into public.medios (proyecto, destino, clave, base, archivo, titulo, ancho, alto, usuario)
    values (p_proyecto, p_destino, case when p_destino = 'proyecto' then null else p_clave end, origen, nombre,
      coalesce(btrim(p_titulo), ''), p_ancho, p_alto, auth.uid())
    returning * into nuevo;
  return to_jsonb(nuevo) - 'usuario';
end $$;

-- Si otra ficha usa el archivo, solo se quita esta referencia. La última permanece en el
-- panel hasta confirmar la baja en Storage, para poder reintentar tras un corte de red.
create or replace function public.preparar_baja_medio(p_proyecto text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  medio public.medios;
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  select * into medio from public.medios where proyecto = p_proyecto and id = p_id;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(medio.url, 1));
  if exists (select 1 from public.medios where url = medio.url and id <> p_id) then
    delete from public.medios where id = p_id;
    return jsonb_build_object('archivo', null);
  end if;
  update public.medios set retirando = true where id = p_id;
  if not found then return null; end if;
  return jsonb_build_object('archivo', medio.archivo);
end $$;

create or replace function public.quitar_medio(p_proyecto text, p_id bigint) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform mapa_privado.exigir_editor(p_proyecto);
  delete from public.medios where proyecto = p_proyecto and id = p_id and retirando;
  return found;
end $$;

-- Lo que publica el Worker en KV `medios:<proyecto>` (y lo que lee el adaptador local). NULL = proyecto desconocido.
create or replace function public.medios_publicos(p_proyecto text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  -- La aprobación del sector y la pertenencia de un lote también cambian la proyección.
  select jsonb_build_object('v', 1, 'revision', p.revision + coalesce(r.revision, 0),
    'proyecto', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
        'ancho', m.ancho, 'alto', m.alto)) order by m.id desc)
      from public.medios m where m.proyecto = p.proyecto and m.destino = 'proyecto'), '[]'),
    'lotes', coalesce((select jsonb_object_agg(x.clave, x.lista) from (
        select m.clave, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
          'ancho', m.ancho, 'alto', m.alto)) order by m.id desc) as lista
        from public.medios m join public.lotes l on l.proyecto = m.proyecto and l.codigo = m.clave
        join public.sectores s on s.proyecto = l.proyecto and s.sector = l.sector
        where m.proyecto = p.proyecto and m.destino = 'lote' and s.aprobado group by m.clave) x), '{}'),
    'lugares', coalesce((select jsonb_object_agg(x.clave, x.medio) from (
        select distinct on (m.clave) m.clave, jsonb_strip_nulls(jsonb_build_object('url', m.url, 'titulo', m.titulo,
          'ancho', m.ancho, 'alto', m.alto)) as medio
        from public.medios m where m.proyecto = p.proyecto and m.destino = 'lugar' order by m.clave, m.id desc) x), '{}'))
  from public.proyectos p left join mapa_privado.medios_revision r using (proyecto)
  where p.proyecto = p_proyecto;
$$;

-- ---------------------------------------------------------------- visitas
create table if not exists public.visitas (
  id bigint generated always as identity primary key,
  proyecto text not null references public.proyectos,
  lote text check (lote ~ '^[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$'),
  nombre text not null check (char_length(nombre) between 2 and 120),
  contacto text not null check (char_length(contacto) between 5 and 160),
  fecha date not null,
  mensaje text not null default '' check (char_length(mensaje) <= 1000),
  creado_en timestamptz not null default clock_timestamp()
);
create index if not exists visitas_repetidas on public.visitas(proyecto, coalesce(lote, ''), lower(contacto), fecha, creado_en desc);
create index if not exists visitas_por_proyecto on public.visitas(proyecto, fecha, id);

-- Pública (rol anon): la llama la Function de /api/visitas. Datos personales: solo los leen los editores.
create or replace function public.agendar_visita(p_proyecto text, p_lote text, p_nombre text, p_contacto text,
  p_fecha date, p_mensaje text default '')
returns bigint language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  numero bigint;
  hoy date := (statement_timestamp() at time zone 'America/Lima')::date;
begin
  p_nombre := btrim(p_nombre, E' \t\r\n');
  p_contacto := btrim(p_contacto, E' \t\r\n');
  p_mensaje := coalesce(btrim(p_mensaje, E' \t\r\n'), '');
  if p_nombre is null or char_length(p_nombre) not between 2 and 120
    or char_length(p_mensaje) > 1000 or char_length(p_proyecto) > 64 or char_length(p_lote) > 40 then
    raise exception 'Revise el proyecto, lote, nombre y mensaje' using errcode = '22023';
  end if;
  if p_contacto is null or char_length(p_contacto) > 160 or not (
    (p_contacto ~* '^[a-z0-9_%+''-]+([.][a-z0-9_%+''-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,24}$'
      and strpos(p_contacto, '@') <= 65)
    or (p_contacto ~ '^[+]?[0-9 ()-]{7,20}$'
      and length(regexp_replace(p_contacto, '[^0-9]', '', 'g')) between 7 and 15)
  ) then
    raise exception 'Indique un correo o teléfono válido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.proyectos where proyecto = p_proyecto) then
    raise exception 'El proyecto no existe' using errcode = '22023';
  end if;
  if p_lote is not null and not exists (select 1 from public.lotes l join public.sectores s using (proyecto, sector)
      where l.proyecto = p_proyecto and l.codigo = p_lote and s.aprobado) then
    raise exception 'El lote % no existe en el proyecto', p_lote using errcode = '22023';
  end if;
  if p_fecha is null or p_fecha < hoy or p_fecha > hoy + 365 then
    raise exception 'Elija una fecha desde hoy y dentro del próximo año' using errcode = '22023';
  end if;
  -- Serializa únicamente solicitudes de la misma clave, también cuando aún no hay fila.
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_proyecto, p_lote,
    lower(p_contacto), p_fecha - date '2000-01-01')::text, 0));
  select id into numero from public.visitas
    where proyecto = p_proyecto and coalesce(lote, '') = coalesce(p_lote, '')
      and lower(contacto) = lower(p_contacto) and fecha = p_fecha
      and creado_en >= clock_timestamp() - interval '10 minutes'
    order by creado_en desc limit 1;
  if not found then
    insert into public.visitas (proyecto, lote, nombre, contacto, fecha, mensaje)
      values (p_proyecto, p_lote, p_nombre, p_contacto, p_fecha, p_mensaje)
      returning id into numero;
  end if;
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
    execute format('drop policy if exists lectura_equipo on public.%I', tabla);
    execute format('create policy lectura_equipo on public.%I for select to authenticated using (%s)', tabla,
      'proyecto in (select e.proyecto from public.editores_proyecto e where e.usuario = (select auth.uid()))');
  end loop;
end $$;

revoke all on function mapa_privado.avanzar_medios() from public, anon, authenticated, service_role, publicador;
revoke all on function public.registrar_medio(text, text, text, text, text, integer, integer),
  public.preparar_baja_medio(text, bigint), public.quitar_medio(text, bigint), public.medios_publicos(text),
  public.agendar_visita(text, text, text, text, date, text)
  from public, anon, authenticated, service_role, publicador;
grant execute on function public.registrar_medio(text, text, text, text, text, integer, integer),
  public.preparar_baja_medio(text, bigint), public.quitar_medio(text, bigint) to authenticated;
grant execute on function public.agendar_visita(text, text, text, text, date, text) to anon, authenticated;
grant execute on function public.medios_publicos(text) to publicador;
commit;
