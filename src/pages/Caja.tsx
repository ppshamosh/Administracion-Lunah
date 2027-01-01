import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { descargarCsv, dinero, fecha, hoy, pedir, sb, useApp, useDatos, type Caja as TCaja, type Cuenta, type RenglonCaja, type Solicitud } from '../lib'
import { Aviso, Campo, CampoMonto, Cargando, Dialogo, Formulario, ListaSolicitudes } from '../ui'

type Abierto = { que: 'entrega' | 'devolucion' | 'inicial' } | { que: 'anular'; r: RenglonCaja } | null

const conSigno = (n: number) => n < 0 ? `Se le debe ${dinero(-n)}` : dinero(n)

/** Dice con palabras de quién es el saldo, para no depender del signo. */
const frase = (n: number, mia: boolean) => n < 0
  ? (mia ? 'El conjunto te debe' : 'Se le debe')
  : n > 0 ? (mia ? 'Tienes por comprobar' : 'Tiene por comprobar') : 'Caja chica en ceros'

export const SaldoCaja = ({ caja, mia }: { caja: TCaja; mia: boolean }) => (
  <>
    <span>{mia ? 'Mi caja chica' : caja.nombre}</span>
    <b className={caja.saldo < 0 ? 'cifra negativo' : 'cifra'}>{dinero(Math.abs(caja.saldo))}</b>
    <small>{frase(caja.saldo, mia)}</small>
  </>
)

