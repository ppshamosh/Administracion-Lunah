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
insert into auth.users (email) select u || '@x.mx' from unnest(array['cap','teso','aut1','aut2','nomina','caja','nuevo']) u;
select prueba.igual((select count(*) from public.perfiles where activo), 1::bigint, 'solo la primera queda activa');

set role anon;
select prueba.falla('select * from public.solicitudes', 'permission denied');
select prueba.falla('select * from public.v_cuentas', 'permission denied');
select prueba.falla('select * from public.v_casas', 'permission denied');
select prueba.falla('select * from public.v_cajas', 'permission denied');
select prueba.falla($$select public.cargar_mantenimiento('2026-12-01')$$, 'permission denied');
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

-- Casas: cargos, pagos y estado de cuenta
select prueba.soy('aut1');
select prueba.igual((select count(*) from public.v_casas), 0::bigint, 'quien autoriza ve adeudos');
select prueba.falla($$select public.cargar_mantenimiento('2026-12-01')$$, 'No tienes permiso');
select prueba.falla($$select public.agregar_cargo(1::smallint, 'x', 1, '2026-12-01')$$, 'No tienes permiso');
select prueba.falla($$select public.anular_cargo(1, 'x')$$, 'No tienes permiso');
select prueba.soy('cap');
select prueba.igual((select count(*) from public.v_casas), 26::bigint, 'son 26 casas');
select prueba.igual((select sum(cuota) from public.casas), 520000.00, 'cuota de 20,000 cada una');
update public.casas set cuota = 0 where id > 0;
select prueba.falla($$select public.cargar_mantenimiento('2026-12-01')$$, 'cuota mensual');
update public.casas set cuota = 1500 where id > 0;
update public.casas set cuota = 0 where id = 26;
update public.casas set saldo_inicial = 200 where id = 1;
select prueba.falla($$select public.cargar_mantenimiento((now() + interval '3 months')::date)$$, 'mes que sigue');
select prueba.igual(public.cargar_mantenimiento('2026-11-20'), 25, 'carga a las que tienen cuota');
select prueba.igual((select count(distinct lote) from public.cargos), 1::bigint, 'el mes se carga en un solo lote');
select prueba.falla($$select public.cargar_mantenimiento('2026-11-01')$$, 'ya estaba cargado');
update public.casas set cuota = 1000 where id = 26;
select prueba.igual(public.cargar_mantenimiento('2026-11-01'), 1, 'completa la que faltaba');
select prueba.igual((select concepto from public.cargos limit 1), 'Mantenimiento de noviembre de 2026', 'concepto');
select prueba.falla($$insert into public.cargos (casa_id) values (1)$$, 'permission denied');
select prueba.falla($$select public.registrar_pago_casa(1::smallint, 1::smallint, 5, '2026-12-01', '', '')$$, 'Solo tesorería');
select prueba.soy('teso');
select public.registrar_pago_casa(1::smallint, 1::smallint, 2000, '2026-12-05', '', 'SPEI 1');
select prueba.igual((select saldo from public.v_casas where id = 1), -300.00, 'pagó de más y queda a favor');
select prueba.igual((select saldo from public.v_cuentas where id = 1), 6100.00, 'el pago entra a la chequera');
select prueba.soy('cap');
select prueba.igual((select array_agg(saldo order by fecha) from public.v_estado_casa where casa_id = 1),
  array[1700, -300]::numeric[], 'saldo corrido de la casa');
select prueba.igual((select count(*) from public.movimientos), 1::bigint, 'administradora solo ve pagos de casas');
select public.agregar_cargo(null, 'Pintura', 100, '2026-12-10');
select public.agregar_cargo(2::smallint, 'Recargo', 50, '2026-12-10');
select prueba.igual((select sum(saldo) from public.v_casas where id in (1, 2)), 1450.00, 'cargos a todas y a una');
select public.anular_cargo((select id from public.cargos where concepto = 'Pintura' and casa_id = 1), 'Error', true);
select prueba.igual((select sum(saldo) from public.v_casas where id in (1, 2)), 1250.00, 'anulado en todas');
select prueba.falla($$select public.anular_cargo((select id from public.cargos where concepto = 'Pintura' and casa_id = 2), 'x')$$, 'ya estaba anulado');
select public.anular_cargo((select id from public.cargos where periodo is not null and casa_id = 3), 'Error');
select prueba.igual(public.cargar_mantenimiento('2026-11-01'), 1, 'lo anulado se puede volver a cargar');
select prueba.soy('teso');
select public.anular_movimiento((select id from public.movimientos where casa_id = 1), 'Rebotó');
select prueba.igual((select saldo from public.v_casas where id = 1), 1700.00, 'anular el pago regresa el adeudo');
select prueba.igual((select saldo from public.v_cuentas where id = 1), 4100.00, 'y sale de la chequera');

