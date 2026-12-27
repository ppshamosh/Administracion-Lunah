-- Administración Lunah: base de datos inicial.
-- Se ejecuta una sola vez, completa, en un proyecto nuevo de Supabase.
--
-- Regla general: la app solo LEE las tablas (cada quien ve lo que le toca, por RLS).
-- Todo lo que mueve dinero o cambia el estado de un comprobante pasa por funciones
-- que revisan el permiso y dejan registro en el historial.

begin;

create schema if not exists privado;

-- ---------------------------------------------------------------- tablas

create table public.perfiles (
  id uuid primary key references auth.users (id) on delete restrict,
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  correo text not null,
  activo boolean not null default false,
  es_admin boolean not null default false,      -- da de alta personas y configura
  es_captura boolean not null default false,    -- administradora: sube comprobantes
  es_tesorero boolean not null default false,   -- paga y lleva las cuentas
  creado_en timestamptz not null default now()
);

create table public.areas (
  id smallint generated always as identity primary key,
  nombre text not null unique check (length(trim(nombre)) between 1 and 80),
  descripcion text not null default '',
  autorizaciones_requeridas smallint not null default 1
    check (autorizaciones_requeridas between 1 and 10),
  orden smallint not null default 0
);

create table public.area_autorizadores (
  area_id smallint not null references public.areas (id) on delete cascade,
  usuario_id uuid not null references public.perfiles (id) on delete cascade,
  primary key (area_id, usuario_id)
);
create index on public.area_autorizadores (usuario_id);

create table public.solicitudes (
  id uuid primary key,
  folio bigint generated always as identity unique,
  area_id smallint not null references public.areas (id),
  concepto text not null check (length(trim(concepto)) between 1 and 200),
  proveedor text not null check (length(trim(proveedor)) between 1 and 200),
  monto numeric(12, 2) not null check (monto > 0),
  fecha_comprobante date not null,
  fecha_limite date,
  notas text not null default '',
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'autorizado', 'rechazado', 'pagado', 'cancelado')),
  ronda smallint not null default 1,            -- sube cada vez que se corrige
  pago_fecha date,
  pago_metodo text,
  pago_referencia text,
  creado_por uuid not null references public.perfiles (id),
  creado_en timestamptz not null default now()
);
create index on public.solicitudes (estado, area_id);

create table public.archivos (
  id bigint generated always as identity primary key,
  solicitud_id uuid not null references public.solicitudes (id),
  clase text not null check (clase in ('comprobante', 'pago')),
  ruta text not null unique,
  nombre text not null,
  subido_por uuid not null references public.perfiles (id),
  creado_en timestamptz not null default now()
);
create index on public.archivos (solicitud_id);

create table public.autorizaciones (
  solicitud_id uuid not null references public.solicitudes (id),
  ronda smallint not null,
  usuario_id uuid not null references public.perfiles (id),
  aprobada boolean not null,
  creado_en timestamptz not null default now(),
  primary key (solicitud_id, ronda, usuario_id)
);

create table public.historial (
  id bigint generated always as identity primary key,
  solicitud_id uuid not null references public.solicitudes (id),
  usuario_id uuid not null references public.perfiles (id),
  accion text not null,
  detalle text not null default '',
  creado_en timestamptz not null default now()
);
create index on public.historial (solicitud_id);

create table public.cuentas (
  id smallint generated always as identity primary key,
  nombre text not null unique check (length(trim(nombre)) between 1 and 80),
  tipo text not null check (tipo in ('chequera', 'caja')),
  banco text not null default '',
  saldo_inicial numeric(12, 2) not null default 0,
  orden smallint not null default 0
);

create table public.movimientos (
  id bigint generated always as identity primary key,
  cuenta_id smallint not null references public.cuentas (id),
  tipo text not null check (tipo in ('ingreso', 'egreso')),
  monto numeric(12, 2) not null check (monto > 0),
  fecha date not null,
  concepto text not null check (length(trim(concepto)) between 1 and 300),
  referencia text not null default '',
  solicitud_id uuid references public.solicitudes (id),
  traspaso_id uuid,
  creado_por uuid not null references public.perfiles (id),
  creado_en timestamptz not null default now(),
  anulado_en timestamptz,
  anulado_por uuid references public.perfiles (id),
  anulado_motivo text
);
create index on public.movimientos (cuenta_id, fecha);
create index on public.movimientos (traspaso_id);
-- Un comprobante no puede tener dos pagos vigentes.
create unique index movimientos_un_pago
  on public.movimientos (solicitud_id) where anulado_en is null;

