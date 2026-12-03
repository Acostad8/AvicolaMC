/**
 * Motor de inferencia del Sistema Basado en Conocimiento (SBC).
 *
 * - Hechos: objeto plano construido desde la base (producción, mortalidad,
 *   ambiente, anomalías) + signos clínicos observados por el encargado.
 * - Reglas: filas de public.reglas_conocimiento con `condiciones` jsonb como:
 *     [{ hecho: "temp_max", op: ">", valor: 32 },
 *      { hecho: "signo", op: "in", valor: "jadeo" }, ...]
 * - Inferencia: forward chaining — cada regla se dispara si TODAS sus condiciones
 *   se cumplen. La certeza se combina por conclusión usando MYCIN:
 *     CF = CF1 + CF2 · (1 − CF1).
 * - Salida: lista ordenada por certeza con reglas disparadas y explicación legible.
 */

import { supabase } from './supabase'
import { construirSerie } from './anomalias'

const OPS = {
  '>':      (a, b) => Number(a) >   Number(b),
  '>=':     (a, b) => Number(a) >=  Number(b),
  '<':      (a, b) => Number(a) <   Number(b),
  '<=':     (a, b) => Number(a) <=  Number(b),
  '=':      (a, b) => a === b || Number(a) === Number(b) || String(a) === String(b),
  '!=':     (a, b) => !(a === b || Number(a) === Number(b) || String(a) === String(b)),
  'in':     (a, b) => Array.isArray(a) ? a.includes(b) : String(a).includes(String(b)),
  'not_in': (a, b) => Array.isArray(a) ? !a.includes(b) : !String(a).includes(String(b)),
}

function fmtHecho(cond, valorReal) {
  const val = valorReal === undefined || valorReal === null ? '—' : valorReal
  return `${cond.hecho} = ${Array.isArray(val) ? `[${val.join(', ')}]` : val} (regla pide ${cond.op} ${cond.valor})`
}

/**
 * Evalúa UNA condición contra los hechos. Devuelve { ok, explicacion }.
 * El hecho `signo` es especial: busca en hechos.signos (array).
 */
function evaluarCondicion(cond, hechos) {
  const op = OPS[cond.op]
  if (!op) return { ok: false, explicacion: `operador desconocido: ${cond.op}` }

  // Signos clínicos
  if (cond.hecho === 'signo') {
    const signos = hechos.signos || []
    const presente = signos.includes(cond.valor)
    const ok = cond.op === 'in' ? presente : cond.op === 'not_in' ? !presente : false
    return {
      ok,
      explicacion: ok
        ? `signo "${cond.valor}" ${presente ? 'presente' : 'ausente'}`
        : `signo "${cond.valor}" ${presente ? 'presente' : 'ausente'} (regla pide ${cond.op})`,
    }
  }

  // "sin_signos" — true si no se registraron signos
  if (cond.hecho === 'sin_signos') {
    const sin = !(hechos.signos && hechos.signos.length)
    const ok = cond.op === '=' ? sin === cond.valor : false
    return {
      ok,
      explicacion: `sin_signos = ${sin} (regla pide ${cond.op} ${cond.valor})`,
    }
  }

  const valor = hechos[cond.hecho]
  if (valor === undefined || valor === null) {
    return { ok: false, explicacion: `${cond.hecho} = sin datos (no evaluable)` }
  }
  const ok = op(valor, cond.valor)
  return { ok, explicacion: fmtHecho(cond, valor) }
}

/**
 * @param {object} hechos
 * @param {Array} reglas filas de reglas_conocimiento con `condiciones` jsonb y `certeza`
 * @returns {Array<{conclusion,recomendacion,certeza,reglas_disparadas,explicacion}>}
 */
