import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ACEPTA, dinero, ESTADOS, fecha, hoy, mensaje, useApp, type Estado, type Solicitud } from './lib'

export const Chip = ({ estado }: { estado: Estado }) => <span className={`chip ${estado}`}>{ESTADOS[estado]}</span>

export const Aviso = ({ children }: { children?: ReactNode }) =>
  children ? <p className="aviso" role="alert">{children}</p> : null

export const Cargando = ({ error }: { error?: string }) =>
  error ? <Aviso>{error}</Aviso> : <p className="tenue" role="status">Cargando…</p>

export function Campo({ etiqueta, ayuda, children }: { etiqueta: string; ayuda?: string; children: ReactNode }) {
  return (
    <label className="campo">
      <span>{etiqueta}</span>
      {children}
      {ayuda && <small>{ayuda}</small>}
    </label>
  )
}

/** Formulario que se bloquea mientras guarda y muestra el error si algo falla. */
export function Formulario({ alEnviar, boton, peligro, children }: {
  alEnviar: (datos: FormData) => Promise<unknown>; boton: string; peligro?: boolean; children: ReactNode
}) {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (ocupado) return
    const datos = new FormData(e.currentTarget)
    setOcupado(true)
    setError('')
    try {
      await alEnviar(datos)
    } catch (x) {
      setError(mensaje(x))
    } finally {
      setOcupado(false)
    }
  }
  return (
    <form onSubmit={enviar}>
      {children}
      <Aviso>{error}</Aviso>
      <button className={peligro ? 'boton peligro' : 'boton'} disabled={ocupado}>{ocupado ? 'Guardando…' : boton}</button>
    </form>
  )
}

export function Dialogo({ titulo, cerrar, children }: { titulo: string; cerrar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} onClose={cerrar} aria-label={titulo}>
      <header>
        <h2>{titulo}</h2>
        <button type="button" className="cerrar" onClick={cerrar} aria-label="Cerrar">×</button>
      </header>
      {children}
    </dialog>
  )
}

export const CampoMonto = ({ inicial, nombre = 'monto', etiqueta = 'Monto', negativo }: {
  inicial?: number; nombre?: string; etiqueta?: string; negativo?: boolean
}) => (
  <Campo etiqueta={`${etiqueta} (pesos)`}>
    <input name={nombre} type="number" inputMode="decimal" step="0.01" min={negativo ? undefined : '0.01'}
      max="9999999999" required defaultValue={inicial} placeholder="0.00" />
  </Campo>
)

export function Archivos({ archivos, cambiar, etiqueta }: {
  archivos: File[]; cambiar: (a: File[]) => void; etiqueta: string
}) {
  return (
    <div className="campo">
      <label className="soltar">
        <strong>{etiqueta}</strong>
        <small>Foto, PDF, XML o Excel, hasta 10 MB cada uno</small>
        <input type="file" multiple accept={ACEPTA}
          onChange={(e) => { cambiar([...archivos, ...(e.target.files ?? [])]); e.target.value = '' }} />
      </label>
      {archivos.map((f, i) => (
        <div className="adjunto" key={`${f.name}${i}`}>
          <span>{f.name}</span>
          <button type="button" className="enlace" onClick={() => cambiar(archivos.filter((_, j) => j !== i))}>Quitar</button>
        </div>
      ))}
    </div>
  )
}

export function ListaSolicitudes({ lista, vacio }: { lista: Solicitud[]; vacio: string }) {
  const { area } = useApp()
  if (!lista.length) return <p className="vacio">{vacio}</p>
  return (
    <ul className="lista">
      {lista.map((s) => (
        <li key={s.id}>
          <Link to={`/comprobantes/${s.id}`}>
            <div>
              <strong>{s.proveedor}</strong>
              <span>{s.concepto}</span>
              <small>
                Folio {s.folio} · {area(s.area_id)}
                {s.fecha_limite && ['pendiente', 'autorizado'].includes(s.estado) && (
                  <span className={s.fecha_limite < hoy() ? 'vencido' : ''}>
                    {' · '}{s.fecha_limite < hoy() ? 'Venció' : 'Pagar antes del'} {fecha(s.fecha_limite)}
                  </span>
                )}
              </small>
            </div>
            <div className="derecha">
              <b className="cifra">{dinero(s.monto)}</b>
              <Chip estado={s.estado} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}