-- ---------------------------------------------------------------- permisos

create function privado.tengo(p_permiso text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.perfiles p
    where p.id = auth.uid() and p.activo and case p_permiso
      when 'activo' then true
      when 'admin' then p.es_admin
      when 'captura' then p.es_captura
      when 'tesorero' then p.es_tesorero
      else false end
  );
$$;

create function privado.autorizo_area(p_area smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select privado.tengo('activo') and exists (
    select 1 from public.area_autorizadores a
    where a.area_id = p_area and a.usuario_id = auth.uid()
  );
$$;

create function privado.veo_area(p_area smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select privado.tengo('admin') or privado.tengo('captura')
      or privado.tengo('tesorero') or privado.autorizo_area(p_area);
$$;

create function privado.veo_solicitud(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.solicitudes s where s.id = p_id and privado.veo_area(s.area_id)
  );
$$;

create function privado.veo_archivo(p_ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.archivos a where a.ruta = p_ruta and privado.veo_solicitud(a.solicitud_id)
  );
$$;

create function privado.exigir(p_condicion boolean, p_mensaje text) returns void
language plpgsql set search_path = '' as $$
begin
  if p_condicion is not true then
    raise exception '%', p_mensaje using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------- alta de personas

-- La primera persona que se registra queda como administradora del sistema.
-- Las demás quedan en espera hasta que alguien con ese permiso las active.
create function privado.al_registrarse() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_primera boolean;
begin
  perform pg_advisory_xact_lock(727001);
  select not exists (select 1 from public.perfiles) into v_primera;
  insert into public.perfiles (id, nombre, correo, activo, es_admin)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'nombre'), ''),
                  nullif(split_part(new.email, '@', 1), ''), 'Sin nombre'), 120),
    coalesce(new.email, ''),
    v_primera, v_primera
  );
  return new;
end $$;

create trigger al_registrarse after insert on auth.users
  for each row execute function privado.al_registrarse();

create function privado.cuidar_ultimo_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727001);
  perform privado.exigir(
    exists (select 1 from public.perfiles where activo and es_admin),
    'Debe quedar al menos una persona activa con permiso de configuración.');
  return null;
end $$;

create trigger cuidar_ultimo_admin after update on public.perfiles
  for each row execute function privado.cuidar_ultimo_admin();

-- ---------------------------------------------------------------- comprobantes

create function privado.anotar(p_solicitud uuid, p_accion text, p_detalle text default '') returns void
language sql set search_path = '' as $$
  insert into public.historial (solicitud_id, usuario_id, accion, detalle)
  values (p_solicitud, auth.uid(), p_accion, coalesce(trim(p_detalle), ''));
$$;

-- p_archivos: [{"ruta": "<id>/<archivo>", "nombre": "factura.pdf"}, ...]
create function privado.guardar_archivos(p_solicitud uuid, p_clase text, p_archivos jsonb) returns void
language plpgsql set search_path = '' as $$
declare a jsonb;
begin
  for a in select * from jsonb_array_elements(coalesce(p_archivos, '[]'::jsonb)) loop
    perform privado.exigir(
      (a ->> 'ruta') like p_solicitud::text || '/%' and exists (
        select 1 from storage.objects o
        where o.bucket_id = 'comprobantes' and o.name = a ->> 'ruta'
          and o.owner_id = auth.uid()::text),
      'Un archivo no terminó de subir. Intenta de nuevo.');
    insert into public.archivos (solicitud_id, clase, ruta, nombre, subido_por)
    values (p_solicitud, p_clase, a ->> 'ruta',
            left(coalesce(nullif(a ->> 'nombre', ''), 'archivo'), 200), auth.uid());
  end loop;
end $$;

