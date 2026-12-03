import { useState, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../context/AuthContext'
import { useA11y } from '../../../context/AccessibilityContext'
import { formatDate, downloadCSV } from '../../../lib/utils'
import {
  Plus, Download, Eye, Pencil, Thermometer, Droplets,
  GlassWater, Filter, X, Clock, Lock, CloudSun,
} from 'lucide-react'
import Button from '../../../components/ui/Button'
import PageHeader from '../../../components/ui/PageHeader'
import OfflineBanner from '../../../components/ui/OfflineBanner'
import Pagination from '../../../components/ui/Pagination'
import EmptyState from '../../../components/ui/EmptyState'
import { TableSkeleton, Skeleton } from '../../../components/ui/Skeleton'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'

function withinEditWindow(created_at) {
  if (!created_at) return false
  return Date.now() - new Date(created_at).getTime() < 24 * 3600 * 1000
}

function TempBadge({ value }) {
  if (value == null) return <span className="text-stone-400 dark:text-stone-600">—</span>
  const n = Number(value)
  const cls = n >= 32 ? 'text-red-700 dark:text-red-400 bg-red-100 dark:bg-red-900/30'
    : n >= 28 ? 'text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30'
    : n <= 10 ? 'text-blue-700 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/30'
    : 'text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30'
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold tabular-nums ${cls}`}>
      {n.toFixed(1)}°C
    </span>
  )
}

function HumedadBadge({ value }) {
  if (value == null) return <span className="text-stone-400 dark:text-stone-600">—</span>
  const n = Number(value)
  const cls = n > 80 ? 'text-red-700 dark:text-red-400 bg-red-100 dark:bg-red-900/30'
    : n >= 50 && n <= 75 ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30'
    : 'text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30'
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold tabular-nums ${cls}`}>
      {n.toFixed(0)}%
    </span>
  )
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