-- Morosidad: los pagos cubren primero lo más antiguo
select prueba.soy('aut1');
select prueba.igual((select count(*) from public.v_deudores), 0::bigint, 'quien autoriza ve deudores');
select prueba.igual((select count(*) from public.ajustes_casas), 0::bigint, 'quien autoriza ve ajustes');
select prueba.falla($$select public.programar_cargo('2026-12-01')$$, 'No tienes permiso');
select prueba.falla($$select privado.cargo_automatico()$$, 'permission denied');
select prueba.soy('teso');
select prueba.igual((select pendiente #>> '{0,concepto}' from public.v_deudores where id = 1), 'Saldo anterior', 'lo primero es el saldo anterior');
select public.registrar_pago_casa(1::smallint, 1::smallint, 500, '2026-12-06', '', '');
select prueba.igual((select jsonb_array_length(pendiente) from public.v_deudores where id = 1), 1, 'el pago cubrió el saldo anterior');
select prueba.igual((select (pendiente #>> '{0,falta}')::numeric from public.v_deudores where id = 1), 1200.00, 'y parte de noviembre');
select public.registrar_pago_casa(1::smallint, 1::smallint, 1200, '2026-12-07', '', '');
select prueba.igual((select count(*) from public.v_deudores where id = 1), 0::bigint, 'al corriente ya no aparece');
select prueba.igual((select count(*) from public.v_deudores d where saldo <>
  (select sum((x ->> 'falta')::numeric) from jsonb_array_elements(pendiente) x)), 0::bigint, 'lo pendiente suma el saldo');
select public.anular_movimiento(id, 'Prueba') from (select id from public.movimientos where casa_id = 1 and anulado_en is null offset 0) x;

-- Cargo automático
select prueba.soy('cap');
select prueba.igual(public.programar_cargo(null), 0, 'apagado no carga nada');
select public.anular_cargo((select id from public.cargos where periodo = '2026-11-01' and casa_id = 4 and anulado_en is null), 'Exenta');
select prueba.falla($$update public.ajustes_casas set cargo_proximo = null$$, 'permission denied');
select prueba.falla($$select public.programar_cargo((now() - interval '3 years')::date)$$, 'Elige un mes');
create temp table t_mes as select date_trunc('month', now() at time zone 'America/Mexico_City')::date as m;
select prueba.igual(public.programar_cargo((select (m + interval '1 month')::date from t_mes)), 0, 'un mes futuro no se carga todavía');
select public.anular_cargo(id, 'Limpia') from (select id from public.cargos where periodo = (select m from t_mes) and anulado_en is null offset 0) x;
select prueba.igual((select public.programar_cargo((m - interval '1 month')::date) from t_mes) > 0, true, 'se pone al corriente');
select prueba.igual((select cargo_proximo from public.ajustes_casas), (select (m + interval '1 month')::date from t_mes), 'queda listo para el mes que sigue');
select prueba.igual((select count(*) from public.cargos where periodo = (select m from t_mes) and anulado_en is null), 26::bigint, 'todas con el mes actual');
select public.anular_cargo((select id from public.cargos where periodo = (select m from t_mes) and casa_id = 5 and anulado_en is null), 'Exenta');
select prueba.igual(public.programar_cargo((select m from t_mes)), 0, 'no repone lo anulado ni duplica');
reset role;
update public.ajustes_casas set cargo_proximo = (select m from t_mes);
delete from public.cargos where periodo = (select m from t_mes);
select set_config('request.jwt.claims', '', false);
select prueba.igual(privado.cargo_automatico(), 26, 'el reloj carga sin sesión');
select prueba.igual(privado.cargo_automatico(), 0, 'correr dos veces no duplica');
select prueba.igual((select count(*) from public.cargos where creado_por is null), 26::bigint, 'queda como automático');
set role authenticated;

-- Caja chica: se entrega dinero, los gastos se autorizan y el saldo queda a favor o en contra
reset role;
create function prueba.gasta(p_id uuid, p_area int, p_monto numeric, p_fecha date) returns void language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name) values ('comprobantes', p_id || '/a.jpg');
  perform public.crear_solicitud(p_id, p_area::smallint, 'Focos', 'Tlapalería', p_monto, p_fecha, '2026-12-30', '',
    jsonb_build_array(jsonb_build_object('ruta', p_id || '/a.jpg', 'nombre', 'a.jpg')), true);
end $$;
create function prueba.caja() returns numeric language sql as $$
  select saldo from public.v_cajas where nombre = 'caja' $$;
set role authenticated;
select prueba.soy('cap');
select prueba.falla($$select prueba.gasta(gen_random_uuid(), 1, 10, '2026-12-10')$$, 'No llevas caja chica');
select prueba.soy('admin');
update public.perfiles set es_caja = true where correo in ('caja@x.mx', 'nomina@x.mx');
select prueba.soy('caja');
select prueba.igual((select count(*) from public.solicitudes), 0::bigint, 'quien lleva caja ve comprobantes ajenos');
select prueba.igual((select count(*) from public.v_cajas), 1::bigint, 'quien lleva caja ve otras cajas');
select prueba.falla($$select prueba.sube(gen_random_uuid(), 1, 10)$$, 'No tienes permiso');
select prueba.falla($$select public.mover_caja(auth.uid(), 1::smallint, 'entrega', 5, '2026-12-09', '')$$, 'Solo tesorería');
select prueba.falla($$select public.fijar_saldo_caja(auth.uid(), 5)$$, 'Solo tesorería');
select prueba.falla($$insert into public.cajas values (auth.uid(), 5)$$, 'permission denied');
select prueba.soy('teso');
select public.mover_caja((select usuario_id from public.v_cajas where nombre = 'caja'), 1::smallint, 'entrega', 1000, '2026-12-09', 'Cheque 7');
select prueba.igual((select saldo from public.v_cuentas where id = 1), 3100.00, 'la entrega sale de la chequera');
select prueba.falla($$select public.mover_caja((select id from public.perfiles where nombre = 'cap'), 1::smallint, 'entrega', 5, '2026-12-09', '')$$, 'no lleva caja');
select prueba.falla($$select public.mover_caja((select usuario_id from public.v_cajas where nombre = 'caja'), 3::smallint, 'entrega', 5, '2026-12-09', '')$$, 'suficiente efectivo');
select prueba.soy('caja');
select prueba.gasta('00000000-0000-0000-0000-000000000011', 3, 300, '2026-12-10');
select prueba.gasta('00000000-0000-0000-0000-000000000012', 3, 900, '2026-12-11');
select prueba.igual(prueba.caja(), 1000.00, 'lo pendiente no descuenta');
select prueba.igual((select por_autorizar from public.v_cajas), 1200.00, 'por autorizar');
select prueba.igual((select count(*) from public.archivos), 2::bigint, 've sus archivos');
select prueba.igual((select count(*) from public.solicitudes where fecha_limite is not null), 0::bigint, 'lo ya pagado no tiene fecha límite');
reset role; insert into public.area_autorizadores select 3, id from public.perfiles where correo = 'aut1@x.mx'; set role authenticated;
select prueba.soy('aut1');
select prueba.igual((select count(*) from public.v_cajas), 0::bigint, 'quien autoriza ve saldos de caja');
select prueba.igual((select count(*) from public.v_estado_caja), 0::bigint, 'quien autoriza ve estados de caja');
select public.decidir_solicitud('00000000-0000-0000-0000-000000000011', 1::smallint, true);
select public.decidir_solicitud('00000000-0000-0000-0000-000000000012', 1::smallint, false, 'No se lee');
select prueba.soy('caja');
select prueba.igual(prueba.caja(), 700.00, 'lo autorizado descuenta');
select public.corregir_solicitud('00000000-0000-0000-0000-000000000012', 3::smallint, 'Focos','Tlapalería',950,'2026-12-11',null,'','[]');
select prueba.falla($$select public.corregir_solicitud('00000000-0000-0000-0000-000000000002', 3::smallint, 'x','x',1,'2026-12-11',null,'','[]')$$, 'No tienes permiso');
select prueba.falla($$select public.cancelar_solicitud('00000000-0000-0000-0000-000000000002', 'x')$$, 'No tienes permiso');
select prueba.soy('aut1');
select public.decidir_solicitud('00000000-0000-0000-0000-000000000012', 2::smallint, true);
select prueba.soy('caja');
select prueba.igual(prueba.caja(), -250.00, 'gastó de más y se le debe');
select prueba.igual((select array_agg(saldo order by fecha, orden, id) from public.v_estado_caja), array[1000, 700, -250]::numeric[], 'saldo corrido de la caja');
select prueba.soy('teso');
select prueba.falla($$select public.pagar_solicitud('00000000-0000-0000-0000-000000000012', 1::smallint, '2026-12-12','cheque','1','[]')$$, 'ya está autorizado');
select public.mover_caja((select usuario_id from public.v_cajas where nombre = 'caja'), 1::smallint, 'entrega', 300, '2026-12-12', '');
select public.mover_caja((select usuario_id from public.v_cajas where nombre = 'caja'), 1::smallint, 'devolucion', 20, '2026-12-13', '');
select prueba.igual(prueba.caja(), 30.00, 'repuesto y devuelto');
select prueba.igual((select saldo from public.v_cuentas where id = 1), 2820.00, 'la chequera cuadra');
select public.anular_movimiento((select max(id) from public.movimientos where caja_de is not null), 'Error');
select prueba.igual(prueba.caja(), 50.00, 'anular la devolución');
select public.fijar_saldo_caja((select usuario_id from public.v_cajas where nombre = 'caja'), -10);
select public.fijar_saldo_caja((select usuario_id from public.v_cajas where nombre = 'caja'), 100);
select prueba.igual(prueba.caja(), 150.00, 'saldo inicial');
select prueba.soy('caja');
select public.cancelar_solicitud('00000000-0000-0000-0000-000000000011', 'Duplicado');
select prueba.igual(prueba.caja(), 450.00, 'cancelar regresa el gasto al saldo');
select prueba.soy('admin');
update public.perfiles set es_caja = false where correo in ('caja@x.mx', 'nomina@x.mx');
select prueba.igual((select array_agg(nombre) from public.v_cajas), array['caja'], 'sigue visible la caja con registros');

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
