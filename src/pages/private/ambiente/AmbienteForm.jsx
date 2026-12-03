import { useEffect, useState, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { db } from '../../../lib/db'
import { enqueueOp, applyLocal, uuid } from '../../../lib/outbox'
import { useOnlineStatus } from '../../../hooks/useOnlineStatus'
import { useAuth } from '../../../context/AuthContext'
import { useAnomalias } from '../../../hooks/useAnomalias'
import Input from '../../../components/ui/Input'
import Select from '../../../components/ui/Select'
import Textarea from '../../../components/ui/Textarea'
import Button from '../../../components/ui/Button'
import Modal from '../../../components/ui/Modal'
import PageHeader from '../../../components/ui/PageHeader'
import toast from 'react-hot-toast'
import {
  Thermometer, Droplets, GlassWater, CalendarDays, FileText,
  CloudSun, AlertCircle, CheckCircle2, AlertTriangle, Clock, Info,
} from 'lucide-react'

const schema = z.object({
  fecha:       z.string().min(1, 'Requerido'),
  galpon_id:   z.string().min(1, 'Selecciona un galpón'),
  temp_min:    z.union([z.coerce.number().min(-5).max(50), z.literal('')]).optional().transform(v => v === '' ? null : v),
  temp_max:    z.union([z.coerce.number().min(-5).max(50), z.literal('')]).optional().transform(v => v === '' ? null : v),
  humedad_pct: z.union([z.coerce.number().min(0).max(100), z.literal('')]).optional().transform(v => v === '' ? null : v),
  agua_litros: z.union([z.coerce.number().min(0), z.literal('')]).optional().transform(v => v === '' ? null : v),
  observaciones: z.string().optional(),
}).refine(
  d => d.temp_min == null || d.temp_max == null || Number(d.temp_min) <= Number(d.temp_max),
  { message: 'temp_min debe ser ≤ temp_max', path: ['temp_min'] },
).refine(
  d => d.temp_min != null || d.temp_max != null || d.humedad_pct != null || d.agua_litros != null,
  { message: 'Registra al menos una variable', path: ['temp_max'] },
)

function msDesdeCreacion(created_at) {
  if (!created_at) return 0
  return Date.now() - new Date(created_at).getTime()
}

function FormSection({ icon: Icon, title, gradient, children }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pb-3 border-b border-stone-100 dark:border-stone-800">
        <div className={`w-7 h-7 bg-gradient-to-br ${gradient} rounded-lg flex items-center justify-center flex-shrink-0`}>
          <Icon className="h-3.5 w-3.5 text-white" aria-hidden="true" />
        </div>
        <h2 className="text-sm font-semibold text-stone-700 dark:text-stone-300">{title}</h2>
      </div>
      {children}
    </div>
  )
}

