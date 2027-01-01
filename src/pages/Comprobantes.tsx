import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ESTADOS, pedir, sb, useApp, useDatos, type Solicitud } from '../lib'
import { Aviso, Cargando, ListaSolicitudes } from '../ui'

const PAGINA = 50

export function Comprobantes() {
  const { yo, areas, misAreas } = useApp()
  const [filtros, setFiltros] = useSearchParams()
  const [cuantos, setCuantos] = useState(PAGINA)
  const estado = filtros.get('estado') ?? ''
  const area = filtros.get('area') ?? ''
  const texto = filtros.get('q') ?? ''
  const cambiar = (clave: string, valor: string) => {
    setCuantos(PAGINA)
    setFiltros((f) => { valor ? f.set(clave, valor) : f.delete(clave); return f }, { replace: true })
  }
  const { datos, error } = useDatos(async () => {
    let q = sb.from('solicitudes').select('*').order('folio', { ascending: false }).limit(cuantos + 1)
    if (estado) q = q.eq('estado', estado)
    if (area) q = q.eq('area_id', area)
    if (texto.trim()) {
      const t = texto.trim().replace(/[\\"%_*]/g, ' ')
      const folio = /^\d{1,9}$/.test(t) ? `,folio.eq.${t}` : ''
      q = q.or(`proveedor.ilike."%${t}%",concepto.ilike."%${t}%"${folio}`)
    }
    return pedir<Solicitud[]>(q)
  }, [estado, area, texto, cuantos])
  const visibles = yo.es_admin || yo.es_captura || yo.es_caja || yo.es_tesorero ? areas : misAreas

  return (
    <>
      <header className="titulo">
        <h1>Comprobantes</h1>
        {(yo.es_captura || yo.es_caja) && <Link className="boton" to="/comprobantes/nuevo">Subir comprobante</Link>}
      </header>
      <div className="filtros">
        <input type="search" placeholder="Buscar proveedor, concepto o folio" aria-label="Buscar"
          value={texto} onChange={(e) => cambiar('q', e.target.value)} />
        <select aria-label="Área" value={area} onChange={(e) => cambiar('area', e.target.value)}>
          <option value="">Todas las áreas</option>
          {visibles.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
        </select>
        <select aria-label="Estado" value={estado} onChange={(e) => cambiar('estado', e.target.value)}>
          <option value="">Todos los estados</option>
          {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {!datos ? <Cargando error={error} /> : (
        <>
          <Aviso>{error}</Aviso>
          <ListaSolicitudes lista={datos.slice(0, cuantos)} vacio="No hay comprobantes con estos filtros." />
          {datos.length > cuantos &&
            <button className="boton suave" onClick={() => setCuantos(cuantos + PAGINA)}>Ver más</button>}
        </>
      )}
    </>
  )
}
