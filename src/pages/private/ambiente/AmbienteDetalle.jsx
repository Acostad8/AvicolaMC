import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../context/AuthContext'
import { formatDate } from '../../../lib/utils'
import PageHeader from '../../../components/ui/PageHeader'
import Button from '../../../components/ui/Button'
import { Skeleton } from '../../../components/ui/Skeleton'
import {
  Pencil, Clock, Lock, Building2, Calendar, FileText,
  CloudSun, Thermometer, Droplets, GlassWater, AlertTriangle,
} from 'lucide-react'

function msDesdeCreacion(created_at) {
  return created_at ? Date.now() - new Date(created_at).getTime() : Infinity
}

function SideCard({ title, icon: Icon, gradient, children }) {
  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2 pb-3 border-b border-stone-100 dark:border-stone-800">
        <div className={`w-6 h-6 bg-gradient-to-br ${gradient} rounded-md flex items-center justify-center`}>
          <Icon className="h-3 w-3 text-white" />
        </div>
        <h3 className="text-xs font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wide">{title}</h3>
      </div>
      {children}
    </div>
  )
}

function InfoRow({ label, value, accent }) {
  return (
    <div>
      <p className="text-[10px] text-stone-400 dark:text-stone-500 uppercase tracking-wide font-semibold">{label}</p>
      <p className={`text-sm font-semibold mt-0.5 ${accent || 'text-stone-800 dark:text-stone-100'}`}>{value ?? '—'}</p>
    </div>
  )
}

function fmtNum(v, suf = '', dec = 1) {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  return `${Number(v).toFixed(dec)}${suf}`
}

