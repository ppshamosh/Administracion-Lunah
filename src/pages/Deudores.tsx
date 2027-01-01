import { useState } from 'react'
import { Link } from 'react-router'
import { descargarCsv, dinero, fecha, hoy, pedir, sb, sumar, useDatos, type Ajustes, type Deudor } from '../lib'
import { Aviso, Campo, Cargando, Dialogo, Formulario } from '../ui'

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const meses = (d: Deudor) => d.pendiente.filter((p) => p.periodo).length
const desde = (d: Deudor) => d.pendiente[0].fecha ? fecha(d.pendiente[0].fecha) : 'antes de usar la app'
/** Lo de este mes todavía está a tiempo; lo anterior ya es atraso. */
const atrasado = (d: Deudor) =>
  sumar(d.pendiente.filter((p) => !p.fecha || p.fecha < `${hoy().slice(0, 7)}-01`).map((p) => p.falta))

/** Número como lo pide WhatsApp: con lada de país y sin signos. Vacío si no se reconoce. */
function paraWhatsApp(telefono: string) {
  const n = telefono.replace(/\D/g, '')
  if (telefono.trim().startsWith('+') && !n.startsWith('52')) return n.length >= 8 ? n : ''
  if (n.length === 10) return `52${n}`
  if (n.length === 12 && n.startsWith('52')) return n
  if (n.length === 13 && n.startsWith('521')) return `52${n.slice(3)}`
  return ''
}

const recordatorio = (d: Deudor, datosPago: string) => [
  `Hola${d.propietario ? `, ${d.propietario}` : ''}. Te recordamos que ${d.nombre} tiene un saldo pendiente de ${dinero(d.saldo)} al ${fecha(hoy())}:`,
  d.pendiente.map((p) => `• ${p.concepto}: ${dinero(p.falta)}`).join('\n'),
  datosPago && `Datos para pagar:\n${datosPago}`,
  'Si ya pagaste, mándanos tu comprobante para registrarlo. ¡Gracias!',
].filter(Boolean).join('\n\n')

