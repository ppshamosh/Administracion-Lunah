import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { dinero, fecha, finDeMes, hoy, mesLargo, pedir, sb, sumar, useApp, useDatos, type Area, type Caja, type Cuenta, type Movimiento, type RenglonCaja, type Solicitud } from '../lib'
import { Aviso, Cargando } from '../ui'

type MovimientoMes = Movimiento & {
  casa_id: number | null
  solicitudes: Pick<Solicitud, 'area_id' | 'proveedor' | 'concepto'> | null
}
type Lugar = { nombre: string; inicio: number; entro: number; salio: number; final: number; persona: boolean }
type Gasto = { clave: string; fecha: string; grupo: string; concepto: string; monto: number }

const OTROS = 'Comisiones y otros gastos'

const mesAnterior = () => {
  const [a, m] = hoy().split('-').map(Number)
  return new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 7)
}

/** Supabase entrega hasta 1000 filas por consulta. */
async function todas<T>(parte: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const filas: T[] = []
  for (;;) {
    const nuevas = await pedir<T[]>(parte(filas.length, filas.length + 999))
    filas.push(...nuevas)
    if (nuevas.length < 1000) return filas
  }
}

async function cargar(mes: string, areas: Area[]) {
  const desde = `${mes}-01`, hasta = finDeMes(mes)
  const [cuentas, cajas, movs, deCaja] = await Promise.all([
    pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')),
    pedir<Caja[]>(sb.from('v_cajas').select('*').order('nombre')),
    todas<MovimientoMes>((a, b) => sb.from('movimientos').select('*, solicitudes(area_id, proveedor, concepto)')
      .is('anulado_en', null).gte('fecha', desde).lte('fecha', hasta).order('fecha').order('id').range(a, b)),
    todas<Solicitud>((a, b) => sb.from('solicitudes').select('*').not('caja_de', 'is', null)
      .in('estado', ['comprobado', 'pendiente', 'rechazado']).gte('fecha_comprobante', desde).lte('fecha_comprobante', hasta)
      .order('fecha_comprobante').order('folio').range(a, b)),
  ])
  // El saldo con el que empezó el mes es el saldo corrido del último movimiento anterior.
  const [antesCuentas, antesCajas] = await Promise.all([
    Promise.all(cuentas.map((c) => pedir<Movimiento[]>(sb.from('v_movimientos').select('*').eq('cuenta_id', c.id)
      .lt('fecha', desde).order('fecha', { ascending: false }).order('id', { ascending: false }).limit(1)))),
    Promise.all(cajas.map((c) => pedir<RenglonCaja[]>(sb.from('v_estado_caja').select('*').eq('usuario_id', c.usuario_id)
      .lt('fecha', desde).order('fecha', { ascending: false }).order('orden', { ascending: false })
      .order('id', { ascending: false }).limit(1)))),
  ])

  const comprobados = deCaja.filter((s) => s.estado === 'comprobado')
  const total = (ms: MovimientoMes[], tipo: string) => sumar(ms.filter((m) => m.tipo === tipo).map((m) => m.monto))
  const lugar = (nombre: string, persona: boolean, inicio: number, entro: number, salio: number): Lugar =>
    ({ nombre, persona, inicio, entro, salio, final: sumar([inicio, entro, -salio]) })

  const lugares = [
    ...cuentas.map((c, i) => {
      const suyos = movs.filter((m) => m.cuenta_id === c.id)
      return lugar(c.nombre, false, antesCuentas[i][0]?.saldo ?? c.saldo_inicial, total(suyos, 'ingreso'), total(suyos, 'egreso'))
    }),
    // El dinero que trae quien lleva caja chica también es del conjunto: sin él, el mes no cuadra.
    ...cajas.map((c, i) => {
      const suyos = movs.filter((m) => m.caja_de === c.usuario_id)
      const gastado = sumar(comprobados.filter((s) => s.caja_de === c.usuario_id).map((s) => s.monto))
      return lugar(`Efectivo de ${c.nombre}`, true, antesCajas[i][0]?.saldo ?? c.saldo_inicial,
        total(suyos, 'egreso'), sumar([total(suyos, 'ingreso'), gastado]))
    }).filter((l) => l.inicio || l.entro || l.salio),
  ]

  // Cambiar dinero de lugar (traspasos, entregas de caja chica) no es ni ingreso ni gasto.
  const reales = movs.filter((m) => !m.traspaso_id && !m.caja_de)
  const ingresos = reales.filter((m) => m.tipo === 'ingreso')
  const deCasas = ingresos.filter((m) => m.casa_id)
  const otrosIngresos = ingresos.filter((m) => !m.casa_id)
  const area = (id: number) => areas.find((a) => a.id === id)?.nombre ?? OTROS
  const gastos: Gasto[] = [
    ...reales.filter((m) => m.tipo === 'egreso').map((m) => ({
      clave: `m${m.id}`, fecha: m.fecha, monto: m.monto,
      grupo: m.solicitudes ? area(m.solicitudes.area_id) : OTROS,
      concepto: m.solicitudes ? `${m.solicitudes.proveedor} · ${m.solicitudes.concepto}` : m.concepto,
    })),
    ...comprobados.map((s) => ({
      clave: s.id, fecha: s.fecha_comprobante, monto: s.monto, grupo: area(s.area_id),
      concepto: `${s.proveedor} · ${s.concepto} (caja chica)`,
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha))
  const porArea = [...areas.map((a) => a.nombre), OTROS].map((nombre) => ({
    nombre, monto: sumar(gastos.filter((g) => g.grupo === nombre).map((g) => g.monto)) }))

  return {
    mes, lugares, gastos, porArea, otrosIngresos,
    casasQuePagaron: new Set(deCasas.map((m) => m.casa_id)).size,
    deCasas: sumar(deCasas.map((m) => m.monto)),
    otros: sumar(otrosIngresos.map((m) => m.monto)),
    entro: sumar(ingresos.map((m) => m.monto)),
    gasto: sumar(gastos.map((g) => g.monto)),
    inicio: sumar(lugares.map((l) => l.inicio)),
    final: sumar(lugares.map((l) => l.final)),
    sinAutorizar: deCaja.filter((s) => s.estado !== 'comprobado').map((s) => s.monto),
  }
}
type Datos = Awaited<ReturnType<typeof cargar>>

const nombreFinal = (l: Lugar) => l.persona && l.final < 0 ? `${l.nombre} (se le debe)` : l.nombre

function textoWhatsApp(d: Datos, corte: string) {
  return [
    `*Reporte de ${mesLargo(d.mes)}*`, '',
    `Había al empezar: ${dinero(d.inicio)}`, `Entró: ${dinero(d.entro)}`, `Se gastó: ${dinero(d.gasto)}`,
    `*Queda: ${dinero(d.final)}*`, '',
    '*Gastos por área*', ...d.porArea.filter((a) => a.monto).map((a) => `${a.nombre}: ${dinero(a.monto)}`),
    ...(d.gasto ? [] : ['Sin gastos']), '',
    `*Saldos al ${corte}*`, ...d.lugares.map((l) => `${nombreFinal(l)}: ${dinero(l.final)}`),
  ].join('\n')
}

const Cifra = ({ n }: { n: number }) => <td className={n < 0 ? 'num cifra negativo' : 'num cifra'}>{dinero(n)}</td>

export function Reporte() {
  const { areas } = useApp()
  const [params, setParams] = useSearchParams()
  const pedido = params.get('mes') ?? ''
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(pedido) ? pedido : mesAnterior()
  const [conDetalle, setConDetalle] = useState(false)
  const { datos, error } = useDatos(() => cargar(mes, areas), [mes, areas])

  // El navegador usa el título de la página como nombre del PDF.
  useEffect(() => {
    const antes = document.title
    document.title = `Reporte ${mesLargo(mes)}`
    return () => { document.title = antes }
  }, [mes])

  const d = datos?.mes === mes ? datos : null
  const enCurso = finDeMes(mes) >= hoy()
  const corte = fecha(enCurso && mes === hoy().slice(0, 7) ? hoy() : finDeMes(mes))

  return (
    <div className="reporte">
      <header className="titulo">
        <div>
          <h1>Reporte de {mesLargo(mes)}</h1>
          <p className="tenue">Conjunto Lunah · al {corte}</p>
        </div>
      </header>
      <div className="filtros no-imprimir">
        <input type="month" aria-label="Mes" value={mes} required
          onChange={(e) => e.target.value && setParams({ mes: e.target.value }, { replace: true })} />
        {d && <>
          <a className="boton" target="_blank" rel="noreferrer"
            href={`https://wa.me/?text=${encodeURIComponent(textoWhatsApp(d, corte))}`}>Mandar por WhatsApp</a>
          <button className="boton suave" onClick={() => window.print()}>Imprimir o guardar PDF</button>
        </>}
      </div>
      <Aviso>{error}</Aviso>
      {!d ? !error && <Cargando /> : (
        <>
          <div className="no-imprimir">
            {enCurso && <p className="vacio">Este mes todavía no termina, así que las cifras pueden cambiar.</p>}
            {d.sinAutorizar.length > 0 && <p className="vacio">Falta autorizar {d.sinAutorizar.length === 1 ? '1 gasto' : `${d.sinAutorizar.length} gastos`} de caja chica de este mes por {dinero(sumar(d.sinAutorizar))}. {d.sinAutorizar.length === 1 ? 'No está' : 'No están'} en el reporte.</p>}
          </div>
          <div className="saldos">
            <div><span>Había al empezar</span><b className="cifra">{dinero(d.inicio)}</b></div>
            <div><span>Entró</span><b className="cifra ingreso">{dinero(d.entro)}</b></div>
            <div><span>Se gastó</span><b className="cifra">{dinero(d.gasto)}</b></div>
            <div><span>Queda</span><b className={d.final < 0 ? 'cifra negativo' : 'cifra'}>{dinero(d.final)}</b></div>
          </div>
          <section>
            <h2>Cuánto entró</h2>
            <div className="tabla"><table>
              <tbody>
                <tr><td>Pagos de las casas<small>{d.casasQuePagaron === 1 ? 'Pagó 1 casa' : `Pagaron ${d.casasQuePagaron} casas`}</small></td><Cifra n={d.deCasas} /></tr>
                <tr><td>Otros ingresos</td><Cifra n={d.otros} /></tr>
              </tbody>
              <tfoot><tr><td>Total</td><Cifra n={d.entro} /></tr></tfoot>
            </table></div>
          </section>
          <section>
            <h2>En qué se gastó</h2>
            <div className="tabla"><table>
              <tbody>{d.porArea.map((a) => <tr key={a.nombre}><td>{a.nombre}</td><Cifra n={a.monto} /></tr>)}</tbody>
              <tfoot><tr><td>Total</td><Cifra n={d.gasto} /></tr></tfoot>
            </table></div>
          </section>
          <section>
            <h2>Cuánto queda en cada cuenta</h2>
            <div className="tabla"><table>
              <tbody>{d.lugares.map((l, i) => (
                <tr key={i}><td>{nombreFinal(l)}<small>Empezó con {dinero(l.inicio)}, entró {dinero(l.entro)} y salió {dinero(l.salio)}</small></td><Cifra n={l.final} /></tr>
              ))}</tbody>
              <tfoot><tr><td>Total</td><Cifra n={d.final} /></tr></tfoot>
            </table></div>
            <small className="nota">Lo que entró y salió de cada cuenta incluye los traspasos entre cuentas y el dinero entregado para caja chica, que no son ingresos ni gastos del conjunto.</small>
          </section>
          <label className="marcar no-imprimir"><input type="checkbox" checked={conDetalle} onChange={(e) => setConDetalle(e.target.checked)} />
            Incluir la lista de gastos y otros ingresos (se ven nombres de proveedores y pagos de nómina)</label>
          {conDetalle && (
            <section className="largo">
              <h2>Detalle</h2>
              <div className="tabla"><table>
                <thead><tr><th>Fecha</th><th>Concepto</th><th className="num">Monto</th></tr></thead>
                <tbody>
                  {d.otrosIngresos.map((m) => <tr key={m.id}><td>{fecha(m.fecha)}</td><td>{m.concepto}<small>Otros ingresos</small></td><td className="num cifra ingreso">+{dinero(m.monto)}</td></tr>)}
                  {d.gastos.map((g) => <tr key={g.clave}><td>{fecha(g.fecha)}</td><td>{g.concepto}<small>{g.grupo}</small></td><td className="num cifra">−{dinero(g.monto)}</td></tr>)}
                </tbody>
              </table></div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
