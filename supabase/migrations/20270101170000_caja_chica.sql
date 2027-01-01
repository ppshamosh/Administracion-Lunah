-- Caja chica por comprobar: el saldo de quien gasta en efectivo y luego lo comprueba.
-- Se ejecuta una sola vez, después de la migración de casas.
--
-- Saldo de una persona = lo que se le entregó - lo que devolvió - sus gastos ya autorizados.
-- Positivo: trae dinero del conjunto. Negativo: puso de su bolsa y se le debe.
-- Las entregas son movimientos normales de tesorería con la persona anotada, así el mismo registro
-- cuenta en su saldo y en el de la chequera o caja de donde salió.

begin;

-- ---------------------------------------------------------------- tablas

alter table public.perfiles add column es_caja boolean not null default false;  -- lleva caja chica
update public.perfiles set es_caja = true where es_captura;

create table public.cajas (
  usuario_id uuid primary key references public.perfiles (id),
  saldo_inicial numeric(12, 2) not null default 0   -- positivo: ya traía dinero; negativo: se le debía
);

-- Un gasto de caja chica ya está pagado: al autorizarse queda "comprobado" y nunca pasa por pagar.
alter table public.solicitudes
  add column caja_de uuid references public.perfiles (id),
  drop constraint solicitudes_estado_check,
  add constraint solicitudes_estado_check check (estado in
    ('pendiente', 'autorizado', 'rechazado', 'pagado', 'cancelado', 'comprobado')),
  add constraint solicitudes_caja_estado check (case when caja_de is null
    then estado <> 'comprobado' else estado not in ('autorizado', 'pagado') end);
create index on public.solicitudes (caja_de);

alter table public.movimientos
  add column caja_de uuid references public.perfiles (id),
  add constraint movimientos_caja_sola check (caja_de is null or (casa_id is null and solicitud_id is null));
create index on public.movimientos (caja_de);

-- ---------------------------------------------------------------- permisos

create or replace function privado.tengo(p_permiso text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.perfiles p
    where p.id = auth.uid() and p.activo and case p_permiso
      when 'activo' then true
      when 'admin' then p.es_admin
      when 'captura' then p.es_captura
      when 'tesorero' then p.es_tesorero
      when 'caja' then p.es_caja
      else false end
  );
$$;

