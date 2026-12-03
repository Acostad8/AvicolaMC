import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../context/AuthContext'
import { useA11y } from '../../../context/AccessibilityContext'
import { formatDate } from '../../../lib/utils'
import {
  AlertTriangle, CheckCircle2, XCircle, Filter, X, RefreshCw, Activity,
  AlertCircle, ThermometerSun, Droplets, Egg, Skull, Wheat,
} from 'lucide-react'
import Button from '../../../components/ui/Button'
import PageHeader from '../../../components/ui/PageHeader'
import Modal from '../../../components/ui/Modal'
import Textarea from '../../../components/ui/Textarea'
import EmptyState from '../../../components/ui/EmptyState'
import { TableSkeleton, Skeleton } from '../../../components/ui/Skeleton'
import { useActualizarAnomalia, recalcularHistoricoGalpon } from '../../../hooks/useAnomalias'
import toast from 'react-hot-toast'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceDot,
} from 'recharts'

const VARIABLE_META = {
  postura:        { label: 'Caída de postura',       icon: Egg,            color: 'amber' },
  postura_error:  { label: 'Error registro postura', icon: AlertCircle,    color: 'yellow' },
  consumo:        { label: 'Consumo anómalo',        icon: Wheat,          color: 'orange' },
  consumo_error:  { label: 'Error registro consumo', icon: AlertCircle,    color: 'yellow' },
  bajas:          { label: 'Brote de mortalidad',    icon: Skull,          color: 'red' },
  temp_max:       { label: 'Estrés calórico',        icon: ThermometerSun, color: 'rose' },
  humedad:        { label: 'Humedad alta',           icon: Droplets,       color: 'sky' },
}

