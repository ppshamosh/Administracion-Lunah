import { createClient } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const llave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const configurada = Boolean(url && llave)
export const sb = createClient(url || 'http://sin-configurar.invalid', llave || 'sin-configurar')

// ------------------------------------------------------------ tipos

export type Estado = 'pendiente' | 'autorizado' | 'rechazado' | 'pagado' | 'cancelado' | 'comprobado'
export type Perfil = {
  id: string; nombre: string; correo: string; activo: boolean
  es_admin: boolean; es_captura: boolean; es_tesorero: boolean; es_caja: boolean
}
export type Area = {
  id: number; nombre: string; descripcion: string; autorizaciones_requeridas: number
  area_autorizadores: { usuario_id: string }[]
}
export type Solicitud = {
  id: string; folio: number; area_id: number; concepto: string; proveedor: string; monto: number
  fecha_comprobante: string; fecha_limite: string | null; notas: string; estado: Estado; ronda: number
  pago_fecha: string | null; pago_metodo: string | null; pago_referencia: string | null
  creado_por: string; creado_en: string; caja_de: string | null
}
export type Cuenta = {
  id: number; nombre: string; tipo: 'chequera' | 'caja'; banco: string; saldo_inicial: number; saldo: number
}
export type Movimiento = {
  id: number; cuenta_id: number; tipo: 'ingreso' | 'egreso'; monto: number; fecha: string
  concepto: string; referencia: string; solicitud_id: string | null; traspaso_id: string | null; caja_de: string | null
  anulado_en: string | null; anulado_motivo: string | null; saldo: number
}

export type Casa = {
  id: number; nombre: string; propietario: string; telefono: string; correo: string
  cuota: number; saldo_inicial: number; saldo: number; ultimo_pago: string | null
}
export type Ajustes = { cargo_proximo: string | null; datos_pago: string }
/** Lo que falta de pagar, de lo más antiguo a lo más nuevo. Sin fecha: lo que debía antes de usar la app. */
export type Pendiente = { fecha: string | null; periodo: string | null; concepto: string; falta: number }
export type Deudor = {
  id: number; nombre: string; propietario: string; telefono: string; saldo: number; ultimo_pago: string | null
  pendiente: Pendiente[]
}
export type Renglon = {
  casa_id: number; tipo: 'cargo' | 'pago'; id: number; fecha: string; concepto: string; referencia: string
  monto: number; lote: string | null; anulado_en: string | null; anulado_motivo: string | null; saldo: number
}

/** Saldo positivo: trae dinero del conjunto. Negativo: puso de su bolsa y se le debe. */
export type Caja = {
  usuario_id: string; nombre: string; activa: boolean; saldo_inicial: number
  entregado: number; comprobado: number; por_autorizar: number; saldo: number
}
export type RenglonCaja = {
  usuario_id: string; tipo: 'entrega' | 'gasto' | 'devolucion'; orden: number; id: number; fecha: string
  concepto: string; referencia: string; monto: number; solicitud_id: string | null
  anulado_en: string | null; anulado_motivo: string | null; saldo: number
}

export const ESTADOS: Record<Estado, string> = {
  pendiente: 'Por autorizar', autorizado: 'Por pagar', rechazado: 'Rechazado',
  pagado: 'Pagado', cancelado: 'Cancelado', comprobado: 'Comprobado',
}

// ------------------------------------------------------------ contexto de la persona

export type Contexto = { yo: Perfil; perfiles: Perfil[]; areas: Area[]; recargar: () => Promise<void> }
export const ContextoApp = createContext<Contexto>(null!)
export function useApp() {
  const c = useContext(ContextoApp)
  return {
    ...c,
    misAreas: c.areas.filter((a) => a.area_autorizadores.some((x) => x.usuario_id === c.yo.id)),
    area: (id: number) => c.areas.find((a) => a.id === id)?.nombre ?? '',
    nombre: (id: string) => c.perfiles.find((p) => p.id === id)?.nombre ?? '',
  }
}

// ------------------------------------------------------------ formato

const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
export const dinero = (n: number) => pesos.format(n)
export const sumar = (ns: number[]) => ns.reduce((t, n) => t + Math.round(n * 100), 0) / 100
const ZONA = 'America/Mexico_City'
export const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date())
export const fecha = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const momento = (d: string) =>
  new Date(d).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ZONA })

