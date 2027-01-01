import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router'
import { configurada, ContextoApp, mensaje, pedir, sb, type Area, type Contexto, type Perfil } from './lib'
import { Acceso } from './pages/Acceso'
import { Caja } from './pages/Caja'
import { Captura } from './pages/Captura'
import { Casa } from './pages/Casa'
import { Casas } from './pages/Casas'
import { Comprobantes } from './pages/Comprobantes'
import { Configuracion } from './pages/Configuracion'
import { Deudores } from './pages/Deudores'
import { Detalle } from './pages/Detalle'
import { Inicio } from './pages/Inicio'
import { Reporte } from './pages/Reporte'
import { Tesoreria } from './pages/Tesoreria'
import { Aviso } from './ui'

export function App() {
  const [usuario, setUsuario] = useState<string | null | undefined>()
  const [datos, setDatos] = useState<Omit<Contexto, 'recargar'> | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!configurada) return
    const { data } = sb.auth.onAuthStateChange((_, sesion) => setUsuario(sesion?.user.id ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  const recargar = useCallback(async () => {
    if (!usuario) return setDatos(null)
    try {
      const [perfiles, areas] = await Promise.all([
        pedir<Perfil[]>(sb.from('perfiles').select('*').order('nombre')),
        pedir<Area[]>(sb.from('areas').select('*, area_autorizadores(usuario_id)').order('orden')),
      ])
      const yo = perfiles.find((p) => p.id === usuario)
      if (!yo) throw { message: 'Tu cuenta no tiene perfil. Avisa a quien configura la app.', code: 'P0001' }
      setDatos({ yo, perfiles, areas })
      setError('')
    } catch (e) {
      setError(mensaje(e))
    }
  }, [usuario])
  useEffect(() => { void recargar() }, [recargar])

  if (!configurada) return (
    <main className="centro"><h1>Falta conectar la base de datos</h1>
      <p>Agrega <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> en Vercel y vuelve a publicar.</p></main>
  )
  if (usuario === null) return <Acceso />
  const salir = () => { void sb.auth.signOut({ scope: 'local' }) }
  if (!datos || datos.yo.id !== usuario) return (
    <main className="centro">{error
      ? <><Aviso>{error}</Aviso><button className="boton" onClick={recargar}>Reintentar</button><button className="enlace" onClick={salir}>Salir</button></>
      : <p className="tenue" role="status">Cargando…</p>}</main>
  )
  const { yo } = datos
  if (!yo.activo) return (
    <main className="centro">
      <h1>Hola, {yo.nombre}</h1>
      <p>Tu registro está listo. Falta que quien configura la app te dé acceso.</p>
      <button className="boton" onClick={recargar}>Ya me dieron acceso</button>
      <button className="enlace" onClick={salir}>Salir</button>
    </main>
  )
  const veCuentas = yo.es_tesorero || yo.es_admin
  const veCaja = veCuentas || yo.es_caja
  const sube = yo.es_captura || yo.es_caja
  const veCasas = veCuentas || yo.es_captura
  return (
    <ContextoApp.Provider value={{ ...datos, recargar }}>
      <div className="marco">
        <aside>
          <p className="marca"><img src="/icono.svg" alt="" width="28" height="28" />Lunah</p>
          <nav aria-label="Principal">
            <NavLink to="/" end>Inicio</NavLink>
            <NavLink to="/comprobantes">Comprobantes</NavLink>
            {veCaja && <NavLink to="/caja">Caja chica</NavLink>}
            {veCuentas && <NavLink to="/tesoreria">Tesorería</NavLink>}
            {veCasas && <NavLink to="/casas">Casas</NavLink>}
            {veCuentas && <NavLink to="/reporte">Reporte</NavLink>}
            {yo.es_admin && <NavLink to="/configuracion">Configurar</NavLink>}
          </nav>
          <p className="persona"><span>{yo.nombre}</span><button className="enlace" onClick={salir}>Salir</button></p>
        </aside>
        <main>
          <Routes>
            <Route index element={<Inicio />} />
            <Route path="comprobantes" element={<Comprobantes />} />
            {sube && <Route path="comprobantes/nuevo" element={<Captura />} />}
            {sube && <Route path="comprobantes/:id/corregir" element={<Captura />} />}
            <Route path="comprobantes/:id" element={<Detalle />} />
            {veCaja && <Route path="caja" element={<Caja />} />}
            {veCuentas && <Route path="tesoreria" element={<Tesoreria />} />}
            {veCuentas && <Route path="reporte" element={<Reporte />} />}
            {veCasas && <Route path="casas" element={<Casas />} />}
            {veCasas && <Route path="casas/deben" element={<Deudores />} />}
            {veCasas && <Route path="casas/:id" element={<Casa />} />}
            {yo.es_admin && <Route path="configuracion" element={<Configuracion />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </ContextoApp.Provider>
  )
}