export function inferir(hechos, reglas) {
  const porConclusion = new Map()
  const reglasActivas = (reglas || []).filter(r => r.activa !== false)

  for (const regla of reglasActivas) {
    const condiciones = Array.isArray(regla.condiciones) ? regla.condiciones : []
    if (!condiciones.length) continue

    const evals = condiciones.map(c => evaluarCondicion(c, hechos))
    const todas = evals.every(e => e.ok)
    if (!todas) continue

    const cf = Number(regla.certeza ?? 0.5)
    const explicacionRegla = {
      codigo: regla.codigo,
      nombre: regla.nombre,
      certeza: cf,
      detalles: evals.map(e => e.explicacion),
      fuente: regla.fuente,
    }

    const prev = porConclusion.get(regla.conclusion)
    if (prev) {
      // MYCIN: CF = CF1 + CF2 · (1 − CF1)
      prev.certeza = prev.certeza + cf * (1 - prev.certeza)
      prev.reglas_disparadas.push(explicacionRegla)
      if (regla.recomendacion && !prev.recomendaciones.includes(regla.recomendacion)) {
        prev.recomendaciones.push(regla.recomendacion)
      }
    } else {
      porConclusion.set(regla.conclusion, {
        conclusion: regla.conclusion,
        recomendaciones: regla.recomendacion ? [regla.recomendacion] : [],
        certeza: cf,
        reglas_disparadas: [explicacionRegla],
      })
    }
  }

  return [...porConclusion.values()]
    .map(c => ({
      conclusion: c.conclusion,
      recomendacion: c.recomendaciones.join(' · '),
      certeza: Math.min(1, c.certeza),
      reglas_disparadas: c.reglas_disparadas,
      explicacion: c.reglas_disparadas
        .map(r => `${r.codigo} (CF ${r.certeza.toFixed(2)}): ${r.detalles.join(' ∧ ')}`)
        .join('\n'),
    }))
    .sort((a, b) => b.certeza - a.certeza)
}

/**
 * Suma de bajas en un rango de fechas (ambas inclusivas).
 */
function sumaBajas(rows, desde, hasta) {
  return rows
    .filter(r => r.fecha >= desde && r.fecha <= hasta)
    .reduce((s, r) => s + Number(r.cantidad_bajas || 0), 0)
}

/**
 * Promedio de un campo en los registros con dato.
 */
function promedio(rows, campo) {
  const vals = rows.map(r => r[campo]).filter(v => v != null).map(Number)
  if (!vals.length) return null
  return vals.reduce((s, v) => s + v, 0) / vals.length
}

/**
 * Construye los hechos del galpón para una fecha concreta.
 *   - signos: últimos 3 días de mortalidad (unión de arrays)
 *   - delta_postura_7d: % cambio postura 7 días recientes vs 7 anteriores
 *   - delta_consumo_7d: % cambio consumo/ave 7 vs 7
 *   - bajas_vs_media: bajas_hoy / media 7d previa
 *   - postura_pct, consumo_ave: valores del día
 *   - temp_max, humedad_pct, agua_litros: del día (si hay registro)
 *   - anomalias_activas: codigos de variables con anomalia pendiente/confirmada en fecha
 */