-- Pasa a "autorizado" lo pendiente que ya junta las autorizaciones que pide su área.
create function privado.revisar_autorizacion(p_solicitud uuid) returns void
language sql set search_path = '' as $$
  update public.solicitudes s set estado = 'autorizado'
  from public.areas ar
  where s.id = p_solicitud and s.estado = 'pendiente' and ar.id = s.area_id
    and (select count(*) from public.autorizaciones au
         where au.solicitud_id = s.id and au.ronda = s.ronda and au.aprobada)
        >= ar.autorizaciones_requeridas;
$$;

create function public.crear_solicitud(
  p_id uuid, p_area smallint, p_concepto text, p_proveedor text, p_monto numeric,
  p_fecha_comprobante date, p_fecha_limite date, p_notas text, p_archivos jsonb
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_folio bigint;
begin
  perform privado.exigir(privado.tengo('captura'), 'No tienes permiso para subir comprobantes.');
  perform privado.exigir(jsonb_array_length(coalesce(p_archivos, '[]'::jsonb)) > 0,
    'Adjunta al menos un comprobante.');
  insert into public.solicitudes
    (id, area_id, concepto, proveedor, monto, fecha_comprobante, fecha_limite, notas, creado_por)
  values (p_id, p_area, trim(p_concepto), trim(p_proveedor), p_monto, p_fecha_comprobante,
          p_fecha_limite, coalesce(trim(p_notas), ''), auth.uid())
  returning folio into v_folio;
  perform privado.guardar_archivos(p_id, 'comprobante', p_archivos);
  perform privado.anotar(p_id, 'subido');
  return v_folio;
end $$;

-- Corregir reinicia las autorizaciones: nadie queda autorizando algo que no vio.
create function public.corregir_solicitud(
  p_id uuid, p_area smallint, p_concepto text, p_proveedor text, p_monto numeric,
  p_fecha_comprobante date, p_fecha_limite date, p_notas text, p_archivos jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes;
begin
  perform privado.exigir(privado.tengo('captura'), 'No tienes permiso para corregir comprobantes.');
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(s.estado in ('pendiente', 'rechazado'),
    'Solo se puede corregir lo que está pendiente o rechazado.');
  update public.solicitudes set
    area_id = p_area, concepto = trim(p_concepto), proveedor = trim(p_proveedor), monto = p_monto,
    fecha_comprobante = p_fecha_comprobante, fecha_limite = p_fecha_limite,
    notas = coalesce(trim(p_notas), ''), estado = 'pendiente', ronda = ronda + 1
  where id = p_id;
  perform privado.guardar_archivos(p_id, 'comprobante', p_archivos);
  perform privado.anotar(p_id, 'corregido',
    case when s.monto <> p_monto then 'Monto anterior: $' || to_char(s.monto, 'FM999,999,999,990.00') end);
end $$;

create function public.decidir_solicitud(
  p_id uuid, p_ronda smallint, p_aprobar boolean, p_comentario text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes;
begin
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(privado.autorizo_area(s.area_id), 'No autorizas esta área.');
  perform privado.exigir(p_aprobar is not null, 'Falta la decisión.');
  perform privado.exigir(s.estado = 'pendiente', 'Este comprobante ya no está pendiente.');
  perform privado.exigir(s.ronda = p_ronda,
    'El comprobante se corrigió mientras lo revisabas. Vuelve a abrirlo.');
  perform privado.exigir(p_aprobar or length(trim(coalesce(p_comentario, ''))) > 0,
    'Escribe el motivo del rechazo.');
  perform privado.exigir(not exists (
    select 1 from public.autorizaciones
    where solicitud_id = p_id and ronda = p_ronda and usuario_id = auth.uid()),
    'Ya habías autorizado este comprobante.');
  insert into public.autorizaciones (solicitud_id, ronda, usuario_id, aprobada)
  values (p_id, p_ronda, auth.uid(), p_aprobar);
  perform privado.anotar(p_id, case when p_aprobar then 'autorizado' else 'rechazado' end, p_comentario);
  if p_aprobar then
    perform privado.revisar_autorizacion(p_id);
  else
    update public.solicitudes set estado = 'rechazado' where id = p_id;
  end if;
end $$;

create function public.cancelar_solicitud(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes;
begin
  perform privado.exigir(privado.tengo('captura'), 'No tienes permiso para cancelar comprobantes.');
  perform privado.exigir(length(trim(coalesce(p_motivo, ''))) > 0, 'Escribe el motivo.');
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(s.estado in ('pendiente', 'rechazado', 'autorizado'),
    'Este comprobante ya no se puede cancelar.');
  update public.solicitudes set estado = 'cancelado' where id = p_id;
  perform privado.anotar(p_id, 'cancelado', p_motivo);
end $$;

-- Si un área pide menos autorizaciones que antes, libera lo que ya las tenía.
create function privado.al_cambiar_area() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.revisar_autorizacion(s.id)
  from public.solicitudes s where s.area_id = new.id and s.estado = 'pendiente';
  return null;
end $$;

create trigger al_cambiar_area after update of autorizaciones_requeridas on public.areas
  for each row execute function privado.al_cambiar_area();

-- ---------------------------------------------------------------- tesorería

create function privado.saldo(p_cuenta smallint) returns numeric
language sql stable security definer set search_path = '' as $$
  select c.saldo_inicial + coalesce((
    select sum(case m.tipo when 'ingreso' then m.monto else -m.monto end)
    from public.movimientos m where m.cuenta_id = c.id and m.anulado_en is null), 0)
  from public.cuentas c where c.id = p_cuenta;
$$;

-- Bloquea la cuenta para que dos operaciones a la vez no la dejen en negativo.
create function privado.bloquear_cuenta(p_cuenta smallint) returns void
language plpgsql set search_path = '' as $$
begin
  perform privado.exigir(privado.tengo('tesorero'), 'Solo tesorería puede hacer esto.');
  perform 1 from public.cuentas where id = p_cuenta for update;
  perform privado.exigir(found, 'La cuenta no existe.');
end $$;

-- El efectivo no puede quedar en negativo. Una chequera sí (sobregiro).
create function privado.cuidar_caja(p_cuenta smallint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir(
    not exists (select 1 from public.cuentas where id = p_cuenta and tipo = 'caja')
      or privado.saldo(p_cuenta) >= 0,
    'No hay suficiente efectivo en la caja chica.');
end $$;

create function privado.al_cambiar_cuenta() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.cuidar_caja(new.id);
  return null;
end $$;

create trigger al_cambiar_cuenta after insert or update on public.cuentas
  for each row execute function privado.al_cambiar_cuenta();

create function public.pagar_solicitud(
  p_id uuid, p_cuenta smallint, p_fecha date, p_metodo text, p_referencia text, p_archivos jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes; v_tipo text;
begin
  perform privado.exigir(privado.tengo('tesorero'), 'Solo tesorería puede pagar.');
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(s.estado = 'autorizado', 'Solo se puede pagar lo que ya está autorizado.');
  perform privado.bloquear_cuenta(p_cuenta);
  select tipo into v_tipo from public.cuentas where id = p_cuenta;
  perform privado.exigir(
    (v_tipo = 'caja' and p_metodo = 'efectivo')
      or (v_tipo = 'chequera' and p_metodo in ('cheque', 'transferencia')),
    'La forma de pago no corresponde a la cuenta.');
  insert into public.movimientos
    (cuenta_id, tipo, monto, fecha, concepto, referencia, solicitud_id, creado_por)
  values (p_cuenta, 'egreso', s.monto, p_fecha,
          left('Folio ' || s.folio || ' · ' || s.proveedor || ' · ' || s.concepto, 300),
          coalesce(trim(p_referencia), ''), p_id, auth.uid());
  perform privado.cuidar_caja(p_cuenta);
  update public.solicitudes set estado = 'pagado', pago_fecha = p_fecha, pago_metodo = p_metodo,
    pago_referencia = coalesce(trim(p_referencia), '') where id = p_id;
  perform privado.guardar_archivos(p_id, 'pago', p_archivos);
  perform privado.anotar(p_id, 'pagado',
    concat_ws(' ', initcap(p_metodo), nullif(trim(p_referencia), '')));
end $$;

create function public.registrar_movimiento(
  p_cuenta smallint, p_tipo text, p_monto numeric, p_fecha date, p_concepto text, p_referencia text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.bloquear_cuenta(p_cuenta);
  insert into public.movimientos (cuenta_id, tipo, monto, fecha, concepto, referencia, creado_por)
  values (p_cuenta, p_tipo, p_monto, p_fecha, trim(p_concepto), coalesce(trim(p_referencia), ''), auth.uid());
  perform privado.cuidar_caja(p_cuenta);
end $$;

create function public.traspasar(
  p_origen smallint, p_destino smallint, p_monto numeric, p_fecha date, p_referencia text
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid(); v_origen text; v_destino text;
begin
  perform privado.exigir(p_origen <> p_destino, 'Elige dos cuentas distintas.');
  perform privado.bloquear_cuenta(least(p_origen, p_destino));
  perform privado.bloquear_cuenta(greatest(p_origen, p_destino));
  select nombre into v_origen from public.cuentas where id = p_origen;
  select nombre into v_destino from public.cuentas where id = p_destino;
  insert into public.movimientos
    (cuenta_id, tipo, monto, fecha, concepto, referencia, traspaso_id, creado_por)
  values
    (p_origen, 'egreso', p_monto, p_fecha, 'Traspaso a ' || v_destino,
     coalesce(trim(p_referencia), ''), v_id, auth.uid()),
    (p_destino, 'ingreso', p_monto, p_fecha, 'Traspaso de ' || v_origen,
     coalesce(trim(p_referencia), ''), v_id, auth.uid());
  perform privado.cuidar_caja(p_origen);
end $$;

-- Nada se borra: un error se anula con motivo y deja de contar en el saldo.
create function public.anular_movimiento(p_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.movimientos; v_cuenta smallint;
begin
  perform privado.exigir(privado.tengo('tesorero'), 'Solo tesorería puede anular.');
  perform privado.exigir(length(trim(coalesce(p_motivo, ''))) > 0, 'Escribe el motivo.');
  select * into m from public.movimientos where id = p_id;
  perform privado.exigir(m.id is not null, 'El movimiento no existe.');
  -- Mismo orden de bloqueo que al pagar: primero el comprobante, luego las cuentas.
  perform 1 from public.solicitudes where id = m.solicitud_id for update;
  for v_cuenta in
    select distinct cuenta_id from public.movimientos
    where id = p_id or traspaso_id = m.traspaso_id order by cuenta_id
  loop
    perform privado.bloquear_cuenta(v_cuenta);
  end loop;
  update public.movimientos
    set anulado_en = now(), anulado_por = auth.uid(), anulado_motivo = trim(p_motivo)
    where (id = p_id or traspaso_id = m.traspaso_id) and anulado_en is null;
  perform privado.exigir(found, 'Este movimiento ya estaba anulado.');
  for v_cuenta in
    select distinct cuenta_id from public.movimientos where id = p_id or traspaso_id = m.traspaso_id
  loop
    perform privado.cuidar_caja(v_cuenta);
  end loop;
  if m.solicitud_id is not null then
    update public.solicitudes set estado = 'autorizado', pago_fecha = null, pago_metodo = null,
      pago_referencia = null where id = m.solicitud_id;
    perform privado.anotar(m.solicitud_id, 'pago anulado', p_motivo);
  end if;
end $$;

-- ---------------------------------------------------------------- vistas

create view public.v_cuentas with (security_invoker = true) as
  select c.*, c.saldo_inicial + coalesce(sum(
    case m.tipo when 'ingreso' then m.monto when 'egreso' then -m.monto end), 0) as saldo
  from public.cuentas c
  left join public.movimientos m on m.cuenta_id = c.id and m.anulado_en is null
  group by c.id;

create view public.v_movimientos with (security_invoker = true) as
  select m.*, c.saldo_inicial + sum(case
      when m.anulado_en is not null then 0
      when m.tipo = 'ingreso' then m.monto else -m.monto end)
    over (partition by m.cuenta_id order by m.fecha, m.id) as saldo
  from public.movimientos m join public.cuentas c on c.id = m.cuenta_id;

-- ---------------------------------------------------------------- seguridad (RLS)

alter table public.perfiles enable row level security;
alter table public.areas enable row level security;
alter table public.area_autorizadores enable row level security;
alter table public.solicitudes enable row level security;
alter table public.archivos enable row level security;
alter table public.autorizaciones enable row level security;
alter table public.historial enable row level security;
alter table public.cuentas enable row level security;
alter table public.movimientos enable row level security;

create policy ver on public.perfiles for select to authenticated
  using (id = (select auth.uid()) or (select privado.tengo('activo')));
create policy configurar on public.perfiles for update to authenticated
  using ((select privado.tengo('admin'))) with check ((select privado.tengo('admin')));

create policy ver on public.areas for select to authenticated using ((select privado.tengo('activo')));
create policy configurar on public.areas for update to authenticated
  using ((select privado.tengo('admin'))) with check ((select privado.tengo('admin')));

create policy ver on public.area_autorizadores for select to authenticated
  using ((select privado.tengo('activo')));
create policy agregar on public.area_autorizadores for insert to authenticated
  with check ((select privado.tengo('admin')));
create policy quitar on public.area_autorizadores for delete to authenticated
  using ((select privado.tengo('admin')));

create policy ver on public.solicitudes for select to authenticated using (privado.veo_area(area_id));
create policy ver on public.archivos for select to authenticated using (privado.veo_solicitud(solicitud_id));
create policy ver on public.autorizaciones for select to authenticated using (privado.veo_solicitud(solicitud_id));
create policy ver on public.historial for select to authenticated using (privado.veo_solicitud(solicitud_id));

create policy ver on public.cuentas for select to authenticated
  using ((select privado.tengo('tesorero')) or (select privado.tengo('admin')));
create policy editar on public.cuentas for update to authenticated
  using ((select privado.tengo('tesorero'))) with check ((select privado.tengo('tesorero')));
create policy ver on public.movimientos for select to authenticated
  using ((select privado.tengo('tesorero')) or (select privado.tengo('admin')));

-- Permisos explícitos: nada para visitantes sin sesión.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema privado from public, anon, authenticated;

grant usage on schema public, privado to authenticated;
grant select on all tables in schema public to authenticated;
grant update (nombre, activo, es_admin, es_captura, es_tesorero) on public.perfiles to authenticated;
grant update (nombre, descripcion, autorizaciones_requeridas) on public.areas to authenticated;
grant insert, delete on public.area_autorizadores to authenticated;
grant update (nombre, banco, saldo_inicial) on public.cuentas to authenticated;

grant execute on function
  privado.tengo(text), privado.autorizo_area(smallint), privado.veo_area(smallint),
  privado.veo_solicitud(uuid), privado.veo_archivo(text)
  to authenticated;
grant execute on function
  public.crear_solicitud(uuid, smallint, text, text, numeric, date, date, text, jsonb),
  public.corregir_solicitud(uuid, smallint, text, text, numeric, date, date, text, jsonb),
  public.decidir_solicitud(uuid, smallint, boolean, text),
  public.cancelar_solicitud(uuid, text),
  public.pagar_solicitud(uuid, smallint, date, text, text, jsonb),
  public.registrar_movimiento(smallint, text, numeric, date, text, text),
  public.traspasar(smallint, smallint, numeric, date, text),
  public.anular_movimiento(bigint, text)
  to authenticated;

-- ---------------------------------------------------------------- archivos

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 10485760, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
  'application/pdf', 'application/xml', 'text/xml',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

create policy "lunah subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes'
    and (privado.tengo('captura') or privado.tengo('tesorero')));
create policy "lunah ver" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and (privado.veo_archivo(name)
    or (owner_id = (select auth.uid())::text and privado.tengo('activo'))));

-- ---------------------------------------------------------------- datos iniciales

insert into public.areas (nombre, descripcion, orden) values
  ('Insumos', 'Todo lo que se compra para el consumo del conjunto', 1),
  ('Nómina', 'Sueldos y gastos del personal', 2),
  ('Mantenimiento', 'Mantenimiento de equipo y materiales para arreglos', 3),
  ('Actividades', 'Gastos de actividades', 4);

insert into public.cuentas (nombre, tipo, orden) values
  ('Chequera 1', 'chequera', 1),
  ('Chequera 2', 'chequera', 2),
  ('Caja chica', 'caja', 3);

commit;
