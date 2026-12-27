-- Prueba las reglas de permisos y de dinero. Se detiene en la primera que falle.
\set ON_ERROR_STOP on
create schema prueba; grant usage on schema prueba to authenticated, anon;
create function prueba.soy(p text) returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select id from auth.users where email = p || '@x.mx'))::text, false);
end $$;
create function prueba.falla(p_sql text, p_esperado text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_esperado || '%' then
      raise exception 'Falló con otro error: % (esperaba %)', sqlerrm, p_esperado; end if;
    return;
  end;
  raise exception 'Debió fallar: %', p_sql;
end $$;
create function prueba.igual(a anyelement, b anyelement, que text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception '%: % <> %', que, a, b; end if; end $$;
create function prueba.sube(p_id uuid, p_area int, p_monto numeric) returns void language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name) values ('comprobantes', p_id || '/a.pdf');
  perform public.crear_solicitud(p_id, p_area::smallint, 'Cloro', 'Proveedor', p_monto, '2026-12-01', null, '',
    jsonb_build_array(jsonb_build_object('ruta', p_id || '/a.pdf', 'nombre', 'a.pdf')));
end $$;

insert into auth.users (email) values ('admin@x.mx');
insert into auth.users (email) select u || '@x.mx' from unnest(array['cap','teso','aut1','aut2','nomina','nuevo']) u;
select prueba.igual((select count(*) from public.perfiles where activo), 1::bigint, 'solo la primera queda activa');

set role anon;
select prueba.falla('select * from public.solicitudes', 'permission denied');
select prueba.falla('select * from public.v_cuentas', 'permission denied');
select prueba.falla($$select public.cancelar_solicitud(gen_random_uuid(), 'x')$$, 'permission denied');
set role authenticated;

-- Quien no está activo no ve ni cambia nada.
select prueba.soy('nuevo');
select prueba.igual((select count(*) from public.areas), 0::bigint, 'inactivo ve áreas');
select prueba.igual((select count(*) from public.perfiles), 1::bigint, 'inactivo solo se ve a sí mismo');
with u as (update public.perfiles set activo = true, es_admin = true returning 1)
  select prueba.igual((select count(*) from u), 0::bigint, 'inactivo se dio permisos');

select prueba.soy('admin');
select prueba.falla($$update public.perfiles set es_admin = false where correo = 'admin@x.mx'$$, 'al menos una persona');
update public.perfiles set activo = true where correo <> 'nuevo@x.mx';
update public.perfiles set es_captura = true where correo = 'cap@x.mx';
update public.perfiles set es_tesorero = true where correo = 'teso@x.mx';
insert into public.area_autorizadores select 1, id from public.perfiles where correo in ('aut1@x.mx','aut2@x.mx');
insert into public.area_autorizadores select 2, id from public.perfiles where correo = 'nomina@x.mx';

-- Subir
select prueba.soy('aut1');
select prueba.falla($$insert into storage.objects (bucket_id, name) values ('comprobantes','x/a.pdf')$$, 'row-level security');
select prueba.falla($$select public.crear_solicitud(gen_random_uuid(), 1::smallint, 'a','b',1,'2026-01-01',null,'','[]')$$, 'No tienes permiso');
select prueba.soy('cap');
select prueba.falla($$select public.crear_solicitud(gen_random_uuid(), 1::smallint, 'a','b',1,'2026-01-01',null,'','[]')$$, 'al menos un comprobante');
select prueba.falla($$select public.crear_solicitud('00000000-0000-0000-0000-000000000009', 1::smallint, 'a','b',1,'2026-01-01',null,'','[{"ruta":"00000000-0000-0000-0000-000000000009/no.pdf"}]')$$, 'no terminó de subir');
select prueba.sube('00000000-0000-0000-0000-000000000001', 1, 1000.50);
select prueba.sube('00000000-0000-0000-0000-000000000002', 2, 8000);
select prueba.falla($$insert into public.solicitudes (id) values (gen_random_uuid())$$, 'permission denied');
select prueba.falla($$update public.solicitudes set estado = 'autorizado'$$, 'permission denied');
select prueba.igual((select count(*) from public.v_cuentas), 0::bigint, 'administradora ve cuentas');

-- Cada quien ve solo su área, archivos incluidos
select prueba.soy('aut1');
select prueba.igual((select array_agg(area_id) from public.solicitudes), array[1]::smallint[], 'aut1 ve otra área');
select prueba.igual((select count(*) from storage.objects), 1::bigint, 'aut1 ve archivos ajenos');
select prueba.igual((select count(*) from public.historial), 1::bigint, 'aut1 ve historial ajeno');
select prueba.falla($$select public.decidir_solicitud('00000000-0000-0000-0000-000000000002', 1::smallint, true)$$, 'No autorizas');
select prueba.falla($$select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, false, ' ')$$, 'motivo del rechazo');

