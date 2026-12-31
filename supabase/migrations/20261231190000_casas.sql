-- Casas del conjunto: cuotas de mantenimiento, pagos y estado de cuenta.
-- Se ejecuta una sola vez, después de la migración inicial.
--
-- Lo que la casa debe son "cargos". Lo que paga es un ingreso normal de tesorería con la casa
-- anotada, así el mismo registro cuenta en el estado de cuenta y en el saldo de la chequera o caja.

begin;

-- ---------------------------------------------------------------- tablas

create table public.casas (
  id smallint generated always as identity primary key,
  nombre text not null unique check (length(trim(nombre)) between 1 and 80),
  propietario text not null default '' check (length(propietario) <= 200),
  telefono text not null default '' check (length(telefono) <= 50),
  correo text not null default '' check (length(correo) <= 200),
  cuota numeric(12, 2) not null default 0 check (cuota >= 0),
  saldo_inicial numeric(12, 2) not null default 0,   -- positivo: ya debía; negativo: tenía a favor
  orden smallint not null default 0
);

create table public.cargos (
  id bigint generated always as identity primary key,
  casa_id smallint not null references public.casas (id),
  periodo date check (extract(day from periodo) = 1), -- mes del mantenimiento; vacío en otros cargos
  concepto text not null check (length(trim(concepto)) between 1 and 200),
  monto numeric(12, 2) not null check (monto > 0),
  fecha date not null,
  lote uuid not null,                                 -- cargos hechos juntos a varias casas
  creado_por uuid not null references public.perfiles (id),
  creado_en timestamptz not null default now(),
  anulado_en timestamptz,
  anulado_por uuid references public.perfiles (id),
  anulado_motivo text
);
create index on public.cargos (casa_id, fecha);
create index on public.cargos (lote);
-- Una casa no puede tener dos veces el mantenimiento del mismo mes.
create unique index cargos_un_mes on public.cargos (casa_id, periodo) where anulado_en is null;

alter table public.movimientos
  add column casa_id smallint references public.casas (id),
  add constraint movimientos_casa_ingreso check (casa_id is null or tipo = 'ingreso');
create index on public.movimientos (casa_id);

-- ---------------------------------------------------------------- funciones

-- Los adeudos de los vecinos no los ve quien solo autoriza un área.
create function privado.llevo_casas() returns boolean
language sql stable security definer set search_path = '' as $$
  select privado.tengo('admin') or privado.tengo('captura') or privado.tengo('tesorero');
$$;

-- Carga la cuota del mes a las casas que tienen cuota y todavía no tienen ese mes.
create function public.cargar_mantenimiento(p_periodo date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_mes date := date_trunc('month', p_periodo)::date; v_cuantas integer;
begin
  perform privado.exigir(privado.llevo_casas(), 'No tienes permiso para cargar mantenimientos.');
  perform privado.exigir(v_mes <= date_trunc('month', now() at time zone 'America/Mexico_City') + interval '1 month',
    'Solo se puede cargar hasta el mes que sigue.');
  perform privado.exigir(exists (select 1 from public.casas where cuota > 0),
    'Primero escribe la cuota mensual de las casas.');
  insert into public.cargos (casa_id, periodo, concepto, monto, fecha, lote, creado_por)
  select c.id, v_mes,
    'Mantenimiento de ' || (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto',
      'septiembre','octubre','noviembre','diciembre'])[extract(month from v_mes)::int]
      || ' de ' || extract(year from v_mes)::int,
    c.cuota, v_mes, l.lote, auth.uid()
  from public.casas c cross join (select gen_random_uuid() as lote offset 0) l
  where c.cuota > 0
  on conflict (casa_id, periodo) where anulado_en is null do nothing;
  get diagnostics v_cuantas = row_count;
  perform privado.exigir(v_cuantas > 0, 'Ese mes ya estaba cargado a todas las casas.');
  return v_cuantas;
end $$;

-- Cuota extraordinaria, recargo, multa... p_casa vacío lo carga a todas.
create function public.agregar_cargo(p_casa smallint, p_concepto text, p_monto numeric, p_fecha date)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_lote uuid := gen_random_uuid();
begin
  perform privado.exigir(privado.llevo_casas(), 'No tienes permiso para agregar cargos.');
  insert into public.cargos (casa_id, concepto, monto, fecha, lote, creado_por)
  select c.id, trim(p_concepto), p_monto, p_fecha, v_lote, auth.uid()
  from public.casas c where p_casa is null or c.id = p_casa;
  perform privado.exigir(found, 'La casa no existe.');
end $$;

