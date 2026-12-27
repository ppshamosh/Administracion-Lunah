import { useState } from 'react'
import { pedir, sb } from '../lib'
import { Campo, Formulario } from '../ui'

export function Acceso() {
  const [nuevo, setNuevo] = useState(false)
  const [confirmar, setConfirmar] = useState(false)
  async function enviar(d: FormData) {
    const email = String(d.get('correo')).trim()
    const password = String(d.get('clave'))
    if (!nuevo) return pedir(sb.auth.signInWithPassword({ email, password }))
    const r = await pedir<{ session: unknown }>(
      sb.auth.signUp({ email, password, options: { data: { nombre: String(d.get('nombre')).trim() } } }))
    if (!r.session) setConfirmar(true)
  }
  return (
    <main className="acceso">
      <section>
        <p className="marca"><img src="/icono.svg" alt="" width="36" height="36" />Administración Lunah</p>
        {confirmar ? <p>Te enviamos un correo. Ábrelo para confirmar tu registro y después entra aquí.</p> : (
          <Formulario key={String(nuevo)} alEnviar={enviar} boton={nuevo ? 'Crear mi cuenta' : 'Entrar'}>
            <h1>{nuevo ? 'Crear cuenta' : 'Entrar'}</h1>
            {nuevo && <Campo etiqueta="Tu nombre"><input name="nombre" required maxLength={120} autoComplete="name" /></Campo>}
            <Campo etiqueta="Correo"><input name="correo" type="email" required autoComplete="email" /></Campo>
            <Campo etiqueta="Contraseña" ayuda={nuevo ? 'Mínimo 8 caracteres' : undefined}>
              <input name="clave" type="password" required minLength={nuevo ? 8 : undefined}
                autoComplete={nuevo ? 'new-password' : 'current-password'} />
            </Campo>
          </Formulario>
        )}
        <button className="enlace" onClick={() => { setNuevo(!nuevo && !confirmar); setConfirmar(false) }}>
          {nuevo ? 'Ya tengo cuenta' : 'Es mi primera vez, crear cuenta'}
        </button>
      </section>
    </main>
  )
}