export const mesLargo = (mes: string) =>
  new Date(`${mes.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export const finDeMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return `${mes}-${new Date(Date.UTC(a, m, 0)).getUTCDate()}`
}

/** Descarga una tabla que Excel abre directamente. */
export function descargarCsv(nombre: string, filas: (string | number)[][]) {
  // Un texto que empieza con = + - @ se ejecutaría como fórmula en Excel.
  const celda = (v: string | number) =>
    typeof v === 'number' ? v.toFixed(2) : `"${v.replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`
  const url = URL.createObjectURL(new Blob(['\uFEFF' + filas.map((f) => f.map(celda).join(',')).join('\r\n')], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `${nombre}.csv` })
  a.click()
  URL.revokeObjectURL(url)
}

// ------------------------------------------------------------ datos

type Falla = { message: string; code?: string }
export function mensaje(e: unknown): string {
  const { message = '', code } = (e ?? {}) as Falla
  if (code === 'P0001') return message
  if (/fetch|network/i.test(message)) return 'No hay conexión. Revisa tu internet e intenta de nuevo.'
  if (/invalid login/i.test(message)) return 'El correo o la contraseña no son correctos.'
  if (/already registered/i.test(message)) return 'Ese correo ya está registrado. Entra con tu contraseña.'
  if (/password should/i.test(message)) return 'La contraseña es muy corta o muy fácil de adivinar.'
  if (/not confirmed/i.test(message)) return 'Falta confirmar tu correo. Revisa tu bandeja de entrada.'
  if (/rate limit/i.test(message)) return 'Demasiados intentos. Espera unos minutos.'
  if (/mime type/i.test(message)) return 'Ese tipo de archivo no se acepta. Usa foto, PDF, XML o Excel.'
  if (/maximum allowed size/i.test(message)) return 'El archivo pesa más de 10 MB.'
  if (code === '23505') return 'Ya existe un registro con ese nombre.'
  if (code === '42501' || /row-level security/i.test(message)) return 'No tienes permiso para hacer esto.'
  return `No se pudo completar. ${message}`
}

/** Devuelve los datos de una consulta o lanza su error. */
export async function pedir<T>(consulta: PromiseLike<{ data: unknown; error: Falla | null }>): Promise<T> {
  const { data, error } = await consulta
  if (error) throw error
  return data as T
}

export function useDatos<T>(cargar: () => Promise<T>, dependencias: unknown[]) {
  const [estado, setEstado] = useState<{ datos?: T; error?: string }>({})
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vigente = true
    cargar().then(
      (datos) => vigente && setEstado({ datos }),
      (e) => vigente && setEstado((s) => ({ ...s, error: mensaje(e) })),
    )
    return () => { vigente = false }
    // Quien llama decide de qué depende la consulta.
  }, [...dependencias, vuelta])
  return { ...estado, recargar: useCallback(() => setVuelta((v) => v + 1), []) }
}

const TIPOS: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
  pdf: 'application/pdf', xml: 'application/xml', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
export const ACEPTA = Object.keys(TIPOS).map((x) => `.${x}`).join(',')

export async function subirArchivos(solicitud: string, archivos: File[]) {
  // Se revisa todo antes de subir, para no dejar archivos a medias.
  const listos = archivos.map((f) => {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    if (!TIPOS[ext]) throw { message: `"${f.name}" no se acepta. Usa foto, PDF, XML o Excel.`, code: 'P0001' }
    if (f.size > 10 * 1024 * 1024) throw { message: `"${f.name}" pesa más de 10 MB.`, code: 'P0001' }
    return { f, ruta: `${solicitud}/${crypto.randomUUID()}.${ext}`, contentType: TIPOS[ext] }
  })
  return Promise.all(listos.map(async ({ f, ruta, contentType }) => {
    // El navegador envía el tipo del propio archivo, así que se fija aquí.
    await pedir(sb.storage.from('comprobantes').upload(ruta, new Blob([f], { type: contentType }), { contentType }))
    return { ruta, nombre: f.name }
  }))
}