-- p_todas anula también el mismo cargo en las demás casas (por ejemplo, un mes con la cuota equivocada).
create function public.anular_cargo(p_id bigint, p_motivo text, p_todas boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.cargos;
begin
  perform privado.exigir(privado.llevo_casas(), 'No tienes permiso para anular cargos.');
  perform privado.exigir(length(trim(coalesce(p_motivo, ''))) > 0, 'Escribe el motivo.');
  select * into c from public.cargos where id = p_id for update;
  perform privado.exigir(c.id is not null, 'El cargo no existe.');
  perform privado.exigir(c.anulado_en is null, 'Este cargo ya estaba anulado.');
  update public.cargos
    set anulado_en = now(), anulado_por = auth.uid(), anulado_motivo = trim(p_motivo)
    where (id = p_id or (p_todas and lote = c.lote)) and anulado_en is null;
end $$;

-- Un pago equivocado se anula con anular_movimiento, igual que los demás movimientos.
create function public.registrar_pago_casa(
  p_casa smallint, p_cuenta smallint, p_monto numeric, p_fecha date, p_concepto text, p_referencia text
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_casa text;
begin
  perform privado.bloquear_cuenta(p_cuenta);
  select nombre into v_casa from public.casas where id = p_casa;
  perform privado.exigir(v_casa is not null, 'La casa no existe.');
  insert into public.movimientos (cuenta_id, tipo, monto, fecha, concepto, referencia, casa_id, creado_por)
  values (p_cuenta, 'ingreso', p_monto, p_fecha,
          left(v_casa || ' · ' || coalesce(nullif(trim(p_concepto), ''), 'Pago de mantenimiento'), 300),
          coalesce(trim(p_referencia), ''), p_casa, auth.uid());
end $$;

-- ---------------------------------------------------------------- vistas

create view public.v_casas with (security_invoker = true) as
  select c.*,
    c.saldo_inicial
      + coalesce((select sum(g.monto) from public.cargos g where g.casa_id = c.id and g.anulado_en is null), 0)
      - coalesce(p.pagado, 0) as saldo,
    p.ultimo_pago
  from public.casas c
  left join lateral (
    select sum(m.monto) as pagado, max(m.fecha) as ultimo_pago
    from public.movimientos m where m.casa_id = c.id and m.anulado_en is null
  ) p on true;

create view public.v_estado_casa with (security_invoker = true) as
  select t.*, c.saldo_inicial + sum(case
      when t.anulado_en is not null then 0
      when t.tipo = 'cargo' then t.monto else -t.monto end)
    over (partition by t.casa_id order by t.fecha, t.tipo, t.id) as saldo
  from (
    select casa_id, 'cargo' as tipo, id, fecha, concepto, '' as referencia, monto, lote,
           anulado_en, anulado_motivo
      from public.cargos
    union all
    select casa_id, 'pago', id, fecha, concepto, referencia, monto, null,
           anulado_en, anulado_motivo
      from public.movimientos where casa_id is not null
  ) t join public.casas c on c.id = t.casa_id;

-- ---------------------------------------------------------------- seguridad (RLS)

alter table public.casas enable row level security;
alter table public.cargos enable row level security;

create policy ver on public.casas for select to authenticated using ((select privado.llevo_casas()));
create policy editar on public.casas for update to authenticated
  using ((select privado.llevo_casas())) with check ((select privado.llevo_casas()));
create policy ver on public.cargos for select to authenticated using ((select privado.llevo_casas()));
-- La administradora ve los pagos de las casas, pero no el resto de los movimientos.
create policy ver_pagos_casas on public.movimientos for select to authenticated
  using (casa_id is not null and (select privado.tengo('captura')));

revoke all on public.casas, public.cargos, public.v_casas, public.v_estado_casa
  from public, anon, authenticated;
grant select on public.casas, public.cargos, public.v_casas, public.v_estado_casa to authenticated;
grant update (nombre, propietario, telefono, correo, cuota, saldo_inicial) on public.casas to authenticated;

revoke all on function
  privado.llevo_casas(),
  public.cargar_mantenimiento(date),
  public.agregar_cargo(smallint, text, numeric, date),
  public.anular_cargo(bigint, text, boolean),
  public.registrar_pago_casa(smallint, smallint, numeric, date, text, text)
  from public, anon, authenticated;
grant execute on function
  privado.llevo_casas(),
  public.cargar_mantenimiento(date),
  public.agregar_cargo(smallint, text, numeric, date),
  public.anular_cargo(bigint, text, boolean),
  public.registrar_pago_casa(smallint, smallint, numeric, date, text, text)
  to authenticated;

-- ---------------------------------------------------------------- las 26 casas

-- Todas pagan $20,000 al mes. Se cambia en la app.
insert into public.casas (nombre, cuota, orden) select 'Casa ' || n, 20000, n from generate_series(1, 26) n;

commit;