const SEV_META = {
  alta:  { label: 'Alta',  cls: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400' },
  media: { label: 'Media', cls: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400' },
  baja:  { label: 'Baja',  cls: 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300' },
}

const ESTADO_META = {
  pendiente:   { label: 'Pendiente',   cls: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400' },
  confirmada:  { label: 'Confirmada',  cls: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400' },
  descartada:  { label: 'Descartada',  cls: 'bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-400' },
}

function KpiCard({ icon: Icon, gradient, label, value, sub, loading }) {
  if (loading) return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
      <Skeleton className="h-10 w-10 rounded-xl mb-3" />
      <Skeleton className="h-3 w-20 mb-2" />
      <Skeleton className="h-6 w-16" />
    </div>
  )
  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 flex items-start gap-3 hover:shadow-md transition-shadow">
      <div className={`w-10 h-10 bg-gradient-to-br ${gradient} rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm`}>
        <Icon className="h-5 w-5 text-white" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="text-xs text-stone-500 dark:text-stone-400 leading-tight">{label}</p>
        <p className="text-lg font-bold text-stone-900 dark:text-stone-50 tabular-nums mt-0.5">{value}</p>
        {sub && <p className="text-[11px] text-stone-400 dark:text-stone-500 mt-0.5">{sub}</p>}
      </div>
    </div>
  )
}

function FilterChip({ label, onRemove }) {
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-400 rounded-full text-xs font-medium">
      {label}
      <button onClick={onRemove} className="hover:text-primary-900 dark:hover:text-primary-200 ml-0.5" aria-label="Quitar filtro">
        <X className="h-3 w-3" />
      </button>
    </span>
  )
}

/* ── Gráfico de serie con el punto marcado ── */
function AnomaliaSerieChart({ serie, anomalia, dark }) {
  if (!serie?.length) return null
  const gridColor = dark ? '#292524' : '#f5f5f4'
  const axisColor = dark ? '#78716c' : '#a8a29e'
  const tooltipStyle = {
    backgroundColor: dark ? '#1c1917' : '#ffffff',
    border: `1px solid ${dark ? '#292524' : '#e7e5e4'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: dark ? '#f5f5f4' : '#1c1917',
  }
  return (
    <ResponsiveContainer width="100%" height={160}>
      <LineChart data={serie}>
        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
        <XAxis dataKey="fecha" tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={tooltipStyle} />
        <Line type="monotone" dataKey="valor" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 2 }} />
        {anomalia?.fecha && (
          <ReferenceDot x={anomalia.fecha.slice(5)} y={Number(anomalia.valor)} r={6} fill="#dc2626" stroke="#fff" strokeWidth={2} />
        )}
      </LineChart>
    </ResponsiveContainer>
  )
}

function useSerieAnomalia(anomalia) {
  return useQuery({
    queryKey: ['anomalia-serie', anomalia?.id],
    enabled: !!anomalia,
    queryFn: async () => {
      if (!anomalia) return []
      const hasta = anomalia.fecha
      const d = new Date(hasta + 'T00:00:00')
      d.setDate(d.getDate() - 30)
      const desde = d.toISOString().slice(0, 10)

      let rows = []
      if (['postura', 'postura_error'].includes(anomalia.variable)) {
        const { data } = await supabase.from('produccion')
          .select('fecha, porcentaje_postura')
          .eq('galpon_id', anomalia.galpon_id)
          .gte('fecha', desde).lte('fecha', hasta)
          .order('fecha', { ascending: true })
        rows = (data || []).map(r => ({ fecha: r.fecha.slice(5), valor: Number(r.porcentaje_postura) }))
      } else if (['consumo', 'consumo_error'].includes(anomalia.variable)) {
        const { data } = await supabase.from('produccion')
          .select('fecha, consumo_alimento_kg, lote:lotes(cantidad_aves_actuales)')
          .eq('galpon_id', anomalia.galpon_id)
          .gte('fecha', desde).lte('fecha', hasta)
          .order('fecha', { ascending: true })
        rows = (data || []).map(r => {
          const aves = r.lote?.cantidad_aves_actuales
          const v = aves && aves > 0 ? Number(r.consumo_alimento_kg || 0) / aves : 0
          return { fecha: r.fecha.slice(5), valor: Number(v.toFixed(4)) }
        })
      } else if (anomalia.variable === 'bajas') {
        const { data } = await supabase.from('mortalidad')
          .select('fecha, cantidad_bajas')
          .eq('galpon_id', anomalia.galpon_id)
          .gte('fecha', desde).lte('fecha', hasta)
          .order('fecha', { ascending: true })
        rows = (data || []).map(r => ({ fecha: r.fecha.slice(5), valor: Number(r.cantidad_bajas) }))
      } else if (['temp_max', 'humedad'].includes(anomalia.variable)) {
        const col = anomalia.variable === 'temp_max' ? 'temp_max' : 'humedad_pct'
        const { data } = await supabase.from('condiciones_ambientales')
          .select(`fecha, ${col}`)
          .eq('galpon_id', anomalia.galpon_id)
          .gte('fecha', desde).lte('fecha', hasta)
          .order('fecha', { ascending: true })
        rows = (data || []).map(r => ({ fecha: r.fecha.slice(5), valor: r[col] != null ? Number(r[col]) : null }))
      }
      return rows
    },
  })
}

export default function Anomalias() {
  const { isAdmin, perfil } = useAuth()
  const { dark } = useA11y()

  const [filterEstado, setFilterEstado]   = useState('pendiente')
  const [filterGalpon, setFilterGalpon]   = useState('')
  const [filterSeveridad, setFilterSev]   = useState('')
  const [filterDesde, setFilterDesde]     = useState('')
  const [filterHasta, setFilterHasta]     = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 20

  const [confirmModal, setConfirmModal] = useState(null)   // { anomalia, accion }
  const [recalcModal, setRecalcModal]   = useState(false)
  const [comentario, setComentario]     = useState('')

  const actualizar = useActualizarAnomalia()

  const { data: galpones } = useQuery({
    queryKey: ['galpones-select', isAdmin, perfil?.id],
    queryFn: async () => {
      let q = supabase.from('galpones').select('id, nombre').in('estado', ['en_produccion', 'disponible']).order('nombre')
      if (!isAdmin) q = q.eq('encargado_id', perfil.id)
      const { data } = await q
      return data || []
    },
    enabled: !!perfil,
  })

  const queryEnabled = !!perfil && (isAdmin || galpones !== undefined)

  // Para KPIs: todas las anomalías (sin filtro de estado)
  const { data: statsRows } = useQuery({
    queryKey: ['anomalias-stats', isAdmin, perfil?.id, filterGalpon, filterDesde, filterHasta],
    queryFn: async () => {
      let q = supabase.from('anomalias').select('id, estado, severidad, variable, fecha').limit(1000)
      if (filterGalpon) q = q.eq('galpon_id', filterGalpon)
      if (filterDesde)  q = q.gte('fecha', filterDesde)
      if (filterHasta)  q = q.lte('fecha', filterHasta)
      const { data } = await q
      return data || []
    },
    enabled: queryEnabled,
  })

  const kpis = useMemo(() => {
    if (!statsRows) return null
    const total     = statsRows.length
    const pend      = statsRows.filter(r => r.estado === 'pendiente').length
    const conf      = statsRows.filter(r => r.estado === 'confirmada').length
    const desc      = statsRows.filter(r => r.estado === 'descartada').length
    const revisadas = conf + desc
    const precision = revisadas > 0 ? (conf / revisadas) * 100 : null
    return { total, pend, conf, desc, precision }
  }, [statsRows])

  const { data: tableResult, isLoading } = useQuery({
    queryKey: ['anomalias', isAdmin, perfil?.id, filterEstado, filterGalpon, filterSeveridad, filterDesde, filterHasta, page],
    queryFn: async () => {
      let q = supabase.from('anomalias')
        .select(`
          id, galpon_id, fecha, variable, valor, esperado, estadistico,
          descripcion, severidad, estado, comentario, created_at, revisado_at,
          galpon:galpones(nombre),
          revisado:perfiles(nombre_completo)
        `, { count: 'exact' })
        .order('fecha', { ascending: false })
        .order('severidad', { ascending: false })
        .range((page - 1) * pageSize, page * pageSize - 1)

      if (filterEstado)    q = q.eq('estado', filterEstado)
      if (filterGalpon)    q = q.eq('galpon_id', filterGalpon)
      if (filterSeveridad) q = q.eq('severidad', filterSeveridad)
      if (filterDesde)     q = q.gte('fecha', filterDesde)
      if (filterHasta)     q = q.lte('fecha', filterHasta)

      const { data, count, error } = await q
      if (error) throw error
      return { data: data || [], count: count ?? 0 }
    },
    enabled: queryEnabled,
  })

  const rows       = tableResult?.data || []
  const totalCount = tableResult?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

  const activeFilters = [
    filterEstado !== 'pendiente' && filterEstado && { label: `Estado: ${ESTADO_META[filterEstado]?.label}`, clear: () => { setFilterEstado('pendiente'); setPage(1) } },
    filterEstado === '' && { label: 'Estado: Todas', clear: () => { setFilterEstado('pendiente'); setPage(1) } },
    filterGalpon    && { label: `Galpón: ${galpones?.find(g => g.id === filterGalpon)?.nombre}`, clear: () => { setFilterGalpon(''); setPage(1) } },
    filterSeveridad && { label: `Severidad: ${SEV_META[filterSeveridad]?.label}`, clear: () => { setFilterSev(''); setPage(1) } },
    filterDesde     && { label: `Desde: ${filterDesde}`, clear: () => { setFilterDesde(''); setPage(1) } },
    filterHasta     && { label: `Hasta: ${filterHasta}`, clear: () => { setFilterHasta(''); setPage(1) } },
  ].filter(Boolean)

  function clearAllFilters() {
    setFilterEstado('pendiente'); setFilterGalpon(''); setFilterSev(''); setFilterDesde(''); setFilterHasta(''); setPage(1)
  }

  async function handleConfirmar(accion) {
    if (!confirmModal) return
    try {
      await actualizar.mutateAsync({
        id: confirmModal.anomalia.id,
        estado: accion,
        comentario,
      })
      toast.success(accion === 'confirmada' ? 'Anomalía confirmada' : 'Anomalía descartada')
      setConfirmModal(null)
      setComentario('')
    } catch (e) {
      toast.error(e.message || 'Error al actualizar')
    }
  }

  async function handleRecalcular(galpon_id, desde, hasta) {
    if (!galpon_id || !desde || !hasta) {
      toast.error('Selecciona galpón y rango de fechas')
      return
    }
    const id = toast.loading('Recalculando histórico…')
    try {
      const r = await recalcularHistoricoGalpon({ galpon_id, desde, hasta })
      toast.success(`Recalculadas ${r.procesados} fechas`, { id })
      setRecalcModal(false)
    } catch (e) {
      toast.error(e.message || 'Error al recalcular', { id })
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Anomalías detectadas"
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Anomalías' }]}
        actions={
          isAdmin && (
            <Button variant="secondary" icon={RefreshCw} onClick={() => setRecalcModal(true)}>
              Recalcular histórico
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
        <KpiCard icon={AlertTriangle} gradient="from-amber-400 to-amber-600"  label="Pendientes"  value={kpis?.pend ?? '—'} sub="requieren revisión" />
        <KpiCard icon={CheckCircle2}  gradient="from-emerald-400 to-emerald-600" label="Confirmadas" value={kpis?.conf ?? '—'} sub="eventos reales" />
        <KpiCard icon={XCircle}       gradient="from-stone-400 to-stone-600"  label="Descartadas" value={kpis?.desc ?? '—'} sub="falsos positivos" />
        <KpiCard icon={Activity}      gradient="from-primary-400 to-primary-600" label="Total período" value={kpis?.total ?? '—'} sub="todas" />
        <KpiCard icon={CheckCircle2}  gradient="from-blue-400 to-blue-600"    label="Precisión del detector" value={kpis?.precision != null ? `${kpis.precision.toFixed(0)}%` : '—'} sub="confirmadas / revisadas" />
      </div>

      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <Filter className="h-4 w-4 text-stone-400 dark:text-stone-500" aria-hidden="true" />
          <span className="text-sm font-semibold text-stone-700 dark:text-stone-300">Filtros</span>
          {activeFilters.length > 0 && (
            <button onClick={clearAllFilters} className="ml-auto text-xs text-stone-400 dark:text-stone-500 hover:text-red-500 dark:hover:text-red-400 transition-colors">
              Limpiar todo
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div>
            <label className="label text-xs">Estado</label>
            <select className="input-base" value={filterEstado} onChange={e => { setFilterEstado(e.target.value); setPage(1) }}>
              <option value="pendiente">Pendientes</option>
              <option value="confirmada">Confirmadas</option>
              <option value="descartada">Descartadas</option>
              <option value="">Todas</option>
            </select>
          </div>
          <div>
            <label className="label text-xs">Galpón</label>
            <select className="input-base" value={filterGalpon} onChange={e => { setFilterGalpon(e.target.value); setPage(1) }}>
              <option value="">Todos</option>
              {(galpones || []).map(g => <option key={g.id} value={g.id}>{g.nombre}</option>)}
            </select>
          </div>
          <div>
            <label className="label text-xs">Severidad</label>
            <select className="input-base" value={filterSeveridad} onChange={e => { setFilterSev(e.target.value); setPage(1) }}>
              <option value="">Todas</option>
              <option value="alta">Alta</option>
              <option value="media">Media</option>
              <option value="baja">Baja</option>
            </select>
          </div>
          <div>
            <label className="label text-xs">Desde</label>
            <input type="date" className="input-base" value={filterDesde} onChange={e => { setFilterDesde(e.target.value); setPage(1) }} />
          </div>
          <div>
            <label className="label text-xs">Hasta</label>
            <input type="date" className="input-base" value={filterHasta} onChange={e => { setFilterHasta(e.target.value); setPage(1) }} />
          </div>
        </div>
        {activeFilters.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {activeFilters.map((f, i) => (
              <FilterChip key={i} label={f.label} onRemove={f.clear} />
            ))}
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        {isLoading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="Sin anomalías"
            description={filterEstado === 'pendiente'
              ? 'No hay anomalías pendientes de revisión con los filtros actuales.'
              : 'Sin resultados con los filtros aplicados.'}
          />
        ) : (
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {rows.map(a => <AnomaliaItem key={a.id} anomalia={a} dark={dark} onAction={(accion) => { setConfirmModal({ anomalia: a, accion }); setComentario('') }} />)}
          </ul>
        )}
        {totalCount > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-stone-100 dark:border-stone-800 text-sm">
            <span className="text-stone-500 dark:text-stone-400 text-xs">
              {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalCount)} de {totalCount}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>Anterior</Button>
              <Button variant="ghost" size="sm" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Siguiente</Button>
            </div>
          </div>
        )}
      </div>

      {/* ── Modal confirmar/descartar ── */}
      <Modal
        open={!!confirmModal}
        onClose={() => setConfirmModal(null)}
        title={confirmModal?.accion === 'confirmada' ? 'Confirmar anomalía' : 'Descartar anomalía'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmModal(null)}>Cancelar</Button>
            <Button
              variant={confirmModal?.accion === 'confirmada' ? 'primary' : 'danger'}
              onClick={() => handleConfirmar(confirmModal?.accion)}
              loading={actualizar.isPending}
            >
              {confirmModal?.accion === 'confirmada' ? 'Confirmar' : 'Descartar'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-stone-600 dark:text-stone-400">
            {confirmModal?.accion === 'confirmada'
              ? 'Marca esta anomalía como real (fue un evento verificado).'
              : 'Marca como falso positivo (los datos son correctos, no hubo evento).'}
          </p>
          <Textarea
            label="Comentario (opcional)"
            placeholder="Breve nota sobre la verificación…"
            rows={3}
            value={comentario}
            onChange={e => setComentario(e.target.value)}
          />
        </div>
      </Modal>

      {/* ── Modal recalcular histórico ── */}
      <RecalcularModal
        open={recalcModal}
        galpones={galpones || []}
        onClose={() => setRecalcModal(false)}
        onRecalcular={handleRecalcular}
      />
    </div>
  )
}

function AnomaliaItem({ anomalia, dark, onAction }) {
  const [expanded, setExpanded] = useState(false)
  const meta = VARIABLE_META[anomalia.variable] || { label: anomalia.variable, icon: AlertTriangle, color: 'stone' }
  const sev = SEV_META[anomalia.severidad] || SEV_META.media
  const est = ESTADO_META[anomalia.estado] || ESTADO_META.pendiente
  const Icon = meta.icon

  const { data: serie } = useSerieAnomalia(expanded ? anomalia : null)

  return (
    <li className="p-4 hover:bg-stone-50/50 dark:hover:bg-stone-800/40 transition-colors">
      <div className="flex items-start gap-3">
        <div className={`w-10 h-10 rounded-xl bg-${meta.color}-100 dark:bg-${meta.color}-900/30 flex items-center justify-center flex-shrink-0`}>
          <Icon className={`h-5 w-5 text-${meta.color}-600 dark:text-${meta.color}-400`} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sm text-stone-800 dark:text-stone-100">{meta.label}</span>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${sev.cls}`}>{sev.label}</span>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${est.cls}`}>{est.label}</span>
          </div>
          <p className="text-sm text-stone-600 dark:text-stone-300 mt-1">{anomalia.descripcion}</p>
          <div className="flex flex-wrap gap-3 text-xs text-stone-500 dark:text-stone-400 mt-2 tabular-nums">
            <span><strong>Galpón:</strong> {anomalia.galpon?.nombre || '—'}</span>
            <span><strong>Fecha:</strong> {formatDate(anomalia.fecha)}</span>
            <span><strong>Estadístico:</strong> {anomalia.estadistico}</span>
          </div>
          {anomalia.comentario && (
            <p className="text-xs italic text-stone-500 dark:text-stone-400 mt-2 border-l-2 border-stone-200 dark:border-stone-700 pl-2">
              {anomalia.comentario}
              {anomalia.revisado?.nombre_completo && (
                <span className="text-stone-400 dark:text-stone-500"> — {anomalia.revisado.nombre_completo}</span>
              )}
            </p>
          )}
          {expanded && (
            <div className="mt-3 border-t border-stone-100 dark:border-stone-800 pt-3">
              <p className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2">Serie 30 días previos (punto rojo = anomalía)</p>
              <AnomaliaSerieChart serie={serie || []} anomalia={anomalia} dark={dark} />
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <button
            onClick={() => setExpanded(e => !e)}
            className="text-xs text-primary-600 dark:text-primary-400 hover:underline"
          >
            {expanded ? 'Ocultar gráfico' : 'Ver gráfico'}
          </button>
          {anomalia.estado === 'pendiente' && (
            <div className="flex gap-1.5">
              <button
                onClick={() => onAction('confirmada')}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-200 dark:hover:bg-emerald-900/50 transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Confirmar
              </button>
              <button
                onClick={() => onAction('descartada')}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-lg hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
              >
                <XCircle className="h-3.5 w-3.5" /> Descartar
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

function RecalcularModal({ open, galpones, onClose, onRecalcular }) {
  const [galponId, setGalponId] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Recalcular histórico de anomalías"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => onRecalcular(galponId, desde, hasta)}>Recalcular</Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Recorre el rango seleccionado día a día y aplica el detector. Las anomalías ya confirmadas/descartadas se conservan.
        </p>
        <div>
          <label className="label text-xs">Galpón</label>
          <select className="input-base" value={galponId} onChange={e => setGalponId(e.target.value)}>
            <option value="">Seleccionar…</option>
            {galpones.map(g => <option key={g.id} value={g.id}>{g.nombre}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label text-xs">Desde</label>
            <input type="date" className="input-base" value={desde} onChange={e => setDesde(e.target.value)} />
          </div>
          <div>
            <label className="label text-xs">Hasta</label>
            <input type="date" className="input-base" value={hasta} onChange={e => setHasta(e.target.value)} />
          </div>
        </div>
      </div>
    </Modal>
  )
}
