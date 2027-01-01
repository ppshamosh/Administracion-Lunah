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

/** Las capturas pegadas llegan todas como "image.png"; se les da un nombre que las distinga. */
function nombrar(f: File, i: number) {
  if (f.name && !/^image\.\w+$/i.test(f.name)) return f
  const hora = new Date().toLocaleTimeString('es-MX', { hour12: false }).replaceAll(':', '.')
  const ext = f.type === 'image/jpeg' ? 'jpg' : f.type.split('/')[1]
  return new File([f], `Pegado ${hora}${i ? ` (${i + 1})` : ''}.${ext}`, { type: f.type })
}

/** La foto de un celular puede pesar más de 10 MB; se reduce sin perder lo que dice el comprobante. */
async function prepararFoto(f: File) {
  const nombre = `Foto ${new Date().toLocaleTimeString('es-MX', { hour12: false }).replaceAll(':', '.')}`
  try {
    const original = await createImageBitmap(f)
    const escala = Math.min(1, 2400 / Math.max(original.width, original.height))
    const lienzo = document.createElement('canvas')
    lienzo.width = Math.round(original.width * escala)
    lienzo.height = Math.round(original.height * escala)
    lienzo.getContext('2d')!.drawImage(original, 0, 0, lienzo.width, lienzo.height)
    original.close()
    const jpg = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, 'image/jpeg', 0.85))
    if (jpg) return new File([jpg], `${nombre}.jpg`, { type: 'image/jpeg' })
  } catch {
    // Si el navegador no puede abrir la foto, se envía como salió de la cámara.
  }
  return new File([f], `${nombre}.${f.name.split('.').pop() || 'jpg'}`, { type: f.type })
}

export function Archivos({ archivos, cambiar, etiqueta }: {
  archivos: File[]; cambiar: (a: File[]) => void; etiqueta: string
}) {
  const [aviso, setAviso] = useState('')
  const [preparando, setPreparando] = useState(false)
  const camara = useRef<HTMLInputElement>(null)
  const agregar = useRef<(nuevos: File[]) => void>(() => {})
  useEffect(() => {
    agregar.current = (nuevos) => { setAviso(''); cambiar([...archivos, ...nuevos]) }
  })

  // Ctrl+V funciona en cualquier parte de la página, sin tener que hacer clic antes.
  useEffect(() => {
    function alPegar(e: ClipboardEvent) {
      const pegados = [...(e.clipboardData?.files ?? [])]
      if (!pegados.length) return
      // Al copiar de Excel o Word vienen texto e imagen: dentro de un campo se quiere el texto.
      const enCampo = e.target instanceof Element && e.target.closest('input, textarea')
      if (enCampo && e.clipboardData?.types.includes('text/plain')) return
      e.preventDefault()
      agregar.current(pegados.map(nombrar))
    }
    document.addEventListener('paste', alPegar)
    return () => document.removeEventListener('paste', alPegar)
  }, [])

  async function pegar() {
    try {
      const pegados: File[] = []
      for (const item of await navigator.clipboard.read()) {
        const tipo = item.types.find((t) => t.startsWith('image/'))
        if (tipo) pegados.push(nombrar(new File([await item.getType(tipo)], '', { type: tipo }), pegados.length))
      }
      if (pegados.length) agregar.current(pegados)
      else setAviso('No hay ninguna imagen copiada. Copia la imagen del comprobante e intenta de nuevo.')
    } catch {
      setAviso('El navegador no dejó leer lo copiado. Usa Ctrl+V o elige el archivo.')
    }
  }

  async function tomarFoto(f?: File) {
    if (!f) return
    setPreparando(true)
    agregar.current([await prepararFoto(f)])
    setPreparando(false)
  }

  return (
    <div className="campo">
      <div className="soltar">
        <label>
          <strong>{etiqueta}</strong>
          <small>Foto, PDF, XML o Excel, hasta 10 MB cada uno</small>
          <input type="file" multiple accept={ACEPTA}
            onChange={(e) => { agregar.current([...(e.target.files ?? [])]); e.target.value = '' }} />
        </label>
        <div className="solo-celular">
          <input ref={camara} type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden="true"
            onChange={(e) => { void tomarFoto(e.target.files?.[0]); e.target.value = '' }} />
          <button type="button" className="boton" disabled={preparando} onClick={() => camara.current?.click()}>
            {preparando ? 'Preparando foto…' : 'Tomar foto'}</button>
        </div>
        <button type="button" className="boton suave" onClick={pegar}>Pegar imagen copiada</button>
        <small className="con-teclado">o presiona Ctrl+V</small>
      </div>
      {aviso && <Aviso>{aviso}</Aviso>}
      {archivos.map((f, i) => (
        <div className="adjunto" key={`${f.name}${i}`}>
          <Miniatura archivo={f} />
          <span>{f.name}</span>
          <button type="button" className="enlace" onClick={() => cambiar(archivos.filter((_, j) => j !== i))}>Quitar</button>
        </div>
      ))}
    </div>
  )
}

/** Deja ver qué se pegó antes de enviarlo. */
function Miniatura({ archivo }: { archivo: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!/^image\/(png|jpeg|webp)$/.test(archivo.type)) return setUrl('')
    const u = URL.createObjectURL(archivo)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [archivo])
  return url ? <img src={url} alt="" /> : null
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
                Folio {s.folio} · {area(s.area_id)}{s.caja_de && ' · Caja chica'}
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