export function Caja() {
  const { yo } = useApp()
  const [params, setParams] = useSearchParams()
  const [abierto, setAbierto] = useState<Abierto>(null)
  const cajas = useDatos(() => pedir<TCaja[]>(sb.from('v_cajas').select('*').order('nombre')), [])
  const caja = cajas.datos?.find((c) => c.usuario_id === params.get('persona'))
    ?? cajas.datos?.find((c) => c.usuario_id === yo.id) ?? cajas.datos?.[0]
  const detalle = useDatos(async () => {
    if (!caja) return null
    const pendientes = await pedir<Solicitud[]>(sb.from('solicitudes').select('*').eq('caja_de', caja.usuario_id)
      .in('estado', ['pendiente', 'rechazado']).order('folio'))
    // Mismo orden con el que la base de datos calcula el saldo corrido. Supabase entrega hasta 1000 por consulta.
    const renglones: RenglonCaja[] = []
    for (;;) {
      const parte = await pedir<RenglonCaja[]>(sb.from('v_estado_caja').select('*').eq('usuario_id', caja.usuario_id)
        .order('fecha').order('orden').order('id').range(renglones.length, renglones.length + 999))
      renglones.push(...parte)
      if (parte.length < 1000) return { de: caja.usuario_id, pendientes, renglones }
    }
  }, [caja?.usuario_id])
  if (!cajas.datos) return <Cargando error={cajas.error} />
  if (!caja) return (
    <>
      <header className="titulo"><h1>Caja chica</h1></header>
      <p className="vacio">Todavía nadie lleva caja chica. {yo.es_admin
        ? <>En <Link to="/configuracion">Configurar</Link>, abre a la administradora y marca <strong>Lleva caja chica</strong>.</>
        : 'Pide a quien configura la app que se la asigne a la administradora.'}</p>
    </>
  )

  const mia = caja.usuario_id === yo.id
  const datos = detalle.datos?.de === caja.usuario_id ? detalle.datos : null
  const listo = () => { setAbierto(null); cajas.recargar(); detalle.recargar() }

  return (
    <>
      <header className="titulo">
        <h1>Caja chica</h1>
        {yo.es_caja && <Link className="boton" to="/comprobantes/nuevo?caja">Subir gasto</Link>}
      </header>
      <Aviso>{cajas.error}</Aviso>
      {cajas.datos.length > 1 && (
        <div className="saldos no-imprimir" role="group" aria-label="Personas" style={{ marginBottom: '1rem' }}>
          {cajas.datos.map((c) => (
            <button key={c.usuario_id} aria-pressed={c.usuario_id === caja.usuario_id}
              onClick={() => setParams({ persona: c.usuario_id }, { replace: true })}>
              <SaldoCaja caja={c} mia={c.usuario_id === yo.id} />
            </button>
          ))}
        </div>
      )}
      <div className="hoja">
        <p className="tenue">{caja.nombre} · {frase(caja.saldo, mia)}</p>
        <p className={caja.saldo < 0 ? 'grande cifra negativo' : 'grande cifra'}>{dinero(Math.abs(caja.saldo))}</p>
        <dl>
          {caja.saldo_inicial !== 0 && <div><dt>Saldo antes de usar la app</dt><dd className="cifra">{conSigno(caja.saldo_inicial)}</dd></div>}
          <div><dt>Dinero entregado</dt><dd className="cifra">{dinero(caja.entregado)}</dd></div>
          <div><dt>Gastos autorizados</dt><dd className="cifra">{dinero(caja.comprobado)}</dd></div>
          {caja.por_autorizar > 0 && <>
            <div><dt>Gastos que faltan de autorizar</dt><dd className="cifra">{dinero(caja.por_autorizar)}</dd></div>
            <div><dt>Saldo si se autorizan todos</dt><dd className="cifra">{conSigno(restar(caja.saldo, caja.por_autorizar))}</dd></div>
          </>}
        </dl>
        {yo.es_tesorero && (
          <div className="acciones">
            <button className="boton" onClick={() => setAbierto({ que: 'entrega' })}>{caja.saldo < 0 ? 'Pagarle o entregar dinero' : 'Entregar dinero'}</button>
            <button className="boton suave" onClick={() => setAbierto({ que: 'devolucion' })}>Devolvió dinero</button>
            <button className="enlace" onClick={() => setAbierto({ que: 'inicial' })}>Saldo inicial</button>
          </div>
        )}
      </div>
      <Aviso>{detalle.error}</Aviso>
      {!datos ? !detalle.error && <Cargando /> : (
        <>
          {datos.pendientes.length > 0 && (
            <section className="no-imprimir">
              <h2>Gastos sin autorizar <span className="cuenta">{datos.pendientes.length}</span></h2>
              <ListaSolicitudes lista={datos.pendientes} vacio="" />
            </section>
          )}
          <section>
            <h2>Estado de cuenta</h2>
            {!datos.renglones.length ? (
              <p className="vacio">Aquí aparece el dinero entregado y cada gasto cuando se autoriza.</p>
            ) : (
              <>
                <div className="filtros no-imprimir">
                  <button className="boton suave" onClick={() => window.print()}>Imprimir o guardar PDF</button>
                  <button className="boton suave" onClick={() => descargarCsv(`Caja chica ${caja.nombre} ${hoy()}`, [
                    ['Fecha', 'Concepto', 'Referencia', 'Entregado', 'Gastado o devuelto', 'Saldo (negativo: se le debe)', 'Anulado'],
                    ...datos.renglones.map((r) => [r.fecha, r.concepto, r.referencia, r.tipo === 'entrega' ? r.monto : '',
                      r.tipo === 'entrega' ? '' : r.monto, r.saldo, r.anulado_motivo ?? '']),
                  ])}>Descargar para Excel</button>
                </div>
                <div className="tabla">
                  <table>
                    <thead><tr><th>Fecha</th><th>Concepto</th><th className="num">Monto</th><th className="num">Saldo</th><th className="no-imprimir" /></tr></thead>
                    <tbody>
                      {datos.renglones.toReversed().map((r) => (
                        <tr key={r.tipo + r.id} className={r.anulado_en ? 'anulado' : ''}>
                          <td>{fecha(r.fecha)}</td>
                          <td>{r.solicitud_id ? <Link to={`/comprobantes/${r.solicitud_id}`}>{r.concepto}</Link> : r.concepto}
                            <small>{[r.referencia, r.anulado_en && `Anulado: ${r.anulado_motivo}`].filter(Boolean).join(' · ')}</small></td>
                          <td className={r.tipo === 'entrega' ? 'num cifra ingreso' : 'num cifra'}>{r.tipo === 'entrega' ? '+' : '−'}{dinero(r.monto)}</td>
                          <td className={r.saldo < 0 ? 'num cifra negativo' : 'num cifra'}>{r.anulado_en ? '' : conSigno(r.saldo)}</td>
                          <td className="no-imprimir">{yo.es_tesorero && !r.solicitud_id && !r.anulado_en &&
                            <button className="enlace" onClick={() => setAbierto({ que: 'anular', r })}>Anular</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {(abierto?.que === 'entrega' || abierto?.que === 'devolucion') &&
        <Mover caja={caja} tipo={abierto.que} cerrar={() => setAbierto(null)} listo={listo} />}
      {abierto?.que === 'inicial' && (
        <Dialogo titulo={`Saldo inicial de ${caja.nombre}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Guardar" alEnviar={async (d) => {
            const monto = Number(d.get('monto'))
            await pedir(sb.rpc('fijar_saldo_caja', {
              p_usuario: caja.usuario_id, p_saldo: d.get('sentido') === 'debe' ? -monto : monto }))
            listo()
          }}>
            <p className="tenue">Lo que había antes de empezar a usar la app. No mueve ninguna cuenta de tesorería.</p>
            <fieldset className="opciones">
              <legend>Al empezar</legend>
              <label><input type="radio" name="sentido" value="tenia" defaultChecked={caja.saldo_inicial >= 0} /><span><strong>Tenía dinero del conjunto</strong></span></label>
              <label><input type="radio" name="sentido" value="debe" defaultChecked={caja.saldo_inicial < 0} /><span><strong>Se le debía dinero</strong></span></label>
            </fieldset>
            <Campo etiqueta="Monto (pesos)">
              <input name="monto" type="number" inputMode="decimal" step="0.01" min="0" max="9999999999" required defaultValue={Math.abs(caja.saldo_inicial)} />
            </Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'anular' && (
        <Dialogo titulo={`Anular ${dinero(abierto.r.monto)}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Anular movimiento" peligro alEnviar={async (d) => {
            await pedir(sb.rpc('anular_movimiento', { p_id: abierto.r.id, p_motivo: d.get('motivo') }))
            listo()
          }}>
            <p>{abierto.r.concepto}</p>
            <p className="tenue">Deja de contar en este saldo y en la cuenta de tesorería.</p>
            <Campo etiqueta="Motivo"><textarea name="motivo" rows={3} required /></Campo>
          </Formulario>
        </Dialogo>
      )}
    </>
  )
}

function Mover({ caja, tipo, cerrar, listo }: {
  caja: TCaja; tipo: 'entrega' | 'devolucion'; cerrar: () => void; listo: () => void
}) {
  const { datos, error } = useDatos(() => pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')), [])
  const entrega = tipo === 'entrega'
  return (
    <Dialogo titulo={entrega ? `Entregar dinero a ${caja.nombre}` : `${caja.nombre} devolvió dinero`} cerrar={cerrar}>
      {!datos ? <Cargando error={error} /> : (
        <Formulario boton="Registrar" alEnviar={async (d) => {
          await pedir(sb.rpc('mover_caja', {
            p_usuario: caja.usuario_id, p_cuenta: Number(d.get('cuenta')), p_tipo: tipo, p_monto: d.get('monto'),
            p_fecha: d.get('fecha'), p_referencia: d.get('referencia') }))
          listo()
        }}>
          <CampoMonto inicial={entrega && caja.saldo < 0 ? -caja.saldo : undefined} />
          <fieldset className="opciones">
            <legend>{entrega ? 'Sale de' : 'Entra a'}</legend>
            {datos.map((c) => (
              <label key={c.id}><input type="radio" name="cuenta" value={c.id} required />
                <span><strong>{c.nombre}</strong><small>{c.tipo === 'caja' ? 'Efectivo del tesorero' : c.banco || 'Cuenta de cheques'} · {dinero(c.saldo)}</small></span></label>
            ))}
          </fieldset>
          <div className="par">
            <Campo etiqueta="Fecha"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
            <Campo etiqueta="Referencia (opcional)"><input name="referencia" maxLength={100} /></Campo>
          </div>
        </Formulario>
      )}
    </Dialogo>
  )
}

const restar = (a: number, b: number) => (Math.round(a * 100) - Math.round(b * 100)) / 100
