-- Ejecutar en Supabase después de medios-y-visitas.sql, como propietario de las políticas.
begin;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('medios', 'medios', true, 5242880, array['image/webp'])
  on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy medios_lectura on storage.objects for select to anon, authenticated using (bucket_id = 'medios');

-- USING controla la ruta anterior y WITH CHECK la nueva, también si se reemplaza un objeto.
do $$
declare
  permiso constant text := $regla$
    bucket_id = 'medios' and name ~ '^[a-z0-9]+(-[a-z0-9]+)*/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}[.]webp$'
    and exists (select 1 from public.editores_proyecto e
      where e.usuario = (select auth.uid()) and e.proyecto = split_part(name, '/', 1))
  $regla$;
begin
  execute format('create policy medios_alta on storage.objects for insert to authenticated with check (%s)', permiso);
  execute format('create policy medios_reemplazo on storage.objects for update to authenticated using (%s) with check (%s)', permiso, permiso);
  execute format('create policy medios_baja on storage.objects for delete to authenticated using (%s)', permiso);
end $$;
commit;