export async function construirHechos({ galpon_id, fecha }) {
  if (!galpon_id || !fecha) return { signos: [] }

  const base = new Date(fecha + 'T00:00:00')
  const d14 = new Date(base); d14.setDate(d14.getDate() - 14)
  const d7  = new Date(base); d7.setDate(d7.getDate() - 7)
  const d3  = new Date(base); d3.setDate(d3.getDate() - 3)
  const iso = d => d.toISOString().slice(0, 10)
  const desde14 = iso(d14)
  const desde7  = iso(d7)
  const desde3  = iso(d3)

  const [{ data: prod }, { data: mort }, { data: amb }, { data: anom }] = await Promise.all([
    supabase.from('produccion')
      .select('fecha, porcentaje_postura, consumo_alimento_kg, lote:lotes(cantidad_aves_actuales)')
      .eq('galpon_id', galpon_id)
      .gte('fecha', desde14).lte('fecha', fecha)
      .order('fecha', { ascending: true }),
    supabase.from('mortalidad')
      .select('fecha, cantidad_bajas, signos')
      .eq('galpon_id', galpon_id)
      .gte('fecha', desde14).lte('fecha', fecha)
      .order('fecha', { ascending: true }),
    supabase.from('condiciones_ambientales')
      .select('fecha, temp_min, temp_max, humedad_pct, agua_litros')
      .eq('galpon_id', galpon_id)
      .eq('fecha', fecha)
      .maybeSingle(),
    supabase.from('anomalias')
      .select('variable, estado')
      .eq('galpon_id', galpon_id)
      .eq('fecha', fecha)
      .in('estado', ['pendiente', 'confirmada']),
  ])

  const serie = construirSerie(prod || [], mort || [])
  const serieDelDia = serie.find(s => s.fecha === fecha) || {}

  // Signos de los últimos 3 días (unión, sin duplicados)
  const signos = Array.from(new Set(
    (mort || [])
      .filter(m => m.fecha >= desde3)
      .flatMap(m => m.signos || [])
  ))

  // Postura 7 vs 7 anteriores
  const postRecientes = (prod || []).filter(p => p.fecha >= desde7 && p.fecha <= fecha)
  const postPrevios   = (prod || []).filter(p => p.fecha >= desde14 && p.fecha < desde7)
  const postMediaReciente = promedio(postRecientes, 'porcentaje_postura')
  const postMediaPrevia   = promedio(postPrevios,   'porcentaje_postura')
  const delta_postura_7d = (postMediaReciente != null && postMediaPrevia != null && postMediaPrevia > 0)
    ? postMediaReciente - postMediaPrevia
    : null

  // Consumo/ave 7 vs 7
  const consumoSerie = serie.map(s => ({ fecha: s.fecha, v: s.consumo_ave })).filter(s => s.v != null)
  const consRecientes = consumoSerie.filter(s => s.fecha >= desde7 && s.fecha <= fecha).map(s => s.v)
  const consPrevios   = consumoSerie.filter(s => s.fecha >= desde14 && s.fecha < desde7).map(s => s.v)
  const consMediaReciente = consRecientes.length ? consRecientes.reduce((s, v) => s + v, 0) / consRecientes.length : null
  const consMediaPrevia   = consPrevios.length   ? consPrevios.reduce((s, v) => s + v, 0) / consPrevios.length : null
  const delta_consumo_7d = (consMediaReciente != null && consMediaPrevia != null && consMediaPrevia > 0)
    ? ((consMediaReciente - consMediaPrevia) / consMediaPrevia) * 100
    : null

  // Bajas vs media 7 días previas
  const bajasPrevias = (mort || []).filter(m => m.fecha < fecha && m.fecha >= desde7)
  const bajasPreviasMedia = bajasPrevias.length
    ? bajasPrevias.reduce((s, r) => s + Number(r.cantidad_bajas || 0), 0) / bajasPrevias.length
    : null
  const bajasHoy = sumaBajas(mort || [], fecha, fecha)
  const bajas_vs_media = bajasPreviasMedia && bajasPreviasMedia > 0
    ? bajasHoy / bajasPreviasMedia
    : (bajasHoy > 0 ? Infinity : 0)

  return {
    signos,
    postura_pct:     serieDelDia.postura_pct ?? null,
    consumo_ave:     serieDelDia.consumo_ave ?? null,
    delta_postura_7d,
    delta_consumo_7d,
    bajas_hoy:       bajasHoy,
    bajas_vs_media,
    temp_min:        amb?.temp_min    ?? null,
    temp_max:        amb?.temp_max    ?? null,
    humedad_pct:     amb?.humedad_pct ?? null,
    agua_litros:     amb?.agua_litros ?? null,
    anomalias_activas: (anom || []).map(a => a.variable),
  }
}

/**
 * Trae las reglas activas desde la BD.
 */
export async function cargarReglasActivas() {
  const { data, error } = await supabase
    .from('reglas_conocimiento')
    .select('id, codigo, nombre, condiciones, conclusion, recomendacion, certeza, fuente, activa')
    .eq('activa', true)
  if (error) throw error
  return data || []
}

/**
 * Función de alto nivel: diagnóstico completo para un galpón+fecha.
 * Combina construirHechos + cargarReglasActivas + inferir.
 */
export async function diagnosticarGalpon({ galpon_id, fecha }) {
  const [hechos, reglas] = await Promise.all([
    construirHechos({ galpon_id, fecha }),
    cargarReglasActivas(),
  ])
  const diagnosticos = inferir(hechos, reglas)
  return { hechos, diagnosticos, fechaEvaluacion: fecha }
}

export const SBC_DISCLAIMER =
  'Este diagnóstico es una ayuda basada en reglas y no sustituye el criterio del veterinario.'
