import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { dinero, fecha, hoy, pedir, sb, sumar, useApp, useDatos, type Cuenta, type Movimiento } from '../lib'
import { Aviso, Campo, CampoMonto, Cargando, Dialogo, Formulario } from '../ui'

type Abierto = { que: 'ingreso' | 'egreso' | 'traspaso' | 'cuenta' } | { que: 'anular'; m: Movimiento } | null

const finDeMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return `${mes}-${new Date(Date.UTC(a, m, 0)).getUTCDate()}`
}

function descargar(cuenta: Cuenta, mes: string, movs: Movimiento[]) {
  // Un texto que empieza con = + - @ se ejecutaría como fórmula en Excel.
  const celda = (v: string | number) =>
    typeof v === 'number' ? v.toFixed(2) : `"${v.replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`
  const filas: (string | number)[][] = [
    ['Fecha', 'Concepto', 'Referencia', 'Ingreso', 'Egreso', 'Saldo', 'Anulado'],
    ...movs.map((m) => [m.fecha, m.concepto, m.referencia, m.tipo === 'ingreso' ? m.monto : '',
      m.tipo === 'egreso' ? m.monto : '', m.saldo, m.anulado_motivo ?? '']),
  ]
  const url = URL.createObjectURL(new Blob(['\uFEFF' + filas.map((f) => f.map(celda).join(',')).join('\r\n')], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `${cuenta.nombre} ${mes}.csv` })
  a.click()
  URL.revokeObjectURL(url)
}

