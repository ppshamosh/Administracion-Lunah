-- Morosidad y cargo automático del mantenimiento.
-- Se ejecuta una sola vez, después de la migración de caja chica.

begin;

-- ---------------------------------------------------------------- ajustes

create table public.ajustes_casas (
  id boolean primary key default true check (id),     -- una sola fila
  cargo_proximo date check (extract(day from cargo_proximo) = 1), -- siguiente mes por cargar; vacío: apagado
  datos_pago text not null default '' check (length(datos_pago) <= 500)
);
insert into public.ajustes_casas default values;

-- Vacío cuando lo cargó la app sola.
alter table public.cargos alter column creado_por drop not null;

-- ---------------------------------------------------------------- cargo del mes

-- p_reponer: a mano se puede volver a cargar un mes anulado; el automático respeta lo que se anuló.
create function privado.cargar_mes(p_mes date, p_reponer boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_lote uuid := gen_random_uuid(); v_cuantas integer;
begin
  insert into public.cargos (casa_id, periodo, concepto, monto, fecha, lote, creado_por)
  select c.id, p_mes,
    'Mantenimiento de ' || (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto',
      'septiembre','octubre','noviembre','diciembre'])[extract(month from p_mes)::int]
      || ' de ' || extract(year from p_mes)::int,
    c.cuota, p_mes, v_lote, auth.uid()
  from public.casas c
  where c.cuota > 0
    and (p_reponer or not exists (select 1 from public.cargos g where g.casa_id = c.id and g.periodo = p_mes))
  on conflict (casa_id, periodo) where anulado_en is null do nothing;
  get diagnostics v_cuantas = row_count;
  return v_cuantas;
end $$;

create or replace function public.cargar_mantenimiento(p_periodo date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_mes date := date_trunc('month', p_periodo)::date; v_cuantas integer;
begin
  perform privado.exigir(privado.llevo_casas(), 'No tienes permiso para cargar mantenimientos.');
  perform privado.exigir(v_mes <= date_trunc('month', now() at time zone 'America/Mexico_City') + interval '1 month',
    'Solo se puede cargar hasta el mes que sigue.');
  perform privado.exigir(exists (select 1 from public.casas where cuota > 0),
    'Primero escribe la cuota mensual de las casas.');
  v_cuantas := privado.cargar_mes(v_mes, true);
  perform privado.exigir(v_cuantas > 0, 'Ese mes ya estaba cargado a todas las casas.');
  return v_cuantas;
end $$;

-- Corre todos los días. Carga los meses que ya empezaron y siguen pendientes, así que
-- si un día no corre, al siguiente se pone al corriente sin duplicar nada.
create function privado.cargo_automatico() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_mes date; v_total integer := 0;
begin
  select cargo_proximo into v_mes from public.ajustes_casas for update;
  while v_mes <= (now() at time zone 'America/Mexico_City')::date loop
    v_total := v_total + privado.cargar_mes(v_mes, false);
    v_mes := (v_mes + interval '1 month')::date;
    update public.ajustes_casas set cargo_proximo = v_mes where id;
  end loop;
  return v_total;
end $$;

-- p_desde: primer mes que se cobra. Vacío lo apaga. Si ese mes ya empezó, se carga en este momento.
create function public.programar_cargo(p_desde date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_mes date := date_trunc('month', p_desde)::date;
  v_actual date := date_trunc('month', now() at time zone 'America/Mexico_City')::date;
begin
  perform privado.exigir(privado.llevo_casas(), 'No tienes permiso para programar el cargo.');
  perform privado.exigir(p_desde is null or
    v_mes between v_actual - interval '12 months' and v_actual + interval '12 months',
    'Elige un mes de este año o del que sigue.');
  update public.ajustes_casas set cargo_proximo = v_mes where id;
  return privado.cargo_automatico();
end $$;

-- ---------------------------------------------------------------- quién debe y desde cuándo

-- Los pagos cubren primero lo más antiguo: lo que falta es lo más reciente hasta completar el saldo.
create view public.v_deudores with (security_invoker = true) as
  with cargos as (
    select g.*, coalesce(sum(g.monto) over (partition by g.casa_id order by g.fecha desc, g.id desc
      rows between unbounded preceding and 1 preceding), 0) as posteriores
    from public.cargos g where g.anulado_en is null
  ), faltan as (
    select c.id as casa_id, g.id, g.fecha, g.periodo, g.concepto,
           least(g.monto, c.saldo - g.posteriores) as falta
    from public.v_casas c join cargos g on g.casa_id = c.id and g.posteriores < c.saldo
    union all
    select c.id, 0, null, null, 'Saldo anterior', c.saldo - coalesce(t.total, 0)
    from public.v_casas c
    left join (select casa_id, sum(monto) as total from cargos group by casa_id) t on t.casa_id = c.id
    where c.saldo > coalesce(t.total, 0)
  )
  select c.id, c.nombre, c.propietario, c.telefono, c.orden, c.saldo, c.ultimo_pago, f.pendiente
  from public.v_casas c
  join lateral (
    select jsonb_agg(jsonb_build_object('fecha', x.fecha, 'periodo', x.periodo, 'concepto', x.concepto,
      'falta', x.falta) order by x.fecha nulls first, x.id) as pendiente
    from faltan x where x.casa_id = c.id
  ) f on true
  where c.saldo > 0;

-- ---------------------------------------------------------------- seguridad

alter table public.ajustes_casas enable row level security;
create policy ver on public.ajustes_casas for select to authenticated using ((select privado.llevo_casas()));
create policy editar on public.ajustes_casas for update to authenticated
  using ((select privado.llevo_casas())) with check ((select privado.llevo_casas()));

revoke all on public.ajustes_casas, public.v_deudores from public, anon, authenticated;
grant select on public.ajustes_casas, public.v_deudores to authenticated;
grant update (datos_pago) on public.ajustes_casas to authenticated;

revoke all on function privado.cargar_mes(date, boolean), privado.cargo_automatico(), public.programar_cargo(date)
  from public, anon, authenticated;
grant execute on function public.programar_cargo(date) to authenticated;

-- ---------------------------------------------------------------- reloj

-- Todos los días a las 12:10 de la noche en México (06:10 UTC). El Postgres de pruebas no trae pg_cron.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('cargo-mantenimiento', '10 6 * * *', 'select privado.cargo_automatico()');
  end if;
end $$;

commit;