-- El saldo de alguien lo ven esa persona, el tesorero y quien configura.
create function privado.veo_caja(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select privado.tengo('admin') or privado.tengo('tesorero')
      or (p_usuario = auth.uid() and privado.tengo('activo'));
$$;

create or replace function privado.veo_solicitud(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.solicitudes s
    where s.id = p_id and (privado.veo_area(s.area_id) or privado.veo_caja(s.caja_de))
  );
$$;

-- Corrige y cancela la administradora, o quien hizo el gasto de su caja chica.
create function privado.edito_solicitud(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select privado.tengo('captura') or (privado.tengo('caja') and exists (
    select 1 from public.solicitudes s where s.id = p_id and s.caja_de = auth.uid()));
$$;

-- ---------------------------------------------------------------- comprobantes

create or replace function privado.revisar_autorizacion(p_solicitud uuid) returns void
language sql set search_path = '' as $$
  update public.solicitudes s
  set estado = case when s.caja_de is null then 'autorizado' else 'comprobado' end
  from public.areas ar
  where s.id = p_solicitud and s.estado = 'pendiente' and ar.id = s.area_id
    and (select count(*) from public.autorizaciones au
         where au.solicitud_id = s.id and au.ronda = s.ronda and au.aprobada)
        >= ar.autorizaciones_requeridas;
$$;

-- Se reemplaza para agregar p_caja; sin ese dato funciona igual que antes.
drop function public.crear_solicitud(uuid, smallint, text, text, numeric, date, date, text, jsonb);
create function public.crear_solicitud(
  p_id uuid, p_area smallint, p_concepto text, p_proveedor text, p_monto numeric,
  p_fecha_comprobante date, p_fecha_limite date, p_notas text, p_archivos jsonb,
  p_caja boolean default false
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_folio bigint; v_caja boolean := coalesce(p_caja, false);
begin
  perform privado.exigir(privado.tengo(case when v_caja then 'caja' else 'captura' end),
    case when v_caja then 'No llevas caja chica.' else 'No tienes permiso para subir comprobantes.' end);
  perform privado.exigir(jsonb_array_length(coalesce(p_archivos, '[]'::jsonb)) > 0,
    'Adjunta al menos un comprobante.');
  insert into public.solicitudes
    (id, area_id, concepto, proveedor, monto, fecha_comprobante, fecha_limite, notas, creado_por, caja_de)
  values (p_id, p_area, trim(p_concepto), trim(p_proveedor), p_monto, p_fecha_comprobante,
          case when not v_caja then p_fecha_limite end, coalesce(trim(p_notas), ''), auth.uid(),
          case when v_caja then auth.uid() end)
  returning folio into v_folio;
  perform privado.guardar_archivos(p_id, 'comprobante', p_archivos);
  perform privado.anotar(p_id, 'subido', case when v_caja then 'Gasto de caja chica' end);
  return v_folio;
end $$;

create or replace function public.corregir_solicitud(
  p_id uuid, p_area smallint, p_concepto text, p_proveedor text, p_monto numeric,
  p_fecha_comprobante date, p_fecha_limite date, p_notas text, p_archivos jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes;
begin
  perform privado.exigir(privado.edito_solicitud(p_id), 'No tienes permiso para corregir comprobantes.');
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(s.estado in ('pendiente', 'rechazado'),
    'Solo se puede corregir lo que está pendiente o rechazado.');
  update public.solicitudes set
    area_id = p_area, concepto = trim(p_concepto), proveedor = trim(p_proveedor), monto = p_monto,
    fecha_comprobante = p_fecha_comprobante,
    fecha_limite = case when s.caja_de is null then p_fecha_limite end,
    notas = coalesce(trim(p_notas), ''), estado = 'pendiente', ronda = ronda + 1
  where id = p_id;
  perform privado.guardar_archivos(p_id, 'comprobante', p_archivos);
  perform privado.anotar(p_id, 'corregido',
    case when s.monto <> p_monto then 'Monto anterior: $' || to_char(s.monto, 'FM999,999,999,990.00') end);
end $$;

-- Cancelar un gasto ya comprobado lo regresa al saldo de quien lo hizo.
create or replace function public.cancelar_solicitud(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.solicitudes;
begin
  perform privado.exigir(privado.edito_solicitud(p_id), 'No tienes permiso para cancelar comprobantes.');
  perform privado.exigir(length(trim(coalesce(p_motivo, ''))) > 0, 'Escribe el motivo.');
  select * into s from public.solicitudes where id = p_id for update;
  perform privado.exigir(s.estado in ('pendiente', 'rechazado', 'autorizado', 'comprobado'),
    'Este comprobante ya no se puede cancelar.');
  update public.solicitudes set estado = 'cancelado' where id = p_id;
  perform privado.anotar(p_id, 'cancelado', p_motivo);
end $$;

-- ---------------------------------------------------------------- vistas

-- Una fila por persona que lleva caja chica, o que la llevó y tiene registros.
create view public.v_cajas with (security_invoker = true) as
  select t.*, t.saldo_inicial + t.entregado - t.comprobado as saldo
  from (
    select p.id as usuario_id, p.nombre, p.es_caja and p.activo as activa,
      coalesce((select c.saldo_inicial from public.cajas c where c.usuario_id = p.id), 0) as saldo_inicial,
      coalesce((select sum(case m.tipo when 'egreso' then m.monto else -m.monto end)
        from public.movimientos m where m.caja_de = p.id and m.anulado_en is null), 0) as entregado,
      coalesce((select sum(s.monto) from public.solicitudes s
        where s.caja_de = p.id and s.estado = 'comprobado'), 0) as comprobado,
      coalesce((select sum(s.monto) from public.solicitudes s
        where s.caja_de = p.id and s.estado in ('pendiente', 'rechazado')), 0) as por_autorizar
    from public.perfiles p
    where privado.veo_caja(p.id) and (p.es_caja
      or exists (select 1 from public.cajas c where c.usuario_id = p.id)
      or exists (select 1 from public.movimientos m where m.caja_de = p.id)
      or exists (select 1 from public.solicitudes s where s.caja_de = p.id))
  ) t;

create view public.v_estado_caja with (security_invoker = true) as
  select t.*, coalesce(c.saldo_inicial, 0) + sum(case
      when t.anulado_en is not null then 0
      when t.tipo = 'entrega' then t.monto else -t.monto end)
    over (partition by t.usuario_id order by t.fecha, t.orden, t.id) as saldo
  from (
    select caja_de as usuario_id, case tipo when 'egreso' then 'entrega' else 'devolucion' end as tipo,
           case tipo when 'egreso' then 1 else 3 end as orden, id, fecha, concepto, referencia, monto,
           null::uuid as solicitud_id, anulado_en, anulado_motivo
      from public.movimientos where caja_de is not null
    union all
    select caja_de, 'gasto', 2, folio, fecha_comprobante, proveedor || ' · ' || concepto, 'Folio ' || folio,
           monto, id, null, null
      from public.solicitudes where caja_de is not null and estado = 'comprobado'
  ) t left join public.cajas c on c.usuario_id = t.usuario_id
  where privado.veo_caja(t.usuario_id);

-- ---------------------------------------------------------------- entregas y devoluciones

-- Entregar dinero sirve igual para dar efectivo por adelantado que para reponer lo que se debe.
-- Un error se corrige con anular_movimiento, igual que los demás movimientos.
create function public.mover_caja(
  p_usuario uuid, p_cuenta smallint, p_tipo text, p_monto numeric, p_fecha date, p_referencia text
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_nombre text;
begin
  perform privado.bloquear_cuenta(p_cuenta);
  perform privado.exigir(p_tipo in ('entrega', 'devolucion'), 'Elige si es entrega o devolución.');
  select nombre into v_nombre from public.v_cajas where usuario_id = p_usuario;
  perform privado.exigir(v_nombre is not null, 'Esa persona no lleva caja chica.');
  insert into public.movimientos (cuenta_id, tipo, monto, fecha, concepto, referencia, caja_de, creado_por)
  values (p_cuenta, case p_tipo when 'entrega' then 'egreso' else 'ingreso' end, p_monto, p_fecha,
          case p_tipo when 'entrega' then 'Entrega de caja chica a ' else 'Devolución de caja chica de ' end || v_nombre,
          coalesce(trim(p_referencia), ''), p_usuario, auth.uid());
  perform privado.cuidar_caja(p_cuenta);
end $$;

create function public.fijar_saldo_caja(p_usuario uuid, p_saldo numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform privado.exigir(privado.tengo('tesorero'), 'Solo tesorería puede hacer esto.');
  perform privado.exigir(p_saldo is not null, 'Escribe el saldo.');
  perform privado.exigir(exists (select 1 from public.v_cajas where usuario_id = p_usuario),
    'Esa persona no lleva caja chica.');
  insert into public.cajas (usuario_id, saldo_inicial) values (p_usuario, p_saldo)
  on conflict (usuario_id) do update set saldo_inicial = excluded.saldo_inicial;
end $$;

-- ---------------------------------------------------------------- seguridad (RLS)

alter table public.cajas enable row level security;
create policy ver on public.cajas for select to authenticated using (privado.veo_caja(usuario_id));

create policy ver_mi_caja on public.solicitudes for select to authenticated
  using (caja_de = (select auth.uid()) and (select privado.tengo('activo')));
create policy ver_mi_caja on public.movimientos for select to authenticated
  using (caja_de = (select auth.uid()) and (select privado.tengo('activo')));

alter policy "lunah subir" on storage.objects
  with check (bucket_id = 'comprobantes'
    and (privado.tengo('captura') or privado.tengo('tesorero') or privado.tengo('caja')));

revoke all on public.cajas, public.v_cajas, public.v_estado_caja from public, anon, authenticated;
grant select on public.cajas, public.v_cajas, public.v_estado_caja to authenticated;
grant update (es_caja) on public.perfiles to authenticated;

revoke all on function
  privado.veo_caja(uuid),
  privado.edito_solicitud(uuid),
  public.crear_solicitud(uuid, smallint, text, text, numeric, date, date, text, jsonb, boolean),
  public.mover_caja(uuid, smallint, text, numeric, date, text),
  public.fijar_saldo_caja(uuid, numeric)
  from public, anon, authenticated;
grant execute on function
  privado.veo_caja(uuid),
  public.crear_solicitud(uuid, smallint, text, text, numeric, date, date, text, jsonb, boolean),
  public.mover_caja(uuid, smallint, text, numeric, date, text),
  public.fijar_saldo_caja(uuid, numeric)
  to authenticated;

commit;
