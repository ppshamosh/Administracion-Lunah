import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { hoy, pedir, sb, subirArchivos, useApp, useDatos, type Solicitud } from '../lib'
import { Archivos, Campo, CampoMonto, Cargando, Formulario } from '../ui'

export function Captura() {
  const { id } = useParams()
  const { datos, error } = useDatos(
    async () => id ? pedir<Solicitud>(sb.from('solicitudes').select('*').eq('id', id).single()) : null, [id])
  if (datos === undefined) return <Cargando error={error} />
  return <Hoja key={id ?? 'nuevo'} s={datos} />
}

function Hoja({ s }: { s: Solicitud | null }) {
  const { yo, areas } = useApp()
  const [params] = useSearchParams()
  const [caja, setCaja] = useState(s ? Boolean(s.caja_de) : yo.es_caja && (!yo.es_captura || params.has('caja')))
  const ir = useNavigate()
  const [archivos, setArchivos] = useState<File[]>([])
  async function guardar(d: FormData) {
    if (!s && !archivos.length) throw { message: 'Adjunta al menos un comprobante.', code: 'P0001' }
    const id = s?.id ?? crypto.randomUUID()
    const subidos = await subirArchivos(id, archivos)
    await pedir(sb.rpc(s ? 'corregir_solicitud' : 'crear_solicitud', {
      p_id: id, p_area: Number(d.get('area')), p_concepto: d.get('concepto'), p_proveedor: d.get('proveedor'),
      p_monto: d.get('monto'), p_fecha_comprobante: d.get('fecha'), p_fecha_limite: d.get('limite') || null,
      p_notas: d.get('notas'), p_archivos: subidos, ...(!s && { p_caja: caja }),
    }))
    ir(`/comprobantes/${id}`, { replace: true })
  }
  return (
    <>
      <header className="titulo"><h1>{s ? `Corregir folio ${s.folio}` : caja ? 'Subir gasto de caja chica' : 'Subir comprobante'}</h1></header>
      <div className="hoja">
        {s && <p className="tenue">Al guardar, el área tendrá que autorizarlo de nuevo.</p>}
        <Formulario alEnviar={guardar} boton={s ? 'Guardar y enviar a autorizar' : 'Enviar a autorizar'}>
          <Archivos archivos={archivos} cambiar={setArchivos} etiqueta={s ? 'Agregar otro comprobante' : 'Elegir comprobantes'} />
          {!s && yo.es_captura && yo.es_caja && (
            <fieldset className="opciones">
              <legend>Cómo se paga</legend>
              <label>
                <input type="radio" name="pago" checked={!caja} onChange={() => setCaja(false)} />
                <span><strong>Lo paga el tesorero</strong><small>Cuando el área lo autorice</small></span>
              </label>
              <label>
                <input type="radio" name="pago" checked={caja} onChange={() => setCaja(true)} />
                <span><strong>Ya lo pagué de caja chica</strong><small>Se descuenta de tu saldo al autorizarse</small></span>
              </label>
            </fieldset>
          )}
          <fieldset className="opciones">
            <legend>Área</legend>
            {areas.map((a) => (
              <label key={a.id}>
                <input type="radio" name="area" value={a.id} required defaultChecked={s?.area_id === a.id} />
                <span><strong>{a.nombre}</strong><small>{a.descripcion}</small></span>
              </label>
            ))}
          </fieldset>
          <Campo etiqueta={caja ? 'A quién se le pagó' : 'A quién se le paga'}><input name="proveedor" required maxLength={200} defaultValue={s?.proveedor} /></Campo>
          <Campo etiqueta="Concepto"><input name="concepto" required maxLength={200} defaultValue={s?.concepto} placeholder="Cloro para alberca" /></Campo>
          <div className="par">
            <CampoMonto inicial={s?.monto} />
            <Campo etiqueta="Fecha del comprobante"><input name="fecha" type="date" required defaultValue={s?.fecha_comprobante ?? hoy()} /></Campo>
          </div>
          {!caja && <Campo etiqueta="Pagar antes del (opcional)"><input name="limite" type="date" defaultValue={s?.fecha_limite ?? ''} /></Campo>}
          <Campo etiqueta="Notas (opcional)"><textarea name="notas" rows={3} defaultValue={s?.notas} /></Campo>
        </Formulario>
      </div>
    </>
  )
}