export function Deudores() {
  const [abierto, setAbierto] = useState<'pago' | Deudor | null>(null)
  const { datos, error, recargar } = useDatos(async () => {
    const [deudores, ajustes] = await Promise.all([
      pedir<Deudor[]>(sb.from('v_deudores').select('*').order('orden')),
      pedir<Ajustes>(sb.from('ajustes_casas').select('*').single()),
    ])
    return { deudores, ajustes }
  }, [])
  if (!datos) return <Cargando error={error} />

  const { ajustes } = datos
  // Primero quien debe desde hace más tiempo; a igual fecha, quien debe más.
  const lista = datos.deudores.toSorted((a, b) =>
    (a.pendiente[0].fecha ?? '').localeCompare(b.pendiente[0].fecha ?? '') || b.saldo - a.saldo)
  const conAtraso = lista.filter((d) => atrasado(d) > 0)
  const total = sumar(lista.map((d) => d.saldo))
  const totalAtrasado = sumar(lista.map(atrasado))

  return (
    <>
      <p className="no-imprimir"><Link to="/casas">Todas las casas</Link></p>
      <header className="titulo"><div><h1>Casas que deben</h1><p className="tenue">Al {fecha(hoy())}</p></div></header>
      <Aviso>{error}</Aviso>
      <div className="saldos">
        <div><span>Por cobrar</span><b className="cifra">{dinero(total)}</b><small>{plural(lista.length, 'casa', 'casas')}</small></div>
        <div><span>Atrasado</span><b className={totalAtrasado > 0 ? 'cifra negativo' : 'cifra'}>{dinero(totalAtrasado)}</b><small>de meses anteriores, {plural(conAtraso.length, 'casa', 'casas')}</small></div>
        <div><span>De este mes</span><b className="cifra">{dinero(sumar([total, -totalAtrasado]))}</b><small>todavía sin atraso</small></div>
      </div>
      <section>
        <div className="acciones">
          <button className="boton suave" onClick={() => setAbierto('pago')}>Datos para pagar</button>
          <button className="boton suave" disabled={!lista.length} onClick={() => window.print()}>Imprimir o guardar PDF</button>
          <button className="boton suave" disabled={!lista.length} onClick={() => descargarCsv(`Casas que deben ${hoy()}`, [
            ['Casa', 'Propietario', 'Teléfono', 'Debe', 'Atrasado', 'Desde', 'Mantenimientos pendientes', 'Último pago'],
            ...lista.map((d) => [d.nombre, d.propietario, d.telefono, d.saldo, atrasado(d),
              d.pendiente[0].fecha ?? 'Antes de usar la app', String(meses(d)), d.ultimo_pago ?? '']),
          ])}>Descargar para Excel</button>
        </div>
        {!lista.length ? <p className="vacio">Ninguna casa debe.</p> : (
          <ul className="lista">
            {lista.map((d) => (
              <li key={d.id} className="renglon deudor">
                <div>
                  <strong><Link className="nombre" to={`/casas/${d.id}`}>{d.nombre}</Link></strong>
                  {d.propietario && <span>{d.propietario}</span>}
                  <small>Debe desde {desde(d)}{meses(d) > 0 && ` · ${plural(meses(d), 'mantenimiento', 'mantenimientos')}`}</small>
                  <small>{d.ultimo_pago ? `Último pago ${fecha(d.ultimo_pago)}` : 'Sin pagos'}</small>
                </div>
                <div className="derecha">
                  <b className={atrasado(d) > 0 ? 'cifra negativo' : 'cifra'}>{dinero(d.saldo)}</b>
                  <button className="boton suave no-imprimir" onClick={() => setAbierto(d)} aria-label={`Recordar a ${d.nombre}`}>Recordar</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {abierto === 'pago' && (
        <Dialogo titulo="Datos para pagar" cerrar={() => setAbierto(null)}>
          <Formulario boton="Guardar" alEnviar={async (d) => {
            await pedir(sb.from('ajustes_casas').update({ datos_pago: String(d.get('datos')).trim() }).eq('id', true).select().single())
            setAbierto(null)
            recargar()
          }}>
            <Campo etiqueta="Banco, CLABE y a nombre de quién" ayuda="Se agrega a todos los recordatorios.">
              <textarea name="datos" rows={4} maxLength={500} defaultValue={ajustes.datos_pago} />
            </Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto && abierto !== 'pago' && <Recordar d={abierto} datosPago={ajustes.datos_pago} cerrar={() => setAbierto(null)} />}
    </>
  )
}

function Recordar({ d, datosPago, cerrar }: { d: Deudor; datosPago: string; cerrar: () => void }) {
  const [texto, setTexto] = useState(() => recordatorio(d, datosPago))
  const [copiado, setCopiado] = useState('')
  const numero = paraWhatsApp(d.telefono)
  return (
    <Dialogo titulo={`Recordatorio a ${d.nombre}`} cerrar={cerrar}>
      <Campo etiqueta="Mensaje" ayuda="Puedes cambiarlo antes de mandarlo.">
        <textarea rows={11} value={texto} onChange={(e) => { setTexto(e.target.value); setCopiado('') }} />
      </Campo>
      <p className="tenue">{numero
        ? `Se abre la conversación con ${d.telefono}. Tú presionas enviar.`
        : <>{d.telefono ? 'El teléfono guardado no parece completo' : 'Esta casa no tiene teléfono guardado'}, así que WhatsApp te pedirá elegir el contacto. Lo puedes guardar en <Link to={`/casas/${d.id}`}>Datos y cuota</Link>.</>}</p>
      <div className="acciones">
        <a className="boton" href={`https://wa.me/${numero}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
        <button type="button" className="boton suave" onClick={() => navigator.clipboard.writeText(texto).then(
          () => setCopiado('Copiado.'), () => setCopiado('No se pudo copiar. Selecciona el texto y cópialo.'))}>Copiar mensaje</button>
        <span role="status">{copiado}</span>
      </div>
    </Dialogo>
  )
}
