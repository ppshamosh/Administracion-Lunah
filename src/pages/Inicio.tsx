import { Link } from 'react-router'
import { dinero, pedir, sb, sumar, useApp, useDatos, type Caja, type Cuenta, type Solicitud } from '../lib'
import { SaldoCaja } from './Caja'
import { Aviso, Cargando, ListaSolicitudes } from '../ui'

export function Inicio() {
  const { yo, misAreas } = useApp()
  const { datos, error } = useDatos(async () => {
    const [abiertas, votos, cuentas, cajas] = await Promise.all([
      pedir<Solicitud[]>(sb.from('solicitudes').select('*').in('estado', ['pendiente', 'autorizado', 'rechazado'])
        .order('fecha_limite', { nullsFirst: false }).order('folio')),
      pedir<{ solicitud_id: string; ronda: number }[]>(
        sb.from('autorizaciones').select('solicitud_id, ronda, solicitudes!inner(estado)')
          .eq('usuario_id', yo.id).eq('solicitudes.estado', 'pendiente')),
      yo.es_tesorero ? pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')) : [],
      yo.es_caja ? pedir<Caja[]>(sb.from('v_cajas').select('*').eq('usuario_id', yo.id)) : [],
    ])
    return { abiertas, votos, cuentas, caja: cajas[0] }
  }, [yo.id])
  if (!datos) return <Cargando error={error} />

  const de = (estado: string) => datos.abiertas.filter((s) => s.estado === estado)
  const porAutorizar = de('pendiente').filter((s) => misAreas.some((a) => a.id === s.area_id)
    && !datos.votos.some((v) => v.solicitud_id === s.id && v.ronda === s.ronda))
  const porPagar = de('autorizado')
  const sube = yo.es_captura || yo.es_caja
  const sinTarea = !sube && !yo.es_tesorero && !misAreas.length

  return (
    <>
      <header className="titulo">
        <h1>Hola, {yo.nombre.split(' ')[0]}</h1>
        {sube && <Link className="boton" to="/comprobantes/nuevo">Subir comprobante</Link>}
      </header>
      <Aviso>{error}</Aviso>
      {sinTarea && <p className="vacio">{yo.es_admin
        ? <>Empieza en <Link to="/configuracion">Configurar</Link>: ahí decides quién sube comprobantes, quién autoriza cada área y quién paga.</>
        : 'Todavía no tienes una función asignada. Pídela a quien configura la app.'}</p>}
      {datos.caja && (
        <section className="saldos">
          <Link to={`/caja?persona=${yo.id}`}><SaldoCaja caja={datos.caja} mia /></Link>
        </section>
      )}
      {yo.es_tesorero && (
        <section className="saldos">
          {datos.cuentas.map((c) => (
            <Link key={c.id} to={`/tesoreria?cuenta=${c.id}`}>
              <span>{c.nombre}</span><b className={c.saldo < 0 ? 'cifra negativo' : 'cifra'}>{dinero(c.saldo)}</b>
            </Link>
          ))}
        </section>
      )}
      {misAreas.length > 0 && (
        <section>
          <h2>Esperan tu autorización <span className="cuenta">{porAutorizar.length}</span></h2>
          <ListaSolicitudes lista={porAutorizar} vacio="No tienes nada por autorizar." />
        </section>
      )}
      {yo.es_tesorero && (
        <section>
          <h2>Listos para pagar <span className="cuenta">{porPagar.length}</span>
            <span className="total cifra">{dinero(sumar(porPagar.map((s) => s.monto)))}</span></h2>
          <ListaSolicitudes lista={porPagar} vacio="No hay pagos autorizados pendientes." />
        </section>
      )}
      {sube && (
        <>
          <section>
            <h2>Rechazados, por corregir <span className="cuenta">{de('rechazado').length}</span></h2>
            <ListaSolicitudes lista={de('rechazado')} vacio="Nada por corregir." />
          </section>
          <section>
            <h2>En espera de autorización <span className="cuenta">{de('pendiente').length}</span></h2>
            <ListaSolicitudes lista={de('pendiente')} vacio="No hay comprobantes en espera." />
          </section>
        </>
      )}
    </>
  )
}