function InfoBox({ type = 'info', children }) {
  const styles = {
    info:    'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300',
    error:   'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/50 text-red-800 dark:text-red-300',
    warning: 'bg-yellow-50 dark:bg-yellow-950/30 border-yellow-200 dark:border-yellow-900/50 text-yellow-800 dark:text-yellow-300',
  }
  const Icon = type === 'error' ? AlertCircle : Info
  return (
    <div className={`flex items-start gap-2.5 border rounded-xl px-4 py-3 text-sm ${styles[type]}`}>
      <Icon className="h-4 w-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

function PreviewCard({ fecha, galponNombre, tempMin, tempMax, humedad, agua, isEdit, alertCalor, alertHumedad, duplicado }) {
  const checks = [
    { ok: !!fecha, text: 'Fecha definida' },
    { ok: isEdit ? true : !!galponNombre, text: 'Galpón seleccionado' },
    { ok: tempMin !== '' || tempMax !== '' || humedad !== '' || agua !== '', text: 'Al menos una variable' },
    { ok: !duplicado, text: 'Sin registro duplicado' },
  ]
  return (
    <div className="space-y-4 h-fit">
      <div className="card p-5 space-y-5">
        <div className="flex items-center gap-2 pb-3 border-b border-stone-100 dark:border-stone-800">
          <div className="w-7 h-7 bg-gradient-to-br from-sky-400 to-blue-600 rounded-lg flex items-center justify-center flex-shrink-0">
            <CloudSun className="h-3.5 w-3.5 text-white" />
          </div>
          <h2 className="text-sm font-semibold text-stone-700 dark:text-stone-300">Vista previa</h2>
        </div>

        <div className="rounded-xl border-2 border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-sm flex-shrink-0">
              <CloudSun className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-stone-800 dark:text-stone-100 text-sm leading-tight truncate">
                {galponNombre || <span className="italic font-normal text-stone-400 dark:text-stone-600">Galpón sin seleccionar</span>}
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                {fecha
                  ? new Date(fecha + 'T00:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })
                  : <span className="italic">Sin fecha</span>
                }
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white/60 dark:bg-stone-800/60 rounded-lg px-3 py-2">
              <p className="text-xs text-stone-400 dark:text-stone-500 flex items-center gap-1"><Thermometer className="h-3 w-3" /> Temp. mín</p>
              <p className="text-base font-bold text-stone-800 dark:text-stone-100 tabular-nums mt-0.5">
                {tempMin !== '' && tempMin != null ? `${Number(tempMin).toFixed(1)} °C` : '—'}
              </p>
            </div>
            <div className="bg-white/60 dark:bg-stone-800/60 rounded-lg px-3 py-2">
              <p className="text-xs text-stone-400 dark:text-stone-500 flex items-center gap-1"><Thermometer className="h-3 w-3" /> Temp. máx</p>
              <p className={`text-base font-bold tabular-nums mt-0.5 ${alertCalor ? 'text-red-600 dark:text-red-400' : 'text-stone-800 dark:text-stone-100'}`}>
                {tempMax !== '' && tempMax != null ? `${Number(tempMax).toFixed(1)} °C` : '—'}
              </p>
            </div>
            <div className="bg-white/60 dark:bg-stone-800/60 rounded-lg px-3 py-2">
              <p className="text-xs text-stone-400 dark:text-stone-500 flex items-center gap-1"><Droplets className="h-3 w-3" /> Humedad</p>
              <p className={`text-base font-bold tabular-nums mt-0.5 ${alertHumedad ? 'text-red-600 dark:text-red-400' : 'text-stone-800 dark:text-stone-100'}`}>
                {humedad !== '' && humedad != null ? `${Number(humedad).toFixed(0)} %` : '—'}
              </p>
            </div>
            <div className="bg-white/60 dark:bg-stone-800/60 rounded-lg px-3 py-2">
              <p className="text-xs text-stone-400 dark:text-stone-500 flex items-center gap-1"><GlassWater className="h-3 w-3" /> Agua</p>
              <p className="text-base font-bold text-stone-800 dark:text-stone-100 tabular-nums mt-0.5">
                {agua !== '' && agua != null ? `${Number(agua).toLocaleString('es-CO')} L` : '—'}
              </p>
            </div>
          </div>
        </div>

        {(alertCalor || alertHumedad) && (
          <InfoBox type="warning">
            {alertCalor && <>Temp. máx. &gt; 32 °C → riesgo de estrés calórico.<br/></>}
            {alertHumedad && <>Humedad &gt; 80 % → ventilación insuficiente.</>}
          </InfoBox>
        )}

        <div className="space-y-2">
          <p className="text-xs font-medium text-stone-500 dark:text-stone-400 uppercase tracking-wide">Estado</p>
          <div className="space-y-1.5">
            {checks.map(({ ok, text }) => (
              <div key={text} className="flex items-center gap-2">
                {ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 flex-shrink-0" />
                    : <AlertCircle  className="h-3.5 w-3.5 text-stone-300 dark:text-stone-600 flex-shrink-0" />}
                <span className={`text-xs ${ok ? 'text-stone-600 dark:text-stone-300' : 'text-stone-400 dark:text-stone-600'}`}>
                  {text}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function AmbienteForm() {
  const { id } = useParams()
  const isEdit = !!id
  const navigate = useNavigate()
  const { isAdmin, perfil } = useAuth()
  const online = useOnlineStatus()
  const qc = useQueryClient()
  const { recalcular: recalcularAnomalias } = useAnomalias()

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pendingValues, setPendingValues] = useState(null)

  const { register, handleSubmit, watch, reset, setValue, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { fecha: new Date().toISOString().slice(0, 10) },
  })

  const fecha      = watch('fecha')
  const galponId   = watch('galpon_id')
  const tempMin    = watch('temp_min')
  const tempMax    = watch('temp_max')
  const humedad    = watch('humedad_pct')
  const agua       = watch('agua_litros')

  const { data: registro } = useQuery({
    queryKey: ['ambiente-detalle', id],
    queryFn: async () => {
      const { data } = await supabase
        .from('condiciones_ambientales')
        .select('*, galpon:galpones(nombre)')
        .eq('id', id)
        .single()
      return data
    },
    enabled: isEdit,
  })

  useEffect(() => {
    if (!registro) return
    reset({
      fecha:         registro.fecha,
      galpon_id:     registro.galpon_id,
      temp_min:      registro.temp_min ?? '',
      temp_max:      registro.temp_max ?? '',
      humedad_pct:   registro.humedad_pct ?? '',
      agua_litros:   registro.agua_litros ?? '',
      observaciones: registro.observaciones || '',
    })
  }, [registro, reset])

  const msTranscurridos  = msDesdeCreacion(registro?.created_at)
  const fueraDePlazo     = isEdit && !isAdmin && msTranscurridos > 24 * 3600 * 1000
  const msRestantes      = Math.max(0, 24 * 3600 * 1000 - msTranscurridos)
  const horasRestantes   = Math.floor(msRestantes / 3600000)
  const minutosRestantes = Math.floor((msRestantes % 3600000) / 60000)

  const { data: galpones } = useQuery({
    queryKey: ['galpones-select', isAdmin, perfil?.id],
    queryFn: async () => {
      let q = supabase.from('galpones').select('id, nombre').in('estado', ['en_produccion', 'disponible']).order('nombre')
      if (!isAdmin) q = q.eq('encargado_id', perfil.id)
      const { data } = await q
      return data || []
    },
    enabled: !!perfil && !isEdit,
  })

  useEffect(() => {
    if (isEdit || isAdmin || !galpones || galpones.length !== 1 || galponId) return
    setValue('galpon_id', galpones[0].id, { shouldValidate: true })
  }, [galpones, isEdit, isAdmin, galponId, setValue])

  const { data: fechasRegistradas } = useQuery({
    queryKey: ['ambiente-fechas', galponId],
    queryFn: async () => {
      const { data } = await supabase
        .from('condiciones_ambientales')
        .select('id, fecha')
        .eq('galpon_id', galponId)
      return new Set((data || []).filter(r => r.id !== id).map(r => r.fecha))
    },
    enabled: !!galponId,
    staleTime: 30_000,
  })

  const duplicado = fechasRegistradas?.has(fecha) ? true : null

  const redirectedRef = useRef(false)
  useEffect(() => {
    if (isEdit && !isAdmin && registro && fueraDePlazo && !redirectedRef.current) {
      redirectedRef.current = true
      toast.error('El período de edición de 24 horas ha vencido.')
      navigate('/dashboard/ambiente', { replace: true })
    }
  }, [isEdit, isAdmin, registro, fueraDePlazo, navigate])

  const alertCalor    = tempMax !== '' && tempMax != null && Number(tempMax) > 32
  const alertHumedad  = humedad !== '' && humedad != null && Number(humedad) > 80

  const previewGalponNombre = isEdit ? registro?.galpon?.nombre : (galpones || []).find(g => g.id === galponId)?.nombre

  const onSubmit = (values) => {
    if (isEdit) {
      setPendingValues(values)
      setConfirmOpen(true)
    } else {
      mutation.mutate(values)
    }
  }

  const mutation = useMutation({
    mutationFn: async (values) => {
      if (isEdit) {
        if (fueraDePlazo) throw new Error('El período de edición de 24 horas ha vencido')
        if (duplicado)    throw new Error('Ya existe un registro ambiental para este galpón en esa fecha')

        const { error: errUpd } = await supabase
          .from('condiciones_ambientales')
          .update({
            fecha:         values.fecha,
            temp_min:      values.temp_min,
            temp_max:      values.temp_max,
            humedad_pct:   values.humedad_pct,
            agua_litros:   values.agua_litros,
            observaciones: values.observaciones || null,
          })
          .eq('id', id)
        if (errUpd) throw errUpd

      } else {
        const client_id = uuid()
        const nowIso = new Date().toISOString()
        const record = {
          id: client_id,
          client_id,
          fecha:         values.fecha,
          galpon_id:     values.galpon_id,
          temp_min:      values.temp_min,
          temp_max:      values.temp_max,
          humedad_pct:   values.humedad_pct,
          agua_litros:   values.agua_litros,
          observaciones: values.observaciones || null,
          registrado_por: perfil.id,
          created_at:    nowIso,
          updated_at:    nowIso,
        }

        if (online) {
          const { data: dupCheck } = await supabase
            .from('condiciones_ambientales')
            .select('id')
            .eq('galpon_id', values.galpon_id)
            .eq('fecha', values.fecha)
            .maybeSingle()
          if (dupCheck) throw new Error('Ya existe un registro ambiental para este galpón en esta fecha')

          const { data, error } = await supabase
            .from('condiciones_ambientales')
            .insert(record)
            .select()
            .maybeSingle()
          if (error) throw error
          if (data) await applyLocal('condiciones_ambientales', data)
        } else {
          const dupLocal = await db.condiciones_ambientales
            .where({ galpon_id: values.galpon_id, fecha: values.fecha })
            .first()
          if (dupLocal) throw new Error('Ya existe un registro ambiental para este galpón en esta fecha (local)')

          await applyLocal('condiciones_ambientales', record)
          await enqueueOp({
            table: 'condiciones_ambientales',
            op: 'insert',
            payload: record,
            client_id,
          })
          return { offline: true }
        }
      }
    },
    onSuccess: (result, values) => {
      qc.invalidateQueries({ queryKey: ['ambiente'] })
      qc.invalidateQueries({ queryKey: ['ambiente-stats'] })
      qc.invalidateQueries({ queryKey: ['ambiente-detalle', id] })
      qc.invalidateQueries({ queryKey: ['dashboard-v2'] })

      const galponParaAnomalias = isEdit ? registro?.galpon_id : values?.galpon_id
      const fechaParaAnomalias  = isEdit ? registro?.fecha      : values?.fecha
      if (galponParaAnomalias && fechaParaAnomalias) {
        recalcularAnomalias({ galpon_id: galponParaAnomalias, fecha: fechaParaAnomalias })
      }

      if (result?.offline) {
        toast.success('Guardado localmente. Se sincronizará al reconectar.')
      } else {
        toast.success(isEdit ? 'Registro actualizado correctamente' : 'Condiciones registradas correctamente')
      }
      navigate('/dashboard/ambiente')
    },
    onError: e => toast.error(e.message || 'Error al guardar'),
  })

  const isDisabled = fueraDePlazo || !!duplicado

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={isEdit ? 'Editar condiciones ambientales' : 'Registrar condiciones ambientales'}
        breadcrumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Ambiente', href: '/dashboard/ambiente' },
          { label: isEdit ? 'Editar' : 'Nuevo registro' },
        ]}
      />

      {isEdit && !isAdmin && !fueraDePlazo && registro && (horasRestantes > 0 || minutosRestantes > 0) && (
        <div className="flex items-center gap-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3">
          <div className="w-8 h-8 bg-gradient-to-br from-amber-400 to-amber-600 rounded-lg flex items-center justify-center flex-shrink-0">
            <Clock className="h-4 w-4 text-white" />
          </div>
          <div>
            <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">Ventana de edición</p>
            <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">
              {horasRestantes}h {minutosRestantes}min restantes
            </p>
          </div>
        </div>
      )}

      {isEdit && fueraDePlazo && (
        <div className="flex items-start gap-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-4 py-3 text-sm text-red-700 dark:text-red-400">
          <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
          <span>El período de edición de 24 horas ha vencido. Este registro ya no puede modificarse.</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <form onSubmit={handleSubmit(onSubmit)} className="lg:col-span-2 card p-6 space-y-7">
          <div className="flex items-center gap-3 pb-4 border-b border-stone-100 dark:border-stone-800">
            <div className="w-11 h-11 bg-gradient-to-br from-sky-400 to-blue-600 rounded-xl flex items-center justify-center shadow-sm">
              <CloudSun className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <p className="font-semibold text-stone-800 dark:text-stone-100 text-sm leading-tight">
                {isEdit ? 'Editar condiciones ambientales' : 'Nuevo registro ambiental'}
              </p>
              <p className="text-xs text-stone-400 dark:text-stone-500 mt-0.5">
                Temperatura, humedad y consumo de agua del día
              </p>
            </div>
          </div>

          <FormSection icon={CalendarDays} title="Fecha y galpón" gradient="from-blue-400 to-blue-600">
            {isEdit ? (
              <div className="space-y-4">
                <Input
                  label="Fecha"
                  type="date"
                  error={errors.fecha?.message}
                  disabled={fueraDePlazo}
                  {...register('fecha')}
                />
                <div className="bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 rounded-xl px-4 py-3">
                  <p className="text-xs text-stone-400 dark:text-stone-500">Galpón</p>
                  <p className="text-sm font-semibold text-stone-800 dark:text-stone-200 mt-0.5">
                    {registro?.galpon?.nombre || '—'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Fecha"
                  type="date"
                  error={errors.fecha?.message}
                  {...register('fecha')}
                />
                <Select
                  label="Galpón"
                  options={(galpones || []).map(g => ({ value: g.id, label: g.nombre }))}
                  placeholder="Seleccionar galpón"
                  error={errors.galpon_id?.message}
                  {...register('galpon_id')}
                />
              </div>
            )}

            {duplicado && (
              <InfoBox type="error">
                Ya existe un registro ambiental para este galpón en la fecha seleccionada.
              </InfoBox>
            )}
          </FormSection>

          <FormSection icon={Thermometer} title="Temperatura y humedad" gradient="from-amber-400 to-orange-600">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Temp. mínima (°C)"
                type="number"
                step="0.1"
                min="-5"
                max="50"
                placeholder="18.0"
                error={errors.temp_min?.message}
                disabled={fueraDePlazo}
                {...register('temp_min')}
              />
              <Input
                label="Temp. máxima (°C)"
                type="number"
                step="0.1"
                min="-5"
                max="50"
                placeholder="28.0"
                error={errors.temp_max?.message}
                disabled={fueraDePlazo}
                {...register('temp_max')}
              />
              <Input
                label="Humedad (%)"
                type="number"
                step="1"
                min="0"
                max="100"
                placeholder="65"
                error={errors.humedad_pct?.message}
                disabled={fueraDePlazo}
                {...register('humedad_pct')}
              />
              <Input
                label="Agua consumida (L)"
                type="number"
                step="1"
                min="0"
                placeholder="0"
                error={errors.agua_litros?.message}
                disabled={fueraDePlazo}
                {...register('agua_litros')}
              />
            </div>
            {alertCalor && (
              <InfoBox type="warning">
                Temp. máx. &gt; 32 °C: alerta de estrés calórico. Asegurá ventilación y agua fresca.
              </InfoBox>
            )}
            {alertHumedad && (
              <InfoBox type="warning">
                Humedad &gt; 80 %: revisá ventilación del galpón.
              </InfoBox>
            )}
          </FormSection>

          <FormSection icon={FileText} title="Observaciones" gradient="from-stone-400 to-stone-600">
            <Textarea
              label="Observaciones (opcional)"
              placeholder="Condiciones climáticas, viento, lluvia, novedades…"
              rows={3}
              disabled={fueraDePlazo}
              {...register('observaciones')}
            />
          </FormSection>

          <div className="flex gap-3 pt-2 border-t border-stone-100 dark:border-stone-800">
            {!fueraDePlazo && (
              <Button
                type="submit"
                loading={mutation.isPending || isSubmitting}
                disabled={isDisabled}
              >
                {isEdit ? 'Guardar cambios' : 'Guardar registro'}
              </Button>
            )}
            <Button type="button" variant="secondary"
              onClick={() => navigate('/dashboard/ambiente')}>
              {fueraDePlazo ? 'Volver' : 'Cancelar'}
            </Button>
          </div>
        </form>

        <PreviewCard
          fecha={fecha}
          galponNombre={previewGalponNombre}
          tempMin={tempMin}
          tempMax={tempMax}
          humedad={humedad}
          agua={agua}
          isEdit={isEdit}
          alertCalor={alertCalor}
          alertHumedad={alertHumedad}
          duplicado={!!duplicado}
        />
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirmar cambios"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>Cancelar</Button>
            <Button
              onClick={() => { setConfirmOpen(false); mutation.mutate(pendingValues) }}
              loading={mutation.isPending}
            >
              Confirmar cambios
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-stone-600 dark:text-stone-400">Revisa los cambios antes de guardar:</p>
          <div className="space-y-2">
            {[
              { label: 'Fecha',       oldVal: registro?.fecha, newVal: pendingValues?.fecha, format: v => v || '—' },
              { label: 'Temp. mínima (°C)', oldVal: registro?.temp_min, newVal: pendingValues?.temp_min, format: v => v != null && v !== '' ? `${Number(v).toFixed(1)}` : '—' },
              { label: 'Temp. máxima (°C)', oldVal: registro?.temp_max, newVal: pendingValues?.temp_max, format: v => v != null && v !== '' ? `${Number(v).toFixed(1)}` : '—' },
              { label: 'Humedad (%)', oldVal: registro?.humedad_pct, newVal: pendingValues?.humedad_pct, format: v => v != null && v !== '' ? `${Number(v).toFixed(0)}` : '—' },
              { label: 'Agua (L)',    oldVal: registro?.agua_litros, newVal: pendingValues?.agua_litros, format: v => v != null && v !== '' ? Number(v).toLocaleString('es-CO') : '—' },
              { label: 'Observaciones', oldVal: registro?.observaciones || '', newVal: pendingValues?.observaciones || '', format: v => v || '—' },
            ].map(({ label, oldVal, newVal, format }) => {
              const changed = String(oldVal ?? '') !== String(newVal ?? '')
              return (
                <div
                  key={label}
                  className={`rounded-xl border px-4 py-3 ${
                    changed
                      ? 'border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20'
                      : 'border-stone-100 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-800/30'
                  }`}
                >
                  <p className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-1">{label}</p>
                  {changed ? (
                    <div className="flex items-center gap-2 text-sm flex-wrap">
                      <span className="line-through text-stone-400 dark:text-stone-500">{format(oldVal)}</span>
                      <span className="text-stone-400">→</span>
                      <span className="font-semibold text-stone-800 dark:text-stone-100">{format(newVal)}</span>
                    </div>
                  ) : (
                    <p className="text-sm text-stone-600 dark:text-stone-300">{format(oldVal)}</p>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </Modal>
    </div>
  )
}