export function Tesoreria() {
  const { yo } = useApp()
  const [params, setParams] = useSearchParams()
  const [mes, setMes] = useState(hoy().slice(0, 7))
  const [abierto, setAbierto] = useState<Abierto>(null)
  const cuentas = useDatos(() => pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')), [])
  const cuenta = cuentas.datos?.find((c) => String(c.id) === params.get('cuenta')) ?? cuentas.datos?.[0]
  const movs = useDatos(async () => {
    if (!cuenta) return []
    // Supabase entrega hasta 1000 filas por consulta.
    const todas: Movimiento[] = []
    for (;;) {
      const parte = await pedir<Movimiento[]>(sb.from('v_movimientos').select('*').eq('cuenta_id', cuenta.id)
        .gte('fecha', `${mes}-01`).lte('fecha', finDeMes(mes))
        .order('fecha').order('id').range(todas.length, todas.length + 999))
      todas.push(...parte)
      if (parte.length < 1000) return todas
    }
  }, [cuenta?.id, mes])
  if (!cuentas.datos || !cuenta) return <Cargando error={cuentas.error} />

  const listo = () => { setAbierto(null); cuentas.recargar(); movs.recargar() }
  const lista = movs.datos ?? []
  const total = (tipo: string) => sumar(lista.filter((m) => m.tipo === tipo && !m.anulado_en).map((m) => m.monto))

  return (
    <>
      <header className="titulo">
        <h1>Tesorería</h1>
        {yo.es_tesorero && <Link className="boton" to="/comprobantes?estado=autorizado">Ver por pagar</Link>}
      </header>
      <div className="saldos" role="group" aria-label="Cuentas">
        {cuentas.datos.map((c) => (
          <button key={c.id} aria-pressed={c.id === cuenta.id} onClick={() => setParams({ cuenta: String(c.id) }, { replace: true })}>
            <span>{c.nombre}</span>
            <b className={c.saldo < 0 ? 'cifra negativo' : 'cifra'}>{dinero(c.saldo)}</b>
            <small>{c.tipo === 'caja' ? 'Efectivo' : c.banco || 'Cuenta de cheques'}</small>
          </button>
        ))}
      </div>
      <section>
        <h2>Movimientos de {cuenta.nombre}</h2>
        <div className="filtros">
          <input type="month" aria-label="Mes" value={mes} required onChange={(e) => e.target.value && setMes(e.target.value)} />
          <button className="boton suave" disabled={!lista.length} onClick={() => descargar(cuenta, mes, lista)}>Descargar para Excel</button>
        </div>
        {yo.es_tesorero && (
          <div className="acciones">
            <button className="boton suave" onClick={() => setAbierto({ que: 'ingreso' })}>Ingreso</button>
            <button className="boton suave" onClick={() => setAbierto({ que: 'egreso' })}>Otro gasto</button>
            <button className="boton suave" onClick={() => setAbierto({ que: 'traspaso' })}>Traspaso</button>
            <button className="enlace" onClick={() => setAbierto({ que: 'cuenta' })}>Nombre y saldo inicial</button>
          </div>
        )}
        <Aviso>{movs.error}</Aviso>
        <p className="tenue">Entró <b className="cifra">{dinero(total('ingreso'))}</b> y salió <b className="cifra">{dinero(total('egreso'))}</b> en el mes.</p>
        {!lista.length ? <p className="vacio">Sin movimientos en este mes.</p> : (
          <div className="tabla">
            <table>
              <thead><tr><th>Fecha</th><th>Concepto</th><th className="num">Monto</th><th className="num">Saldo</th><th /></tr></thead>
              <tbody>
                {lista.toReversed().map((m) => (
                  <tr key={m.id} className={m.anulado_en ? 'anulado' : ''}>
                    <td>{fecha(m.fecha)}</td>
                    <td>{m.solicitud_id ? <Link to={`/comprobantes/${m.solicitud_id}`}>{m.concepto}</Link> : m.concepto}
                      <small>{[m.referencia, m.anulado_en && `Anulado: ${m.anulado_motivo}`].filter(Boolean).join(' · ')}</small></td>
                    <td className={`num cifra ${m.tipo}`}>{m.tipo === 'egreso' ? '−' : '+'}{dinero(m.monto)}</td>
                    <td className="num cifra">{m.anulado_en ? '' : dinero(m.saldo)}</td>
                    <td>{yo.es_tesorero && !m.anulado_en && <button className="enlace" onClick={() => setAbierto({ que: 'anular', m })}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {(abierto?.que === 'ingreso' || abierto?.que === 'egreso') && (
        <Dialogo titulo={`${abierto.que === 'ingreso' ? 'Ingreso a' : 'Gasto de'} ${cuenta.nombre}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Registrar" alEnviar={async (d) => {
            await pedir(sb.rpc('registrar_movimiento', {
              p_cuenta: cuenta.id, p_tipo: abierto.que, p_monto: d.get('monto'), p_fecha: d.get('fecha'),
              p_concepto: d.get('concepto'), p_referencia: d.get('referencia') }))
            listo()
          }}>
            {abierto.que === 'egreso' && <p className="tenue">Úsalo para comisiones del banco y ajustes. Lo que necesita autorización se paga desde su comprobante.</p>}
            <CampoMonto />
            <Campo etiqueta="Concepto"><input name="concepto" required maxLength={300} placeholder={abierto.que === 'ingreso' ? 'Cuotas de diciembre' : 'Comisión bancaria'} /></Campo>
            <div className="par">
              <Campo etiqueta="Fecha"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
              <Campo etiqueta="Referencia (opcional)"><input name="referencia" maxLength={100} /></Campo>
            </div>
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'traspaso' && (
        <Dialogo titulo={`Traspaso desde ${cuenta.nombre}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Registrar traspaso" alEnviar={async (d) => {
            await pedir(sb.rpc('traspasar', {
              p_origen: cuenta.id, p_destino: Number(d.get('destino')), p_monto: d.get('monto'),
              p_fecha: d.get('fecha'), p_referencia: d.get('referencia') }))
            listo()
          }}>
            <Campo etiqueta="Entra a">
              <select name="destino" required defaultValue="">
                <option value="" disabled>Elige la cuenta</option>
                {cuentas.datos.filter((c) => c.id !== cuenta.id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </Campo>
            <CampoMonto />
            <div className="par">
              <Campo etiqueta="Fecha"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
              <Campo etiqueta="Referencia (opcional)"><input name="referencia" maxLength={100} /></Campo>
            </div>
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'cuenta' && (
        <Dialogo titulo={cuenta.nombre} cerrar={() => setAbierto(null)}>
          <Formulario boton="Guardar" alEnviar={async (d) => {
            await pedir(sb.from('cuentas').update({
              nombre: String(d.get('nombre')).trim(), banco: String(d.get('banco') ?? '').trim(),
              saldo_inicial: d.get('saldo_inicial') }).eq('id', cuenta.id).select().single())
            listo()
          }}>
            <Campo etiqueta="Nombre"><input name="nombre" required maxLength={80} defaultValue={cuenta.nombre} /></Campo>
            {cuenta.tipo === 'chequera' && <Campo etiqueta="Banco"><input name="banco" maxLength={80} defaultValue={cuenta.banco} /></Campo>}
            <CampoMonto nombre="saldo_inicial" etiqueta="Saldo antes de empezar a usar la app" inicial={cuenta.saldo_inicial} negativo />
          </Formulario>
        </Dialogo>
      )}
      {abierto?.que === 'anular' && (
        <Dialogo titulo={`Anular ${dinero(abierto.m.monto)}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Anular movimiento" peligro alEnviar={async (d) => {
            await pedir(sb.rpc('anular_movimiento', { p_id: abierto.m.id, p_motivo: d.get('motivo') }))
            listo()
          }}>
            <p>{abierto.m.concepto}</p>
            <p className="tenue">{abierto.m.solicitud_id ? 'El comprobante vuelve a la lista de por pagar.'
              : abierto.m.traspaso_id ? 'Se anula en las dos cuentas.' : 'Deja de contar en el saldo.'}</p>
            <Campo etiqueta="Motivo"><textarea name="motivo" rows={3} required /></Campo>
          </Formulario>
        </Dialogo>
      )}
    </>
  )
}
