import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Brain, AlertTriangle, CheckCircle2, ShieldAlert, Lightbulb, Info, ChevronDown, ChevronUp } from 'lucide-react'
import { diagnosticarGalpon, SBC_DISCLAIMER } from '../../lib/sbc'
import { Skeleton } from './Skeleton'

const UMBRAL_CF_ALTA  = 0.75
const UMBRAL_CF_MEDIA = 0.50

function badgeCF(cf) {
  if (cf >= UMBRAL_CF_ALTA)  return { label: 'Alta',  cls: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400' }
  if (cf >= UMBRAL_CF_MEDIA) return { label: 'Media', cls: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400' }
  return { label: 'Baja', cls: 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300' }
}

function DiagnosticoCard({ diag, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen)
  const bCF = badgeCF(diag.certeza)
  const pct = Math.round(diag.certeza * 100)
  const barColor = diag.certeza >= UMBRAL_CF_ALTA ? 'bg-red-500'
    : diag.certeza >= UMBRAL_CF_MEDIA ? 'bg-amber-500'
    : 'bg-stone-400'

  return (
    <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 overflow-hidden">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full text-left px-4 py-3 hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors flex items-start gap-3"
      >
        <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center flex-shrink-0 mt-0.5">
          <Brain className="h-4 w-4 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-semibold text-sm text-stone-800 dark:text-stone-100">{diag.conclusion}</p>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${bCF.cls}`}>CF {bCF.label}</span>
            <span className="text-xs text-stone-400 dark:text-stone-500 tabular-nums">{pct} %</span>
          </div>
          <div className="mt-2 h-1.5 bg-stone-100 dark:bg-stone-800 rounded-full overflow-hidden">
            <div className={`h-full ${barColor} transition-all duration-500`} style={{ width: `${pct}%` }} />
          </div>
          {diag.recomendacion && (
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-2 flex items-start gap-1.5">
              <Lightbulb className="h-3.5 w-3.5 mt-0.5 text-amber-500 flex-shrink-0" />
              <span>{diag.recomendacion}</span>
            </p>
          )}
        </div>
        {open ? <ChevronUp className="h-4 w-4 text-stone-400 flex-shrink-0 mt-1" /> : <ChevronDown className="h-4 w-4 text-stone-400 flex-shrink-0 mt-1" />}
      </button>

      {open && (
        <div className="border-t border-stone-100 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-800/20 px-4 py-3 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">Reglas disparadas</p>
          {diag.reglas_disparadas.map(r => (
            <div key={r.codigo} className="text-xs text-stone-600 dark:text-stone-300 bg-white dark:bg-stone-900 border border-stone-100 dark:border-stone-800 rounded-lg px-3 py-2">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="font-semibold text-stone-800 dark:text-stone-200">
                  {r.codigo}: {r.nombre}
                </span>
                <span className="text-[10px] text-stone-400 dark:text-stone-500 tabular-nums">CF regla {r.certeza.toFixed(2)}</span>
              </div>
              <ul className="text-xs text-stone-500 dark:text-stone-400 space-y-0.5 pl-3">
                {r.detalles.map((d, i) => (
                  <li key={i}>• {d}</li>
                ))}
              </ul>
              {r.fuente && (
                <p className="text-[10px] text-stone-400 dark:text-stone-500 italic mt-1">Fuente: {r.fuente}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function HechoRow({ label, value, help }) {
  return (
    <div className="flex items-center justify-between py-1.5 text-xs">
      <span className="text-stone-500 dark:text-stone-400">
        {label}
        {help && <span className="text-stone-400 dark:text-stone-600 ml-1 italic">({help})</span>}
      </span>
      <span className="font-semibold text-stone-800 dark:text-stone-200 tabular-nums">{value}</span>
    </div>
  )
}

function num(v, suf = '', dec = 1) {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  return `${Number(v).toFixed(dec)}${suf}`
}

export default function DiagnosticoPanel({ galponId, galponNombre, fecha, compact = false }) {
  const [verHechos, setVerHechos] = useState(false)
  const effFecha = fecha || new Date().toISOString().slice(0, 10)

  const { data, isLoading } = useQuery({
    queryKey: ['sbc-diagnostico', galponId, effFecha],
    enabled: !!galponId,
    queryFn: () => diagnosticarGalpon({ galpon_id: galponId, fecha: effFecha }),
    staleTime: 60_000,
  })

  if (!galponId) return null

  const titleClass = compact
    ? 'text-sm font-semibold text-stone-800 dark:text-stone-100'
    : 'text-base font-semibold text-stone-800 dark:text-stone-100'

  return (
    <div className="card p-5 space-y-4">
      <div className="flex items-center gap-3 pb-3 border-b border-stone-100 dark:border-stone-800">
        <div className="w-9 h-9 bg-gradient-to-br from-primary-400 to-primary-600 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm">
          <Brain className="h-4 w-4 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className={titleClass}>Diagnóstico asistido</p>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {galponNombre ? `${galponNombre} · ` : ''}Evaluado para el {new Date(effFecha + 'T00:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}
          </p>
        </div>
        <ShieldAlert className="h-4 w-4 text-stone-400 dark:text-stone-500" title={SBC_DISCLAIMER} />
      </div>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : data?.diagnosticos?.length ? (
        <div className="space-y-2">
          {data.diagnosticos.map((d, i) => (
            <DiagnosticoCard key={i} diag={d} defaultOpen={i === 0 && !compact} />
          ))}
        </div>
      ) : (
        <div className="flex items-start gap-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-3">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">Sin diagnósticos activos</p>
            <p className="text-xs text-emerald-600 dark:text-emerald-500 mt-0.5">
              Ninguna regla se dispara con los hechos actuales del galpón.
            </p>
          </div>
        </div>
      )}

      {/* Hechos evaluados */}
      {data?.hechos && (
        <div>
          <button
            onClick={() => setVerHechos(v => !v)}
            className="flex items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 transition-colors"
          >
            <Info className="h-3.5 w-3.5" />
            {verHechos ? 'Ocultar hechos evaluados' : 'Ver hechos evaluados'}
            {verHechos ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {verHechos && (
            <div className="mt-2 border border-stone-100 dark:border-stone-800 rounded-xl p-3 divide-y divide-stone-100 dark:divide-stone-800">
              <HechoRow label="Postura actual"     value={num(data.hechos.postura_pct, ' %')} />
              <HechoRow label="Δ postura 7 vs 7"   value={num(data.hechos.delta_postura_7d, ' pts')} help="7 recientes − 7 previos" />
              <HechoRow label="Consumo/ave"        value={num(data.hechos.consumo_ave, ' kg', 3)} />
              <HechoRow label="Δ consumo 7 vs 7"   value={num(data.hechos.delta_consumo_7d, ' %')} />
              <HechoRow label="Bajas hoy"          value={data.hechos.bajas_hoy ?? '—'} />
              <HechoRow label="Bajas vs media 7d"  value={Number.isFinite(data.hechos.bajas_vs_media) ? `${data.hechos.bajas_vs_media.toFixed(2)}×` : '—'} />
              <HechoRow label="Temp. máxima"       value={num(data.hechos.temp_max, ' °C')} />
              <HechoRow label="Humedad"            value={num(data.hechos.humedad_pct, ' %', 0)} />
              <HechoRow label="Signos clínicos"    value={data.hechos.signos?.length ? data.hechos.signos.join(', ') : 'ninguno'} />
              <HechoRow label="Anomalías activas"  value={data.hechos.anomalias_activas?.length ? data.hechos.anomalias_activas.join(', ') : 'ninguna'} />
            </div>
          )}
        </div>
      )}

      <div className="flex items-start gap-2 bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 rounded-xl px-3 py-2 text-[11px] text-stone-500 dark:text-stone-400">
        <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
        <span>{SBC_DISCLAIMER}</span>
      </div>
    </div>
  )
}
