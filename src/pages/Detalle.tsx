import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { dinero, fecha, hoy, momento, pedir, sb, subirArchivos, useApp, useDatos, type Cuenta, type Solicitud } from '../lib'
import { Archivos, Aviso, Campo, Cargando, Chip, Dialogo, Formulario } from '../ui'

type Archivo = { id: number; clase: 'comprobante' | 'pago'; ruta: string; nombre: string; url?: string }
type Voto = { usuario_id: string; ronda: number; aprobada: boolean }
type Evento = { id: number; usuario_id: string; accion: string; detalle: string; creado_en: string }

export function Detalle() {
  const { id = '' } = useParams()
  const { yo, area, areas, nombre, misAreas } = useApp()
  const [abierto, setAbierto] = useState<'autorizar' | 'rechazar' | 'cancelar' | 'pagar' | null>(null)
  const { datos, error, recargar } = useDatos(async () => {
    const s = await pedir<Solicitud | null>(sb.from('solicitudes').select('*').eq('id', id).maybeSingle())
    if (!s) return null
    const [archivos, votos, historial] = await Promise.all([
      pedir<Archivo[]>(sb.from('archivos').select('*').eq('solicitud_id', id).order('id')),
      pedir<Voto[]>(sb.from('autorizaciones').select('*').eq('solicitud_id', id).eq('ronda', s.ronda)),
      pedir<Evento[]>(sb.from('historial').select('*').eq('solicitud_id', id).order('id', { ascending: false })),
    ])
    if (archivos.length) {
      const urls = await pedir<{ signedUrl: string }[]>(
        sb.storage.from('comprobantes').createSignedUrls(archivos.map((a) => a.ruta), 3600))
      archivos.forEach((a, i) => { a.url = urls[i]?.signedUrl })
    }
    return { s, archivos, votos, historial }
  }, [id])
  if (datos === undefined) return <Cargando error={error} />
  if (!datos) return <p className="vacio">Este comprobante no existe o no es de tu área. <Link to="/comprobantes">Ver comprobantes</Link></p>

  const { s, archivos, votos, historial } = datos
  const ar = areas.find((a) => a.id === s.area_id)
  const aprobadas = votos.filter((v) => v.aprobada)
  const meToca = s.estado === 'pendiente' && misAreas.some((a) => a.id === s.area_id) && !votos.some((v) => v.usuario_id === yo.id)
  const edito = yo.es_captura || (yo.es_caja && s.caja_de === yo.id)
  const listo = () => { setAbierto(null); recargar() }

  return (
    <>
      <header className="titulo">
        <div><p className="tenue">Folio {s.folio} · {area(s.area_id)}</p><h1>{s.proveedor}</h1></div>
        <Chip estado={s.estado} />
      </header>
      <Aviso>{error}</Aviso>
      <div className="hoja">
        <p className="grande cifra">{dinero(s.monto)}</p>
        <p>{s.concepto}</p>
        <dl>
          <div><dt>Fecha del comprobante</dt><dd>{fecha(s.fecha_comprobante)}</dd></div>
          {s.fecha_limite && <div><dt>Pagar antes del</dt><dd>{fecha(s.fecha_limite)}</dd></div>}
          <div><dt>Autorizaciones</dt><dd>{aprobadas.length} de {ar?.autorizaciones_requeridas}
            {aprobadas.length > 0 && ` (${aprobadas.map((v) => nombre(v.usuario_id)).join(', ')})`}</dd></div>
          {s.caja_de && <div><dt>Pagado de caja chica por</dt><dd>{nombre(s.caja_de)}</dd></div>}
          {s.pago_fecha && <div><dt>Pagado</dt><dd>{fecha(s.pago_fecha)}, {s.pago_metodo} {s.pago_referencia}</dd></div>}
        </dl>
        {s.notas && <p className="notas">{s.notas}</p>}
        <h2>Archivos</h2>
        <div className="archivos">
          {archivos.map((a) => (
            <a key={a.id} href={a.url} target="_blank" rel="noreferrer">
              {/\.(jpe?g|png|webp)$/i.test(a.ruta)
                ? <img src={a.url} alt="" loading="lazy" />
                : <span className="tipo">{a.ruta.split('.').pop()?.toUpperCase()}</span>}
              <small>{a.clase === 'pago' ? 'Pago: ' : ''}{a.nombre}</small>
            </a>
          ))}
        </div>
        <div className="acciones">
          {meToca && <button className="boton" onClick={() => setAbierto('autorizar')}>Autorizar</button>}
          {meToca && <button className="boton suave" onClick={() => setAbierto('rechazar')}>Rechazar</button>}
          {yo.es_tesorero && s.estado === 'autorizado' && <button className="boton" onClick={() => setAbierto('pagar')}>Registrar pago</button>}
          {edito && ['pendiente', 'rechazado'].includes(s.estado) && <Link className="boton suave" to="corregir">Corregir</Link>}
          {edito && ['pendiente', 'rechazado', 'autorizado', 'comprobado'].includes(s.estado) &&
            <button className="enlace" onClick={() => setAbierto('cancelar')}>Cancelar comprobante</button>}
        </div>
      </div>
      <section>
        <h2>Historial</h2>
        <ol className="historial">
          {historial.map((h) => (
            <li key={h.id}>
              <strong>{h.accion.charAt(0).toUpperCase() + h.accion.slice(1)}</strong> por {nombre(h.usuario_id)}
              <small>{momento(h.creado_en)}</small>
              {h.detalle && <p>{h.detalle}</p>}
            </li>
          ))}
        </ol>
      </section>

      {(abierto === 'autorizar' || abierto === 'rechazar') && (
        <Dialogo titulo={`${abierto === 'autorizar' ? 'Autorizar' : 'Rechazar'} ${dinero(s.monto)}`} cerrar={() => setAbierto(null)}>
          <Formulario boton={abierto === 'autorizar' ? 'Autorizar' : 'Rechazar'} peligro={abierto === 'rechazar'}
            alEnviar={async (d) => {
              await pedir(sb.rpc('decidir_solicitud', {
                p_id: id, p_ronda: s.ronda, p_aprobar: abierto === 'autorizar', p_comentario: d.get('comentario') }))
              listo()
            }}>
            <p>{s.proveedor}: {s.concepto}</p>
            <Campo etiqueta={abierto === 'autorizar' ? 'Comentario (opcional)' : 'Motivo'}>
              <textarea name="comentario" rows={3} required={abierto === 'rechazar'} />
            </Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto === 'cancelar' && (
        <Dialogo titulo={`Cancelar folio ${s.folio}`} cerrar={() => setAbierto(null)}>
          <Formulario boton="Cancelar comprobante" peligro alEnviar={async (d) => {
            await pedir(sb.rpc('cancelar_solicitud', { p_id: id, p_motivo: d.get('motivo') }))
            listo()
          }}>
            <p>{s.estado === 'comprobado' ? 'El gasto deja de descontarse del saldo de caja chica.' : 'Ya no se podrá autorizar ni pagar.'} Queda guardado en el historial.</p>
            <Campo etiqueta="Motivo"><textarea name="motivo" rows={3} required /></Campo>
          </Formulario>
        </Dialogo>
      )}
      {abierto === 'pagar' && <Pagar s={s} cerrar={() => setAbierto(null)} listo={listo} />}
    </>
  )
}

function Pagar({ s, cerrar, listo }: { s: Solicitud; cerrar: () => void; listo: () => void }) {
  const [cuenta, setCuenta] = useState<Cuenta | null>(null)
  const [archivos, setArchivos] = useState<File[]>([])
  const { datos, error } = useDatos(() => pedir<Cuenta[]>(sb.from('v_cuentas').select('*').order('orden')), [])
  return (
    <Dialogo titulo={`Pagar ${dinero(s.monto)}`} cerrar={cerrar}>
      {!datos ? <Cargando error={error} /> : (
        <Formulario boton="Registrar pago" alEnviar={async (d) => {
          const subidos = await subirArchivos(s.id, archivos)
          await pedir(sb.rpc('pagar_solicitud', {
            p_id: s.id, p_cuenta: Number(d.get('cuenta')), p_fecha: d.get('fecha'),
            p_metodo: d.get('metodo'), p_referencia: d.get('referencia') ?? '', p_archivos: subidos }))
          listo()
        }}>
          <p>{s.proveedor}: {s.concepto}</p>
          <fieldset className="opciones">
            <legend>Sale de</legend>
            {datos.map((c) => (
              <label key={c.id}>
                <input type="radio" name="cuenta" value={c.id} required onChange={() => setCuenta(c)} />
                <span><strong>{c.nombre}</strong><small className="cifra">{dinero(c.saldo)} disponibles</small></span>
              </label>
            ))}
          </fieldset>
          {cuenta && cuenta.saldo < s.monto && (
            <Aviso>{cuenta.tipo === 'caja'
              ? 'No alcanza el efectivo de la caja chica.'
              : `La cuenta quedaría en ${dinero(sumarResta(cuenta.saldo, s.monto))}.`}</Aviso>
          )}
          {cuenta?.tipo === 'caja' ? <input type="hidden" name="metodo" value="efectivo" /> : (
            <div className="par">
              <Campo etiqueta="Forma de pago">
                <select name="metodo"><option value="transferencia">Transferencia</option><option value="cheque">Cheque</option></select>
              </Campo>
              <Campo etiqueta="Número de cheque o referencia"><input name="referencia" maxLength={100} /></Campo>
            </div>
          )}
          <Campo etiqueta="Fecha de pago"><input name="fecha" type="date" required defaultValue={hoy()} /></Campo>
          <Archivos archivos={archivos} cambiar={setArchivos} etiqueta="Adjuntar comprobante de pago (opcional)" />
        </Formulario>
      )}
    </Dialogo>
  )
}

const sumarResta = (a: number, b: number) => (Math.round(a * 100) - Math.round(b * 100)) / 100
