# Operación del catálogo

**Alta y baja de editores.** Un administrador confirma el UUID de la persona en Supabase Auth y el identificador del proyecto. Ejecuta la sentencia parametrizada correspondiente con el propietario de la aplicación. Una persona puede tener varias membresías. Al retirar una se conserva el historial. La siguiente operación de esa persona en el proyecto vuelve a comprobar la membresía, incluso con el JWT que ya tenía.

```sql
insert into public.editores_proyecto (usuario, proyecto) values ($1::uuid, $2)
on conflict (usuario, proyecto) do nothing;

delete from public.editores_proyecto where usuario = $1::uuid and proyecto = $2;
```

La autorización por proyecto procede de esta tabla y de `auth.uid()`. Reservar `app_metadata` para roles globales asignados por el administrador. `user_metadata` es editable por el usuario y queda fuera de las decisiones de acceso.

**Corrección desde el editor SQL.** Todo cambio de un lote queda en el historial con su autor. Fuera de PostgREST no hay JWT y `auth.uid()` es nulo, así que la base rechaza el cambio con «Indique quién hace el cambio». El administrador se identifica en la misma transacción con su UUID de Supabase Auth:

```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', $1::uuid)::text, true);
update public.lotes set estado = 'vendido' where proyecto = $2 and codigo = $3;
commit;
```

**Publicación.** T15 comprueba el plano, el catálogo y la aprobación comercial. En una transacción, el propietario fija la matriz autorizada en `proyectos.campos` y marca `sectores.aprobado = true` para el sector aprobado. Para retirarlo fija `false`. Ambas operaciones cambian la revisión. T06 debe propagar también la retirada del último sector.

**Identidad del Worker.** La migración crea el login `publicador`. El administrador le asigna una credencial fuera del repo (por ejemplo con la orden interactiva de psql `\password publicador`). El Worker usa TLS validado y el host de Supavisor indicado en **Connect**, modo transacción, puerto 6543, base `postgres` y usuario `publicador.<referencia-del-proyecto>`. La credencial vive en el almacén de secretos del Worker. Usar consultas parametrizadas sin preparar sentencias con nombre. El rol solo ejecuta `mapa_publico` entre las funciones de la aplicación. El login carece de membresías de la API, acceso a las tablas comerciales, al historial y a las funciones de edición.

**Comprobación.** `npm run prueba -w db` abre una conexión TCP como ese login. Verifica identidad, atributos, permisos efectivos por tabla, columna y secuencia, y enumera funciones ejecutables en los dos esquemas de la aplicación. Ejecuta el mapa e intenta lecturas, escrituras, otros RPC y cambios de rol que deben fallar con `42501`. En Supabase de prueba repetir por el pooler con `select current_user, session_user` y el RPC, y repetir las pruebas del panel por PostgREST. [Suite nativa](postgres17.test.mjs)

**Respaldo y restauración.** Para restaurar un proyecto completo, usar un respaldo de Supabase que cubra también Auth y registrar el punto de recuperación. Para una copia lógica del catálogo, usar herramientas PostgreSQL 17 con servicios de conexión configurados fuera del repo. El siguiente ejemplo conserva esquema, datos, revisiones, secuencias, historial, funciones, RLS y concesiones de la aplicación. El archivo es interno y se guarda cifrado con acceso restringido.

```sh
pg_dump --dbname='service=origen' --format=custom --schema=public --schema=mapa_privado --file=catalogo.dump
pg_restore --list catalogo.dump
pg_restore --dbname='service=destino_prueba' --single-transaction --exit-on-error --no-owner catalogo.dump
```

Restaurar en una base de prueba nueva con los esquemas de aplicación libres de objetos previos, los roles de Supabase, el login `publicador`, `auth.uid()` y los usuarios Auth de la misma copia con sus UUID. La copia lógica excluye Auth y los roles de clúster. Conectarse como el propietario de la migración y conservar las ACL al restaurar. Comparar recuentos de lotes, historial e importaciones y el JSON público **sin `revision` ni `publicado_en`** con el origen en el punto de corte: al restaurar, los disparadores de alta vuelven a avanzar la revisión (nunca la bajan) y `publicado_en` toma la fecha de la restauración. Comprobar que la revisión restaurada es mayor o igual que la del origen. Probar una lectura anónima denegada, un editor con acceso y otro sin membresía y un guardado de prueba. T13 ensaya la restauración aislada antes de usarla con el inventario real.
