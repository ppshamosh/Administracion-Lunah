import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { dinero, fecha, hoy, pedir, sb, useApp, useDatos, type Casa as TCasa, type Cuenta, type Renglon } from '../lib'
import { Aviso, Campo, CampoMonto, Cargando, Dialogo, Formulario } from '../ui'
import { CamposCargo, Saldo } from './Casas'

type Abierto = { que: 'pago' | 'cargo' | 'datos' } | { que: 'anular'; r: Renglon } | null

const conSigno = (n: number) => n < 0 ? `${dinero(-n)} a favor` : dinero(n)

export function Casa() {
  const { id = '' } = useParams()
  const { yo } = useApp()
  const [anio, setAnio] = useState('')
  const [abierto, setAbierto] = useState<Abierto>(null)
  const { datos, error, recargar } = useDatos(async () => {
    const casa = await pedir<TCasa | null>(sb.from('v_casas').select('*').eq('id', Number(id) || 0).maybeSingle())
    if (!casa) return null
    // Mismo orden con el que la base de datos calcula el saldo corrido. Supabase entrega hasta 1000 por consulta.
    const renglones: Renglon[] = []
    for (;;) {
      const parte = await pedir<Renglon[]>(sb.from('v_estado_casa').select('*').eq('casa_id', casa.id)
        .order('fecha').order('tipo').order('id').range(renglones.length, renglones.length + 999))
      renglones.push(...parte)
      if (parte.length < 1000) return { casa, renglones }
    }
  }, [id])
  if (datos === undefined) return <Cargando error={error} />
  if (!datos) return <p className="vacio">Esta casa no existe. <Link to="/casas">Ver casas</Link></p>

  const { casa, renglones } = datos
  const anios = [...new Set(renglones.map((r) => r.fecha.slice(0, 4)))].toReversed()
  const lista = renglones.filter((r) => !anio || r.fecha.startsWith(anio))
  const anterior = renglones.filter((r) => anio && r.fecha.slice(0, 4) < anio).at(-1)?.saldo ?? casa.saldo_inicial
  const listo = () => { setAbierto(null); recargar() }

  return (
    <>
      <p className="no-imprimir"><Link to="/casas">Todas las casas</Link></p>
      <header className="titulo">
        <div>
          <h1>{casa.nombre}</h1>
          <p className="tenue">{[casa.propietario, casa.telefono, casa.correo].filter(Boolean).join(' · ') || 'Sin datos del propietario'}</p>
        </div>
        <Saldo n={casa.saldo} />
      </header>
      <Aviso>{error}</Aviso>
      <div className="hoja">
        <p className="tenue">{casa.saldo < 0 ? 'Saldo a favor' : 'Saldo por pagar'} al {fecha(hoy())}</p>
        <p className={casa.saldo > 0 ? 'grande cifra negativo' : 'grande cifra'}>{dinero(Math.abs(casa.saldo))}</p>
        <p className="tenue">{casa.cuota > 0 ? `Cuota mensual ${dinero(casa.cuota)}` : 'Sin cuota mensual'}</p>
        <div className="acciones">
          {yo.es_tesorero && <button className="boton" onClick={() => setAbierto({ que: 'pago' })}>Registrar pago</button>}
          <button className="boton suave" onClick={() => setAbierto({ que: 'cargo' })}>Agregar cargo</button>
          <button className="enlace" onClick={() => setAbierto({ que: 'datos' })}>Datos y cuota</button>
        </div>
      </div>
      <section>
        <h2>Estado de cuenta{anio && ` ${anio}`}</h2>
        <div className="filtros no-imprimir">
          <select aria-label="Año" value={anio} onChange={(e) => setAnio(e.target.value)}>
            <option value="">Todos los años</option>
            {anios.map((a) => <option key={a}>{a}</option>)}
          </select>
          <button className="boton suave" onClick={() => window.print()}>Imprimir o guardar PDF</button>
        </div>
        <div className="tabla">
          <table>
            <thead><tr><th>Fecha</th><th>Concepto</th><th className="num">Cargo</th><th className="num">Pago</th><th className="num">Saldo</th><th className="no-imprimir" /></tr></thead>
            <tbody>
              <tr><td /><td>Saldo anterior</td><td /><td /><td className="num cifra">{conSigno(anterior)}</td><td className="no-imprimir" /></tr>
              {lista.map((r) => (
                <tr key={r.tipo + r.id} className={r.anulado_en ? 'anulado' : ''}>
                  <td>{fecha(r.fecha)}</td>
                  <td>{r.tipo === 'pago' ? r.concepto.slice(r.concepto.indexOf(' · ') + 3) : r.concepto}
                    <small>{[r.referencia, r.anulado_en && `Anulado: ${r.anulado_motivo}`].filter(Boolean).join(' · ')}</small></td>
                  <td className="num cifra">{r.tipo === 'cargo' && dinero(r.monto)}</td>
                  <td className="num cifra ingreso">{r.tipo === 'pago' && dinero(r.monto)}</td>
                  <td className="num cifra">{r.anulado_en ? '' : conSigno(r.saldo)}</td>
                  <td className="no-imprimir">{!r.anulado_en && (r.tipo === 'cargo' || yo.es_tesorero) &&
                    <button className="enlace" onClick={() => setAbierto({ que: 'anular', r })}>Anular</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {abierto?.que === 'pago' && <Pago casa={casa} cerrar={() => setAbierto(null)} listo={listo} />}
      {abierto?.que === 'cargo' && (
        <Dialogo titulo={`Cargo a ${casa.nombre}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Agregar cargo" alEnviar={async (d) => {
            await pedir(sb.rpc('agregar_cargo', {
              p_casa: casa.id, p_concepto: d.get('concepto'), p_monto: d.get('monto'), p_fecha: d.get('fecha') }))
            listo()
          }}>
            <p className="tenue">Para recargos, multas o cuotas extraordinarias. El mantenimiento del mes se carga a todas juntas en Casas.</p>
            <CamposCargo />
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'datos' && (
        <Dialogo titulo={casa.nombre} cerrar={() => setAbierto(null)}>
          <Formulario boton="Guardar" alEnviar={async (d) => {
            const texto = (k: string) => String(d.get(k)).trim()
            await pedir(sb.from('casas').update({
              nombre: texto('nombre'), propietario: texto('propietario'), telefono: texto('telefono'), correo: texto('correo'),
              cuota: d.get('cuota'), saldo_inicial: d.get('saldo_inicial') }).eq('id', casa.id).select().single())
            listo()
          }}>
            <div className="par">
              <Campo etiqueta="Casa"><input name="nombre" required maxLength={80} defaultValue={casa.nombre} /></Campo>
              <Campo etiqueta="Propietario"><input name="propietario" maxLength={200} defaultValue={casa.propietario} /></Campo>
              <Campo etiqueta="Teléfono"><input name="telefono" type="tel" maxLength={50} defaultValue={casa.telefono} /></Campo>
              <Campo etiqueta="Correo"><input name="correo" type="email" maxLength={200} defaultValue={casa.correo} /></Campo>
            </div>
            <Campo etiqueta="Cuota mensual (pesos)" ayuda="Cuenta para los meses que cargues después. Pon 0 si no paga.">
              <input name="cuota" type="number" inputMode="decimal" step="0.01" min="0" max="9999999999" required defaultValue={casa.cuota} />
            </Campo>
            <Campo etiqueta="Lo que debía antes de usar la app (pesos)" ayuda="Si tenía saldo a favor, escríbelo con signo menos.">
              <input name="saldo_inicial" type="number" step="0.01" max="9999999999" min="-9999999999" required defaultValue={casa.saldo_inicial} />
            </Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'anular' && (
        <Dialogo titulo={`Anular ${abierto.r.tipo} de ${dinero(abierto.r.monto)}`} cerrar={() => setAbierto(null)}>
          <Formulario boton={`Anular ${abierto.r.tipo}`} peligro alEnviar={async (d) => {
            await pedir(abierto.r.tipo === 'cargo'
              ? sb.rpc('anular_cargo', { p_id: abierto.r.id, p_motivo: d.get('motivo'), p_todas: d.has('todas') })
              : sb.rpc('anular_movimiento', { p_id: abierto.r.id, p_motivo: d.get('motivo') }))
            listo()
          }}>
            <p>{abierto.r.concepto}</p>
            <p className="tenue">{abierto.r.tipo === 'pago'
              ? 'La casa vuelve a deberlo y se descuenta de la cuenta donde entró.' : 'La casa deja de deberlo.'}</p>
            {abierto.r.tipo === 'cargo' && <label className="marcar"><input type="checkbox" name="todas" />Anular también en las demás casas a las que se cargó junto con esta</label>}
            <Campo etiqueta="Motivo"><textarea name="motivo" rows={3} required /></Campo>
          </Formulario>
        </Dialogo>
      )}
    </>
  )
}

function Pago({ casa, cerrar, listo }: { casa: TCasa; cerrar: () => void; listo: () => void }) {
  const { datos, error } = useDatos(() => pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')), [])
  return (
    <Dialogo titulo={`Pago de ${casa.nombre}`} cerrar={cerrar}>
      {!datos ? <Cargando error={error} /> : (
        <Formulario boton="Registrar pago" alEnviar={async (d) => {
          await pedir(sb.rpc('registrar_pago_casa', {
            p_casa: casa.id, p_cuenta: Number(d.get('cuenta')), p_monto: d.get('monto'), p_fecha: d.get('fecha'),
            p_concepto: d.get('concepto'), p_referencia: d.get('referencia') }))
          listo()
        }}>
          <CampoMonto inicial={casa.saldo > 0 ? casa.saldo : casa.cuota || undefined} />
          <fieldset className="opciones">
            <legend>Entra a</legend>
            {datos.map((c) => (
              <label key={c.id}><input type="radio" name="cuenta" value={c.id} required />
                <span><strong>{c.nombre}</strong><small>{c.tipo === 'caja' ? 'Efectivo' : c.banco || 'Cuenta de cheques'}</small></span></label>
            ))}
          </fieldset>
          <div className="par">
            <Campo etiqueta="Fecha"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
            <Campo etiqueta="Referencia (opcional)"><input name="referencia" maxLength={100} /></Campo>
          </div>
          <Campo etiqueta="Concepto"><input name="concepto" maxLength={200} defaultValue="Pago de mantenimiento" /></Campo>
        </Formulario>
      )}
    </Dialogo>
  )
}