-- Rechazar, corregir y no autorizar una versión vieja
select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, false, 'Monto mal');
select prueba.soy('cap');
select public.corregir_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, 'Cloro','Proveedor',900,'2026-12-01',null,'','[]');
select prueba.soy('teso');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, '2026-12-02','cheque','1','[]')$$, 'ya está autorizado');
select prueba.soy('admin');
update public.areas set autorizaciones_requeridas = 2 where id = 1;
select prueba.soy('aut1');
select prueba.falla($$select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, true)$$, 'se corrigió');
select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 2::smallint, true);
select prueba.falla($$select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 2::smallint, true)$$, 'Ya habías');
select prueba.igual((select estado from public.solicitudes where area_id=1), 'pendiente', 'faltaba la segunda');
select prueba.soy('aut2');
select public.decidir_solicitud('00000000-0000-0000-0000-000000000001', 2::smallint, true);
select prueba.igual((select estado from public.solicitudes where area_id=1), 'autorizado', 'con dos queda autorizado');

-- Pagar
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, '2026-12-02','cheque','1','[]')$$, 'Solo tesorería');
select prueba.falla($$select public.registrar_movimiento(1::smallint,'ingreso',5,'2026-12-01','x','')$$, 'Solo tesorería');
select prueba.soy('teso');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 3::smallint, '2026-12-02','cheque','1','[]')$$, 'forma de pago');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 3::smallint, '2026-12-02','efectivo','','[]')$$, 'suficiente efectivo');
select public.registrar_movimiento(1::smallint,'ingreso',5000,'2026-12-01','Cuotas','');
select public.traspasar(1::smallint, 3::smallint, 1000, '2026-12-01', 'Retiro');
select prueba.falla($$select public.traspasar(3::smallint, 1::smallint, 1000.01, '2026-12-01', '')$$, 'suficiente efectivo');
select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 3::smallint, '2026-12-02','efectivo','','[]');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, '2026-12-02','cheque','1','[]')$$, 'ya está autorizado');
select prueba.igual((select array_agg(saldo order by id) from public.v_cuentas), array[4000,0,100]::numeric[], 'saldos tras pagar');

-- Anular
select prueba.falla($$select public.anular_movimiento((select id from public.movimientos where cuenta_id=3 and tipo='ingreso'),'x')$$, 'suficiente efectivo');
select public.anular_movimiento((select id from public.movimientos where solicitud_id is not null), 'Pago equivocado');
select prueba.igual((select estado from public.solicitudes where area_id=1), 'autorizado', 'vuelve a por pagar');
select public.anular_movimiento((select id from public.movimientos where cuenta_id=3 and tipo='ingreso'),'Error');
select prueba.igual((select array_agg(saldo order by id) from public.v_cuentas), array[5000,0,0]::numeric[], 'traspaso anulado en ambas');
select prueba.falla($$select public.anular_movimiento((select min(id) from public.movimientos where anulado_en is not null),'x')$$, 'ya estaba anulado');
select public.pagar_solicitud('00000000-0000-0000-0000-000000000001', 1::smallint, '2026-12-03','cheque','101','[]');
select prueba.igual((select saldo from public.v_movimientos order by fecha desc, id desc limit 1), 4100.00, 'saldo corrido');
select prueba.falla($$delete from public.movimientos$$, 'permission denied');
select prueba.falla($$update public.cuentas set saldo_inicial = -1 where tipo='caja'$$, 'suficiente efectivo');

-- Bajar el requisito libera lo que ya tenía autorizaciones
reset role; update public.areas set autorizaciones_requeridas = 2 where id = 2; set role authenticated;
select prueba.soy('nomina');
select public.decidir_solicitud('00000000-0000-0000-0000-000000000002', 1::smallint, true);
select prueba.igual((select estado from public.solicitudes), 'pendiente', 'nómina pide dos');
select prueba.soy('admin');
update public.areas set autorizaciones_requeridas = 1 where id = 2;
select prueba.igual((select estado from public.solicitudes where area_id=2), 'autorizado', 'liberado');

-- Desactivar quita el acceso
update public.perfiles set activo = false where correo = 'teso@x.mx';
select prueba.soy('teso');
select prueba.igual((select count(*) from public.v_cuentas), 0::bigint, 'desactivado ve cuentas');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000002', 1::smallint, '2026-12-02','cheque','1','[]')$$, 'Solo tesorería');
reset role;
\echo TODAS LAS REGLAS PASAN