export default function AmbienteDetalle() {
  const { id } = useParams()
  const { isAdmin } = useAuth()

  const { data: reg, isLoading } = useQuery({
    queryKey: ['ambiente-detalle', id],
    queryFn: async () => {
      const { data } = await supabase
        .from('condiciones_ambientales')
        .select('*, galpon:galpones(nombre), registrado:perfiles(nombre_completo)')
        .eq('id', id)
        .single()
      return data
    },
  })

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!reg) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Registro no encontrado"
          breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Ambiente', href: '/dashboard/ambiente' }, { label: 'Detalle' }]}
        />
        <Link to="/dashboard/ambiente">
          <Button variant="secondary">Volver al listado</Button>
        </Link>
      </div>
    )
  }

  const msTranscurridos = msDesdeCreacion(reg.created_at)
  const dentroVentana = isAdmin || msTranscurridos < 24 * 3600 * 1000
  const msRestantes = Math.max(0, 24 * 3600 * 1000 - msTranscurridos)
  const horasRest = Math.floor(msRestantes / 3600000)
  const minRest = Math.floor((msRestantes % 3600000) / 60000)

  const alertCalor    = reg.temp_max != null && Number(reg.temp_max) > 32
  const alertHumedad  = reg.humedad_pct != null && Number(reg.humedad_pct) > 80

  return (
    <div className="space-y-5">
      <PageHeader
        title="Detalle de condiciones ambientales"
        breadcrumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Ambiente', href: '/dashboard/ambiente' },
          { label: 'Detalle' },
        ]}
        actions={
          dentroVentana ? (
            <Link to={`/dashboard/ambiente/${id}/editar`}>
              <Button icon={Pencil}>Editar</Button>
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-stone-500 bg-stone-100 dark:bg-stone-800">
              <Lock className="h-3.5 w-3.5" />
              Edición bloqueada
            </span>
          )
        }
      />

      {!isAdmin && dentroVentana && (horasRest > 0 || minRest > 0) && (
        <div className="flex items-center gap-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3">
          <div className="w-8 h-8 bg-gradient-to-br from-amber-400 to-amber-600 rounded-lg flex items-center justify-center flex-shrink-0">
            <Clock className="h-4 w-4 text-white" />
          </div>
          <div>
            <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">Ventana de edición</p>
            <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">
              {horasRest}h {minRest}min restantes
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 card p-6 space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-stone-100 dark:border-stone-800">
            <div className="w-11 h-11 bg-gradient-to-br from-sky-400 to-blue-600 rounded-xl flex items-center justify-center shadow-sm">
              <CloudSun className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <p className="font-semibold text-stone-800 dark:text-stone-100 text-sm leading-tight">
                {reg.galpon?.nombre || '—'}
              </p>
              <p className="text-xs text-stone-400 dark:text-stone-500 mt-0.5">
                Fecha: {formatDate(reg.fecha)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-stone-100 dark:border-stone-800 p-3">
              <div className="flex items-center gap-1.5 text-xs text-stone-400 dark:text-stone-500">
                <Thermometer className="h-3.5 w-3.5" /> Temp. mín
              </div>
              <p className="text-lg font-bold tabular-nums text-stone-800 dark:text-stone-100 mt-1">
                {fmtNum(reg.temp_min, ' °C')}
              </p>
            </div>
            <div className="rounded-xl border border-stone-100 dark:border-stone-800 p-3">
              <div className="flex items-center gap-1.5 text-xs text-stone-400 dark:text-stone-500">
                <Thermometer className="h-3.5 w-3.5" /> Temp. máx
              </div>
              <p className={`text-lg font-bold tabular-nums mt-1 ${alertCalor ? 'text-red-600 dark:text-red-400' : 'text-stone-800 dark:text-stone-100'}`}>
                {fmtNum(reg.temp_max, ' °C')}
              </p>
            </div>
            <div className="rounded-xl border border-stone-100 dark:border-stone-800 p-3">
              <div className="flex items-center gap-1.5 text-xs text-stone-400 dark:text-stone-500">
                <Droplets className="h-3.5 w-3.5" /> Humedad
              </div>
              <p className={`text-lg font-bold tabular-nums mt-1 ${alertHumedad ? 'text-red-600 dark:text-red-400' : 'text-stone-800 dark:text-stone-100'}`}>
                {fmtNum(reg.humedad_pct, ' %', 0)}
              </p>
            </div>
            <div className="rounded-xl border border-stone-100 dark:border-stone-800 p-3">
              <div className="flex items-center gap-1.5 text-xs text-stone-400 dark:text-stone-500">
                <GlassWater className="h-3.5 w-3.5" /> Agua
              </div>
              <p className="text-lg font-bold tabular-nums text-stone-800 dark:text-stone-100 mt-1">
                {reg.agua_litros != null ? `${Number(reg.agua_litros).toLocaleString('es-CO')} L` : '—'}
              </p>
            </div>
          </div>

          {(alertCalor || alertHumedad) && (
            <div className="flex items-start gap-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <div>
                {alertCalor && <p>Temp. máx. &gt; 32 °C: riesgo de estrés calórico.</p>}
                {alertHumedad && <p>Humedad &gt; 80 %: ventilación insuficiente.</p>}
              </div>
            </div>
          )}

          {reg.observaciones && (
            <div>
              <p className="text-xs font-semibold text-stone-500 dark:text-stone-400 uppercase tracking-wide mb-2">
                <FileText className="inline h-3.5 w-3.5 mr-1" />
                Observaciones
              </p>
              <p className="text-sm text-stone-700 dark:text-stone-300 whitespace-pre-wrap">
                {reg.observaciones}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <SideCard title="Galpón" icon={Building2} gradient="from-blue-400 to-blue-600">
            <InfoRow label="Nombre" value={reg.galpon?.nombre} />
          </SideCard>

          <SideCard title="Registro" icon={Calendar} gradient="from-stone-400 to-stone-600">
            <InfoRow label="Fecha" value={formatDate(reg.fecha)} />
            <InfoRow label="Registrado por" value={reg.registrado?.nombre_completo} />
            <InfoRow label="Creado" value={reg.created_at ? new Date(reg.created_at).toLocaleString('es-CO') : '—'} />
            {reg.updated_at && reg.updated_at !== reg.created_at && (
              <InfoRow label="Actualizado" value={new Date(reg.updated_at).toLocaleString('es-CO')} />
            )}
          </SideCard>
        </div>
      </div>
    </div>
  )
}
