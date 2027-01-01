import { useState } from 'react'
import { Link } from 'react-router'
import { descargarCsv, dinero, fecha, hoy, mesLargo, pedir, sb, sumar, useDatos, type Ajustes, type Casa } from '../lib'
import { Aviso, Campo, CampoMonto, Cargando, Dialogo, Formulario } from '../ui'

export const Saldo = ({ n }: { n: number }) => (
  <span className={`chip ${n > 0 ? 'rechazado' : 'pagado'}`}>{n > 0 ? 'Debe' : n < 0 ? 'A favor' : 'Al corriente'}</span>
)

export function Casas() {
  const [abierto, setAbierto] = useState<'mes' | 'cuota' | 'cargo' | 'auto' | null>(null)
  const [aviso, setAviso] = useState('')
  const mes = hoy().slice(0, 7)
  const { datos, error, recargar } = useDatos(async () => {
    const [casas, delMes, ajustes] = await Promise.all([
      pedir<Casa[]>(sb.from('v_casas').select('*').order('orden')),
      pedir<{ casa_id: number }[]>(sb.from('cargos').select('casa_id').eq('periodo', `${mes}-01`).is('anulado_en', null)),
      pedir<Ajustes>(sb.from('ajustes_casas').select('*').single()),
    ])
    return { casas, delMes, ajustes }
  }, [mes])
  if (!datos) return <Cargando error={error} />

  const { casas, delMes, ajustes } = datos
  const conCuota = casas.filter((c) => c.cuota > 0)
  const faltan = conCuota.filter((c) => !delMes.some((g) => g.casa_id === c.id))
  const deben = casas.filter((c) => c.saldo > 0)
  const aFavor = casas.filter((c) => c.saldo < 0)
  const listo = (texto: string) => { setAbierto(null); setAviso(texto); recargar() }

  return (
    <>
      <header className="titulo">
        <h1>Casas</h1>
        <button className="boton" onClick={() => setAbierto('mes')}>Cargar mantenimiento</button>
      </header>
      <Aviso>{error}</Aviso>
      {aviso && <p className="hecho" role="status">{aviso}</p>}
      {!conCuota.length
        ? <p className="vacio">Para empezar, escribe la <button className="enlace" onClick={() => setAbierto('cuota')}>cuota mensual</button>. Si una casa paga distinto o ya debía algo, ábrela y cámbialo ahí.</p>
        : faltan.length > 0 && <p className="vacio">Falta cargar el mantenimiento de {mesLargo(mes)} a {faltan.length === 1 ? faltan[0].nombre : `${faltan.length} casas`}.</p>}
      <div className="saldos">
        <Link to="/casas/deben"><span>Por cobrar</span><b className="cifra">{dinero(sumar(deben.map((c) => c.saldo)))}</b><small>{deben.length} {deben.length === 1 ? 'casa debe' : 'casas deben'}. Ver cuáles</small></Link>
        <div><span>Al corriente</span><b className="cifra">{casas.length - deben.length} de {casas.length}</b><small>casas</small></div>
        <div><span>Saldo a favor</span><b className="cifra">{dinero(sumar(aFavor.map((c) => -c.saldo)))}</b><small>pagos adelantados</small></div>
      </div>
      <section>
        <div className="acciones">
          <button className="boton suave" onClick={() => setAbierto('cuota')}>Cuota mensual</button>
          <button className="boton suave" onClick={() => setAbierto('cargo')}>Cargo extraordinario</button>
          <button className="boton suave" onClick={() => descargarCsv(`Casas ${hoy()}`, [
            ['Casa', 'Propietario', 'Teléfono', 'Correo', 'Cuota mensual', 'Último pago', 'Saldo (positivo: debe)'],
            ...casas.map((c) => [c.nombre, c.propietario, c.telefono, c.correo, c.cuota, c.ultimo_pago ?? '', c.saldo]),
          ])}>Descargar para Excel</button>
        </div>
        <p className="tenue">{ajustes.cargo_proximo
          ? <>El mantenimiento se carga solo. El siguiente es el {fecha(ajustes.cargo_proximo)}.</>
          : 'El cargo automático está apagado.'}{' '}
          <button className="enlace" onClick={() => setAbierto('auto')}>{ajustes.cargo_proximo ? 'Cambiar' : 'Encender'}</button></p>
        <ul className="lista">
          {casas.map((c) => (
            <li key={c.id}>
              <Link to={`/casas/${c.id}`}>
                <div>
                  <strong>{c.nombre}</strong>
                  {c.propietario && <span>{c.propietario}</span>}
                  <small>{c.cuota > 0 ? `Cuota ${dinero(c.cuota)}` : 'Sin cuota'} · {c.ultimo_pago ? `Último pago ${fecha(c.ultimo_pago)}` : 'Sin pagos'}</small>
                </div>
                <div className="derecha">
                  <b className="cifra">{dinero(Math.abs(c.saldo))}</b>
                  <Saldo n={c.saldo} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {abierto === 'mes' && (
        <Dialogo titulo="Cargar mantenimiento" cerrar={() => setAbierto(null)}>
          <Formulario boton="Cargar a las casas" alEnviar={async (d) => {
            const m = String(d.get('mes'))
            const n = await pedir<number>(sb.rpc('cargar_mantenimiento', { p_periodo: `${m}-01` }))
            listo(`Se cargó el mantenimiento de ${mesLargo(m)} a ${n} ${n === 1 ? 'casa' : 'casas'}.`)
          }}>
            <p>A cada casa se le suma su cuota del mes: {conCuota.length} casas, {dinero(sumar(conCuota.map((c) => c.cuota)))} en total.</p>
            <p className="tenue">Las que ya tengan ese mes no se cargan dos veces.</p>
            <Campo etiqueta="Mes"><input name="mes" type="month" required pattern="\d{4}-\d{2}" defaultValue={mes} /></Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto === 'auto' && (
        <Dialogo titulo="Cargo automático" cerrar={() => setAbierto(null)}>
          <Formulario boton={ajustes.cargo_proximo ? 'Guardar' : 'Encender'} alEnviar={async (d) => {
            const m = String(d.get('mes'))
            const n = await pedir<number>(sb.rpc('programar_cargo', { p_desde: `${m}-01` }))
            listo(n ? `El cargo automático quedó encendido y se cargaron ${n} mantenimientos.` : 'El cargo automático quedó encendido.')
          }}>
            <p>El día 1 de cada mes se le suma a cada casa su cuota: {conCuota.length} casas, {dinero(sumar(conCuota.map((c) => c.cuota)))} en total.</p>
            <Campo etiqueta="Primer mes que se carga solo" ayuda="Si ese mes ya empezó, se carga en este momento, junto con los que sigan hasta hoy. Lo ya cargado o anulado no se repite.">
              <input name="mes" type="month" required pattern="\d{4}-\d{2}" defaultValue={ajustes.cargo_proximo?.slice(0, 7) ?? mes} />
            </Campo>
          </Formulario>
          {ajustes.cargo_proximo && (
            <Formulario boton="Apagar cargo automático" peligro alEnviar={async () => {
              await pedir(sb.rpc('programar_cargo', { p_desde: null }))
              listo('El cargo automático quedó apagado. Lo ya cargado no cambia.')
            }}>{null}</Formulario>
          )}
        </Dialogo>
      )}
      {abierto === 'cuota' && (
        <Dialogo titulo="Cuota mensual" cerrar={() => setAbierto(null)}>
          <Formulario boton={`Poner a las ${casas.length} casas`} alEnviar={async (d) => {
            await pedir(sb.from('casas').update({ cuota: d.get('cuota') }).gt('id', 0))
            listo('Se guardó la cuota mensual de todas las casas.')
          }}>
            <p className="tenue">Se pone la misma cuota a todas y cuenta para los meses que cargues después. Lo ya cargado no cambia. Si una casa paga distinto, ábrela y cámbiala ahí.</p>
            <CampoMonto nombre="cuota" etiqueta="Cuota mensual" />
          </Formulario>
        </Dialogo>
      )}
      {abierto === 'cargo' && (
        <Dialogo titulo="Cargo extraordinario" cerrar={() => setAbierto(null)}>
          <Formulario boton="Agregar cargo" alEnviar={async (d) => {
            await pedir(sb.rpc('agregar_cargo', {
              p_casa: d.get('casa') ? Number(d.get('casa')) : null, p_concepto: d.get('concepto'),
              p_monto: d.get('monto'), p_fecha: d.get('fecha') }))
            listo('Se agregó el cargo.')
          }}>
            <Campo etiqueta="Se carga a">
              <select name="casa"><option value="">Todas las casas</option>
                {casas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
            </Campo>
            <CamposCargo />
          </Formulario>
        </Dialogo>
      )}
    </>
  )
}

export const CamposCargo = () => (
  <>
    <Campo etiqueta="Concepto"><input name="concepto" required maxLength={200} placeholder="Cuota para pintar la fachada" /></Campo>
    <div className="par">
      <CampoMonto etiqueta="Monto por casa" />
      <Campo etiqueta="Fecha"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
    </div>
  </>
)
