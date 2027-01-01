import { useEffect, useState } from 'react'
import { mensaje, pedir, sb, useApp, type Area, type Perfil } from '../lib'
import { Aviso, Campo, Dialogo, Formulario } from '../ui'

export function Configuracion() {
  const { yo, perfiles, areas, recargar } = useApp()
  const [persona, setPersona] = useState<Perfil | null>(null)
  const [error, setError] = useState('')
  // Quien se acaba de registrar aparece sin tener que recargar la página.
  useEffect(() => {
    const actualizar = () => { void recargar() }
    actualizar()
    window.addEventListener('focus', actualizar)
    return () => window.removeEventListener('focus', actualizar)
  }, [recargar])
  const funciones = (p: Perfil) => [
    p.es_captura && 'Sube comprobantes', p.es_caja && 'Lleva caja chica', p.es_tesorero && 'Tesorería', p.es_admin && 'Configura la app',
    ...areas.filter((a) => autoriza(a, p)).map((a) => `Autoriza ${a.nombre}`),
  ].filter(Boolean).join(' · ')

  async function requeridas(a: Area, n: number) {
    setError('')
    try {
      await pedir(sb.from('areas').update({ autorizaciones_requeridas: n }).eq('id', a.id).select().single())
      await recargar()
    } catch (e) { setError(mensaje(e)) }
  }

  return (
    <>
      <header className="titulo"><h1>Configurar</h1></header>
      <section>
        <h2>Personas</h2>
        <p className="tenue">Cada persona entra a esta misma página y elige "crear cuenta". Después aparece aquí para que le des acceso.</p>
        <ul className="lista">
          {perfiles.toSorted((a, b) => Number(a.activo) - Number(b.activo)).map((p) => (
            <li key={p.id}>
              <button onClick={() => setPersona(p)}>
                <div><strong>{p.nombre}{p.id === yo.id && ' (tú)'}</strong><small>{p.correo}</small>
                  <small>{p.activo ? funciones(p) || 'Sin función asignada' : ''}</small></div>
                <span className={p.activo ? 'chip pagado' : 'chip pendiente'}>{p.activo ? 'Con acceso' : 'Sin acceso'}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Áreas</h2>
        <Aviso>{error}</Aviso>
        <ul className="lista">
          {areas.map((a) => {
            const quienes = perfiles.filter((p) => p.activo && autoriza(a, p))
            return (
              <li key={a.id} className="renglon">
                <div>
                  <strong>{a.nombre}</strong>
                  <span>{quienes.map((p) => p.nombre).join(', ') || 'Nadie autoriza todavía'}</span>
                  {quienes.length < a.autorizaciones_requeridas &&
                    <small className="vencido">Faltan personas: así nada de esta área se podrá pagar.</small>}
                </div>
                <label className="campo corto"><span>Autorizaciones necesarias</span>
                  <select value={a.autorizaciones_requeridas} onChange={(e) => requeridas(a, Number(e.target.value))}>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}
                  </select>
                </label>
              </li>
            )
          })}
        </ul>
      </section>

      {persona && (
        <Dialogo titulo={persona.nombre} cerrar={() => setPersona(null)}>
          <Formulario boton={persona.activo ? 'Guardar' : 'Dar acceso'} alEnviar={async (d) => {
            if (d.has('activo') && !['es_captura', 'es_caja', 'es_tesorero', 'es_admin', 'areas'].some((x) => d.has(x)))
              throw { message: 'Marca qué va a hacer esta persona: una función o al menos un área que autoriza.', code: 'P0001' }
            await pedir(sb.from('perfiles').update({
              nombre: String(d.get('nombre')).trim(), activo: d.has('activo'), es_captura: d.has('es_captura'),
              es_tesorero: d.has('es_tesorero'), es_caja: d.has('es_caja'), es_admin: d.has('es_admin'),
            }).eq('id', persona.id).select().single())
            const nuevas = d.getAll('areas').map(Number)
            const actuales = areas.filter((a) => autoriza(a, persona)).map((a) => a.id)
            const agregar = nuevas.filter((a) => !actuales.includes(a))
            const quitar = actuales.filter((a) => !nuevas.includes(a))
            if (agregar.length) await pedir(sb.from('area_autorizadores').insert(agregar.map((area_id) => ({ area_id, usuario_id: persona.id }))))
            if (quitar.length) await pedir(sb.from('area_autorizadores').delete().eq('usuario_id', persona.id).in('area_id', quitar))
            await recargar()
            setPersona(null)
          }}>
            <p className="tenue">{persona.correo}</p>
            <Campo etiqueta="Nombre"><input name="nombre" required maxLength={120} defaultValue={persona.nombre} /></Campo>
            <fieldset className="opciones">
              <legend>Acceso</legend>
              <Casilla nombre="activo" marcada titulo="Puede entrar" detalle="Quita la marca si la persona ya no participa" />
            </fieldset>
            <fieldset className="opciones">
              <legend>Función</legend>
              <Casilla nombre="es_captura" marcada={persona.es_captura} titulo="Administradora" detalle="Sube, corrige y cancela comprobantes" />
              <Casilla nombre="es_caja" marcada={persona.es_caja} titulo="Lleva caja chica" detalle="Sube lo que gasta en efectivo y se le lleva su saldo" />
              <Casilla nombre="es_tesorero" marcada={persona.es_tesorero} titulo="Tesorero" detalle="Paga lo autorizado y lleva las cuentas" />
              <Casilla nombre="es_admin" marcada={persona.es_admin} titulo="Configura la app" detalle="Da acceso y ve todo, incluidos los saldos" />
            </fieldset>
            <fieldset className="opciones">
              <legend>Autoriza</legend>
              {areas.map((a) => <Casilla key={a.id} nombre="areas" valor={a.id} marcada={autoriza(a, persona)} titulo={a.nombre} />)}
            </fieldset>
          </Formulario>
        </Dialogo>
      )}
    </>
  )
}

const autoriza = (a: Area, p: Perfil) => a.area_autorizadores.some((x) => x.usuario_id === p.id)

const Casilla = ({ nombre, valor, marcada, titulo, detalle }: {
  nombre: string; valor?: number; marcada: boolean; titulo: string; detalle?: string
}) => (
  <label>
    <input type="checkbox" name={nombre} value={valor} defaultChecked={marcada} />
    <span><strong>{titulo}</strong>{detalle && <small>{detalle}</small>}</span>
  </label>
)