export default function AmbienteList() {
  const { isAdmin, perfil } = useAuth()
  const { dark } = useA11y()

  const [filterGalpon, setFilterGalpon] = useState('')
  const [filterDesde, setFilterDesde]   = useState('')
  const [filterHasta, setFilterHasta]   = useState('')
  const [page, setPage]       = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const gridColor    = dark ? '#292524' : '#f5f5f4'
  const axisColor    = dark ? '#78716c' : '#a8a29e'
  const tooltipStyle = {
    backgroundColor: dark ? '#1c1917' : '#ffffff',
    border: `1px solid ${dark ? '#292524' : '#e7e5e4'}`,
    borderRadius: '12px',
    fontSize: '12px',
    color: dark ? '#f5f5f4' : '#1c1917',
  }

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

  function applyFilters(q) {
    if (!isAdmin && galpones) {
      const ids = galpones.map(g => g.id)
      if (!ids.length) return null
      q = q.in('galpon_id', ids)
    }
    if (filterGalpon) q = q.eq('galpon_id', filterGalpon)
    if (filterDesde)  q = q.gte('fecha', filterDesde)
    if (filterHasta)  q = q.lte('fecha', filterHasta)
    return q
  }

  const queryEnabled = !!perfil && (isAdmin || galpones !== undefined)

  const { data: statsData, isLoading: statsLoading } = useQuery({
    queryKey: ['ambiente-stats', isAdmin, perfil?.id, filterGalpon, filterDesde, filterHasta],
    queryFn: async () => {
      let q = supabase.from('condiciones_ambientales')
        .select(`
          id, fecha, temp_min, temp_max, humedad_pct, agua_litros, observaciones,
          galpon:galpones(nombre),
          registrado:perfiles(nombre_completo)
        `)
        .order('fecha', { ascending: false })
        .limit(500)
      q = applyFilters(q)
      if (!q) return []
      const { data, error } = await q
      if (error) throw error
      return data || []
    },
    enabled: queryEnabled,
  })

  const { data: tableResult, isLoading: tableLoading } = useQuery({
    queryKey: ['ambiente', isAdmin, perfil?.id, filterGalpon, filterDesde, filterHasta, page, pageSize],
    queryFn: async () => {
      let q = supabase.from('condiciones_ambientales')
        .select(`
          id, fecha, temp_min, temp_max, humedad_pct, agua_litros, observaciones, created_at,
          galpon:galpones(id, nombre),
          registrado:perfiles(nombre_completo)
        `, { count: 'exact' })
        .order('fecha', { ascending: false })
        .range((page - 1) * pageSize, page * pageSize - 1)
      q = applyFilters(q)
      if (!q) return { data: [], count: 0 }
      const { data, count, error } = await q
      if (error) throw error
      return { data: data || [], count: count ?? 0 }
    },
    enabled: queryEnabled,
  })

  const isLoading  = statsLoading || tableLoading
  const paginated  = tableResult?.data || []
  const totalCount = tableResult?.count ?? 0
  const totalPages = Math.ceil(totalCount / pageSize)

  const kpis = useMemo(() => {
    if (!statsData?.length) return null
    const temps = statsData.filter(r => r.temp_max != null).map(r => Number(r.temp_max))
    const hums  = statsData.filter(r => r.humedad_pct != null).map(r => Number(r.humedad_pct))
    const agua  = statsData.filter(r => r.agua_litros != null).map(r => Number(r.agua_litros))
    const avgTemp = temps.length ? temps.reduce((s, n) => s + n, 0) / temps.length : null
    const maxTemp = temps.length ? Math.max(...temps) : null
    const avgHum  = hums.length ? hums.reduce((s, n) => s + n, 0) / hums.length : null
    const avgAgua = agua.length ? agua.reduce((s, n) => s + n, 0) / agua.length : null
    const diasCalor = temps.filter(t => t > 32).length
    return { avgTemp, maxTemp, avgHum, avgAgua, diasCalor, dias: statsData.length }
  }, [statsData])

  const chartData = useMemo(() =>
    [...(statsData || [])]
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .slice(-30)
      .map(r => ({
        fecha: r.fecha.slice(5),
        temp_max: r.temp_max != null ? Number(r.temp_max) : null,
        humedad:  r.humedad_pct != null ? Number(r.humedad_pct) : null,
      }))
  , [statsData])

  const activeFilters = [
    filterGalpon && { label: `Galpón: ${galpones?.find(g => g.id === filterGalpon)?.nombre}`, clear: () => { setFilterGalpon(''); setPage(1) } },
    filterDesde  && { label: `Desde: ${filterDesde}`, clear: () => { setFilterDesde(''); setPage(1) } },
    filterHasta  && { label: `Hasta: ${filterHasta}`, clear: () => { setFilterHasta(''); setPage(1) } },
  ].filter(Boolean)

  function clearAllFilters() {
    setFilterGalpon(''); setFilterDesde(''); setFilterHasta(''); setPage(1)
  }

  function handleExport() {
    if (!statsData?.length) return
    downloadCSV(statsData.map(r => ({
      Fecha: r.fecha,
      'Galpón': r.galpon?.nombre,
      'Temp. mín (°C)': r.temp_min ?? '',
      'Temp. máx (°C)': r.temp_max ?? '',
      'Humedad (%)':    r.humedad_pct ?? '',
      'Agua (L)':       r.agua_litros ?? '',
      Observaciones:    r.observaciones || '',
      'Registrado por': r.registrado?.nombre_completo || '',
    })), 'condiciones_ambientales')
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Condiciones ambientales"
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Ambiente' }]}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon={Download} onClick={handleExport} disabled={!statsData?.length}>
              Exportar CSV
            </Button>
            <Link to="/dashboard/ambiente/nuevo">
              <Button icon={Plus}>Registrar</Button>
            </Link>
          </div>
        }
      />

      <OfflineBanner table="condiciones_ambientales" />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard loading={isLoading} icon={Thermometer} gradient="from-amber-400 to-orange-600" label="Temp. máx. prom." value={kpis?.avgTemp != null ? `${kpis.avgTemp.toFixed(1)}°C` : '—'} sub={kpis ? `${kpis.dias} registros` : undefined} />
        <KpiCard loading={isLoading} icon={Thermometer} gradient="from-red-400 to-red-600"      label="Temp. máx. absoluta" value={kpis?.maxTemp != null ? `${kpis.maxTemp.toFixed(1)}°C` : '—'} sub="del período" />
        <KpiCard loading={isLoading} icon={CloudSun}    gradient="from-rose-400 to-rose-600"    label="Días con calor"      value={kpis ? kpis.diasCalor : '—'} sub=">32 °C" />
        <KpiCard loading={isLoading} icon={Droplets}    gradient="from-sky-400 to-blue-600"     label="Humedad prom."       value={kpis?.avgHum != null ? `${kpis.avgHum.toFixed(0)}%` : '—'} sub="del período" />
        <KpiCard loading={isLoading} icon={GlassWater}  gradient="from-cyan-400 to-cyan-600"    label="Agua prom."          value={kpis?.avgAgua != null ? `${kpis.avgAgua.toFixed(0)} L` : '—'} sub="por día/galpón" />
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
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="label text-xs">Galpón</label>
            <select className="input-base" value={filterGalpon} onChange={e => { setFilterGalpon(e.target.value); setPage(1) }}>
              <option value="">Todos</option>
              {(galpones || []).map(g => <option key={g.id} value={g.id}>{g.nombre}</option>)}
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

      {!isLoading && chartData.length > 1 && (
        <div className="card p-5">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-7 h-7 bg-gradient-to-br from-amber-400 to-orange-600 rounded-lg flex items-center justify-center">
              <Thermometer className="h-3.5 w-3.5 text-white" aria-hidden="true" />
            </div>
            <h2 className="section-title">Tendencia temp. máx. y humedad</h2>
            <span className="text-xs text-stone-400 dark:text-stone-500">Últimos {chartData.length} registros</span>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="fecha" tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} unit="°C" />
              <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 10, fill: axisColor }} axisLine={false} tickLine={false} unit="%" />
              <Tooltip contentStyle={tooltipStyle} />
              <Line yAxisId="left"  type="monotone" dataKey="temp_max" stroke="#ea580c" strokeWidth={2} dot={{ r: 2.5, fill: '#ea580c' }} activeDot={{ r: 5 }} name="Temp. máx. (°C)" connectNulls />
              <Line yAxisId="right" type="monotone" dataKey="humedad"  stroke="#0284c7" strokeWidth={2} dot={{ r: 2.5, fill: '#0284c7' }} activeDot={{ r: 5 }} name="Humedad (%)" connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="card overflow-hidden">
        {isLoading ? (
          <TableSkeleton rows={6} cols={8} />
        ) : paginated.length === 0 ? (
          <EmptyState
            icon={CloudSun}
            title="Sin registros ambientales"
            description={activeFilters.length > 0 ? 'Prueba ajustando los filtros aplicados.' : 'Registra temperatura, humedad y consumo de agua diarios de cada galpón.'}
            action={
              activeFilters.length > 0
                ? <button onClick={clearAllFilters} className="text-sm text-primary-600 dark:text-primary-400 hover:underline">Limpiar filtros</button>
                : <Link to="/dashboard/ambiente/nuevo"><Button icon={Plus} size="sm">Registrar ambiente</Button></Link>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 dark:bg-stone-800/50 border-b border-stone-200 dark:border-stone-700">
                <tr>
                  {['Fecha', 'Galpón', 'T. mín', 'T. máx', 'Humedad', 'Agua (L)', 'Registrado por', ' Acciones'].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-stone-500 dark:text-stone-400 uppercase tracking-wide whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {paginated.map(r => (
                  <tr key={r.id} className="hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap text-stone-600 dark:text-stone-400 text-xs">
                      {formatDate(r.fecha)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-stone-800 dark:text-stone-100 whitespace-nowrap">
                      {r.galpon?.nombre}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <TempBadge value={r.temp_min} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <TempBadge value={r.temp_max} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <HumedadBadge value={r.humedad_pct} />
                    </td>
                    <td className="px-4 py-3 text-stone-600 dark:text-stone-400 whitespace-nowrap tabular-nums">
                      {r.agua_litros != null ? `${Number(r.agua_litros).toLocaleString('es-CO')} L` : '—'}
                    </td>
                    <td className="px-4 py-3 text-stone-400 dark:text-stone-500 text-xs whitespace-nowrap">
                      {r.registrado?.nombre_completo?.split(' ')[0] || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Link to={`/dashboard/ambiente/${r.id}`}>
                          <Button variant="ghost" size="sm" icon={Eye}>Ver</Button>
                        </Link>
                        {isAdmin ? (
                          <Link to={`/dashboard/ambiente/${r.id}/editar`}>
                            <Button variant="ghost" size="sm" icon={Pencil}
                              className="text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20">
                              Editar
                            </Button>
                          </Link>
                        ) : withinEditWindow(r.created_at) ? (
                          <Link to={`/dashboard/ambiente/${r.id}/editar`}>
                            <Button variant="ghost" size="sm" icon={Clock}
                              className="text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                              title="Editar — ventana de 24 h activa">
                              Editar
                            </Button>
                          </Link>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-stone-400 dark:text-stone-500 bg-stone-100 dark:bg-stone-800 cursor-not-allowed select-none"
                            title="El período de edición de 24 horas ha finalizado">
                            <Lock className="h-3 w-3" />
                            Bloqueado
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {totalCount > 0 && (
          <Pagination
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={n => { setPageSize(n); setPage(1) }}
          />
        )}
      </div>
    </div>
  )
}
