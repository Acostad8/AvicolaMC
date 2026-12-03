import { useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useOnlineStatus } from './useOnlineStatus'
import { detectarAnomalias, construirSerie, VENTANA_LARGA } from '../lib/anomalias'

/**
 * Recalcula las anomalías de un galpón para una fecha concreta.
 * Toma los 60 días previos de producción + mortalidad + ambiente,
 * aplica el detector y upserta por (galpon_id, fecha, variable).
 *
 * Se llama desde las mutaciones de producción, mortalidad y ambiente.
 */
async function recalcularParaGalpon({ galpon_id, fecha }) {
  if (!galpon_id || !fecha) return { anomalias: [] }

  const desde = new Date(fecha + 'T00:00:00')
  desde.setDate(desde.getDate() - (VENTANA_LARGA + 5))
  const desdeStr = desde.toISOString().slice(0, 10)

  const [{ data: prod }, { data: mort }, { data: amb }] = await Promise.all([
    supabase.from('produccion')
      .select('fecha, porcentaje_postura, consumo_alimento_kg, lote:lotes(cantidad_aves_actuales)')
      .eq('galpon_id', galpon_id)
      .gte('fecha', desdeStr)
      .lte('fecha', fecha)
      .order('fecha', { ascending: true }),
    supabase.from('mortalidad')
      .select('fecha, cantidad_bajas')
      .eq('galpon_id', galpon_id)
      .gte('fecha', desdeStr)
      .lte('fecha', fecha),
    supabase.from('condiciones_ambientales')
      .select('fecha, temp_max, humedad_pct')
      .eq('galpon_id', galpon_id)
      .eq('fecha', fecha)
      .maybeSingle(),
  ])

  const registros = construirSerie(prod || [], mort || [])
  const detectadas = detectarAnomalias({
    galpon_id, fecha, registros,
    ambiente: amb ? { temp_max: amb.temp_max, humedad_pct: amb.humedad_pct } : null,
  })

  // Trae anomalías existentes para esa combinación y conserva estado/comentario si ya fueron revisadas.
  const { data: existentes } = await supabase
    .from('anomalias')
    .select('id, variable, estado, comentario, revisado_por, revisado_at')
    .eq('galpon_id', galpon_id)
    .eq('fecha', fecha)

  const existentesPorVar = new Map((existentes || []).map(a => [a.variable, a]))
  const variablesDetectadas = new Set(detectadas.map(a => a.variable))

  const payload = detectadas.map(a => {
    const prev = existentesPorVar.get(a.variable)
    const row = {
      ...a,
      estado: prev?.estado ?? 'pendiente',
      comentario: prev?.comentario ?? null,
      revisado_por: prev?.revisado_por ?? null,
      revisado_at: prev?.revisado_at ?? null,
    }
    if (prev?.id) row.id = prev.id
    return row
  })

  // Borra las anomalías previas que ya no se detectan y no fueron confirmadas.
  const aBorrar = (existentes || [])
    .filter(a => !variablesDetectadas.has(a.variable) && a.estado === 'pendiente')
    .map(a => a.id)

  if (aBorrar.length) {
    await supabase.from('anomalias').delete().in('id', aBorrar)
  }

  if (payload.length) {
    const { error } = await supabase
      .from('anomalias')
      .upsert(payload, { onConflict: 'galpon_id,fecha,variable' })
    if (error) throw error
  }

  return { anomalias: detectadas }
}

/**
 * Hook principal: expone recalcular + actualizar estado + conteo pendientes.
 */
export function useAnomalias() {
  const qc = useQueryClient()
  const online = useOnlineStatus()

  const invalidar = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['anomalias'] })
    qc.invalidateQueries({ queryKey: ['anomalias-pendientes'] })
  }, [qc])

  const recalcular = useCallback(async ({ galpon_id, fecha }) => {
    if (!online) return { skipped: true }
    try {
      const res = await recalcularParaGalpon({ galpon_id, fecha })
      invalidar()
      return res
    } catch (err) {
      console.error('[useAnomalias] recalcular', err)
      return { error: err }
    }
  }, [online, invalidar])

  return { recalcular, invalidar }
}

/**
 * Hook ligero para el badge del header: cuenta anomalías pendientes visibles al usuario.
 * Admin ve todas; encargado solo las de sus galpones (RLS lo filtra por nosotros).
 */
export function useAnomaliasPendientes() {
  const { perfil } = useAuth()
  const online = useOnlineStatus()

  return useQuery({
    queryKey: ['anomalias-pendientes', perfil?.id],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('anomalias')
        .select('id', { count: 'exact', head: true })
        .eq('estado', 'pendiente')
      if (error) throw error
      return count ?? 0
    },
    enabled: !!perfil && online,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
}

/**
 * Mutación para confirmar o descartar una anomalía.
 */
export function useActualizarAnomalia() {
  const qc = useQueryClient()
  const { perfil } = useAuth()

  return useMutation({
    mutationFn: async ({ id, estado, comentario }) => {
      const { data, error } = await supabase
        .from('anomalias')
        .update({
          estado,
          comentario: comentario || null,
          revisado_por: perfil.id,
          revisado_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['anomalias'] })
      qc.invalidateQueries({ queryKey: ['anomalias-pendientes'] })
    },
  })
}

/**
 * Ejecuta el recálculo para todo el histórico de un galpón (acción admin).
 */
export async function recalcularHistoricoGalpon({ galpon_id, desde, hasta }) {
  if (!galpon_id || !desde || !hasta) return { procesados: 0 }
  const d0 = new Date(desde + 'T00:00:00')
  const d1 = new Date(hasta + 'T00:00:00')
  let procesados = 0
  for (let d = d0; d <= d1; d.setDate(d.getDate() + 1)) {
    await recalcularParaGalpon({ galpon_id, fecha: d.toISOString().slice(0, 10) })
    procesados += 1
  }
  return { procesados }
}
