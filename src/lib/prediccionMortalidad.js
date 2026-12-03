/**
 * Predicción de mortalidad con regresión de Poisson (log-link, IRLS).
 *
 * Variables de entrada (features): dia (tendencia normalizada), bajas_media_7d,
 * postura_pct, consumo_ave, temp_max, humedad_pct. Las columnas que no tengan
 * dato para todo el período se omiten automáticamente.
 *
 * Fallback: si hay menos de 14 días con registros, se usa una media móvil
 * exponencial sobre las bajas y se construye un intervalo Poisson.
 *
 * Salida: [{ fecha, mu, intervaloBajo, intervaloAlto, pExcede }]
 */

import { colaPoisson } from './anomalias'

export const VENTANA_HISTORICA_DIAS = 60
export const MIN_DIAS_GLM = 14

// ───────────────────────── Álgebra básica ─────────────────────────

function dot(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

function solveLinear(A, b) {
  const n = A.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let i = 0; i < n; i++) {
    let maxRow = i
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[maxRow][i])) maxRow = r
    }
    const tmp = M[i]; M[i] = M[maxRow]; M[maxRow] = tmp
    const pivot = M[i][i] || 1e-12
    for (let c = i; c <= n; c++) M[i][c] /= pivot
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const factor = M[r][i]
      if (factor === 0) continue
      for (let c = i; c <= n; c++) M[r][c] -= factor * M[i][c]
    }
  }
  return M.map(row => row[n])
}

// ───────────────────────── Poisson GLM + IRLS ─────────────────────────

function fitPoissonIRLS(X, y, { lambda = 0.05, maxIter = 25, tol = 1e-5 } = {}) {
  const n = y.length
  const p = X[0].length
  const mean_y = Math.max(0.1, y.reduce((s, v) => s + v, 0) / n)
  let beta = new Array(p).fill(0)
  beta[0] = Math.log(mean_y)

  for (let it = 0; it < maxIter; it++) {
    const eta = X.map(xi => dot(xi, beta))
    const mu  = eta.map(e => Math.exp(Math.min(e, 30)))
    const z   = y.map((yi, i) => eta[i] + (yi - mu[i]) / Math.max(mu[i], 1e-6))

    const XtWX = Array.from({ length: p }, () => new Array(p).fill(0))
    const XtWz = new Array(p).fill(0)
    for (let i = 0; i < n; i++) {
      const w = mu[i]
      for (let a = 0; a < p; a++) {
        XtWz[a] += X[i][a] * w * z[i]
        for (let b = 0; b < p; b++) XtWX[a][b] += X[i][a] * w * X[i][b]
      }
    }
    for (let a = 0; a < p; a++) XtWX[a][a] += lambda

    let beta_new
    try {
      beta_new = solveLinear(XtWX, XtWz)
    } catch {
      break
    }

    let maxDelta = 0
    for (let a = 0; a < p; a++) {
      if (!Number.isFinite(beta_new[a])) return beta
      maxDelta = Math.max(maxDelta, Math.abs(beta_new[a] - beta[a]))
    }
    beta = beta_new
    if (maxDelta < tol) break
  }
  return beta
}

// ───────────────────────── Fallback EWMA ─────────────────────────

function forecastEWMA(bajas, horizonte, alpha = 0.3) {
  if (!bajas.length) return new Array(horizonte).fill(0)
  let level = bajas[0]
  for (let i = 1; i < bajas.length; i++) level = alpha * bajas[i] + (1 - alpha) * level
  return new Array(horizonte).fill(level)
}

// ───────────────────────── Util ─────────────────────────

function mediana(arr) {
  const clean = arr.filter(v => v != null && Number.isFinite(v))
  if (!clean.length) return 0
  const s = [...clean].sort((a, b) => a - b)
  const n = s.length
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

function media(arr) {
  const clean = arr.filter(v => v != null && Number.isFinite(v))
  if (!clean.length) return 0
  return clean.reduce((s, v) => s + v, 0) / clean.length
}

function suma(arr) {
  return arr.reduce((s, v) => s + (v || 0), 0)
}

function diaIso(baseIso, offsetDias) {
  const d = new Date(baseIso + 'T00:00:00')
  d.setDate(d.getDate() + offsetDias)
  return d.toISOString().slice(0, 10)
}

// ───────────────────────── Series ─────────────────────────

/**
 * Construye la serie diaria homogénea para entrenar el GLM.
 *
 * @param {object} args
 * @param {Array}  args.produccion filas de produccion con { fecha, porcentaje_postura, consumo_alimento_kg, lote?.cantidad_aves_actuales }
 * @param {Array}  args.mortalidad filas de mortalidad con { fecha, cantidad_bajas }
 * @param {Array}  args.ambiente   filas de condiciones_ambientales con { fecha, temp_max, humedad_pct }
 * @param {string} args.fechaInicio YYYY-MM-DD (exclusivo hacia el pasado)
 * @param {string} args.fechaFin    YYYY-MM-DD (último día de la serie)
 */
export function construirSerieDiaria({ produccion, mortalidad, ambiente, fechaInicio, fechaFin }) {
  const d0 = new Date(fechaInicio + 'T00:00:00')
  const d1 = new Date(fechaFin    + 'T00:00:00')
  const dias = Math.round((d1 - d0) / 86_400_000) + 1

  const prodMap = new Map()
  for (const p of produccion || []) {
    const cur = prodMap.get(p.fecha) || { huevos: 0, postura: [], consumo: 0, aves: 0 }
    cur.huevos  += Number(p.huevos_producidos ?? 0)
    cur.consumo += Number(p.consumo_alimento_kg ?? 0)
    if (p.porcentaje_postura != null) cur.postura.push(Number(p.porcentaje_postura))
    if (p.lote?.cantidad_aves_actuales) cur.aves = Math.max(cur.aves, Number(p.lote.cantidad_aves_actuales))
    prodMap.set(p.fecha, cur)
  }

  const mortMap = new Map()
  for (const m of mortalidad || []) {
    mortMap.set(m.fecha, (mortMap.get(m.fecha) || 0) + Number(m.cantidad_bajas || 0))
  }

  const ambMap = new Map()
  for (const a of ambiente || []) ambMap.set(a.fecha, a)

  const serie = []
  for (let i = 0; i < dias; i++) {
    const fecha = diaIso(fechaInicio, i)
    const prod = prodMap.get(fecha)
    const amb  = ambMap.get(fecha)
    serie.push({
      fecha,
      bajas:       mortMap.get(fecha) ?? 0,
      postura_pct: prod?.postura?.length ? prod.postura.reduce((s, v) => s + v, 0) / prod.postura.length : null,
      consumo_ave: (prod?.aves && prod?.consumo > 0) ? prod.consumo / prod.aves : null,
      temp_max:    amb?.temp_max    != null ? Number(amb.temp_max)    : null,
      humedad_pct: amb?.humedad_pct != null ? Number(amb.humedad_pct) : null,
    })
  }
  return serie
}

// ───────────────────────── Entrenamiento + predicción ─────────────────────────

const FEATURE_KEYS = ['postura_pct', 'consumo_ave', 'temp_max', 'humedad_pct']

/**
 * Entrena un GLM Poisson sobre `serie` (ordenada asc por fecha) y predice
 * los `horizonte` días siguientes con intervalo normal 95 % de Poisson.
 *
 * @param {Array}  serie       de construirSerieDiaria
 * @param {number} horizonte   días a predecir
 * @param {number} umbralDia   para P(X > umbral) por día (aves muertas)
 * @returns {{ modelo, prediccion, backtest, metrica }}
 */
export function entrenarYPredecirMortalidad(serie, horizonte = 14, umbralDia = 10) {
  if (!serie?.length) return { modelo: null, prediccion: [], backtest: [], metrica: null }

  // Columnas que tienen al menos 50 % de datos → se incluyen como feature
  const featuresUsadas = FEATURE_KEYS.filter(k => {
    const vals = serie.map(r => r[k]).filter(v => v != null && Number.isFinite(v))
    return vals.length >= Math.ceil(serie.length * 0.5)
  })

  // Imputa faltantes con la mediana histórica de cada columna
  const medianas = Object.fromEntries(
    featuresUsadas.map(k => [k, mediana(serie.map(r => r[k]))])
  )
  function feat(row) {
    return featuresUsadas.map(k => (row[k] != null && Number.isFinite(row[k])) ? row[k] : medianas[k])
  }

  // Bajas media 7d previa (rolling, excluye el día actual)
  function bajasMedia7dPrev(i) {
    const desde = Math.max(0, i - 7)
    const vals = serie.slice(desde, i).map(r => r.bajas)
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0
  }

  const y = serie.map(r => Math.round(r.bajas))

  // ── Fallback: pocos puntos ────────────────────────────────────
  const diasConSenal = serie.filter(r => r.bajas > 0 || r.postura_pct != null).length
  if (serie.length < MIN_DIAS_GLM || diasConSenal < MIN_DIAS_GLM) {
    const forecast = forecastEWMA(y, horizonte)
    const fechas = Array.from({ length: horizonte }, (_, i) => diaIso(serie[serie.length - 1].fecha, i + 1))
    return {
      modelo: { tipo: 'EWMA', features: [], beta: null },
      prediccion: forecast.map((mu, i) => intervaloYProb(fechas[i], mu, umbralDia)),
      backtest: [],
      metrica: null,
    }
  }

  // ── Diseño del GLM ────────────────────────────────────────────
  // Features = [1 (intercept), dia_norm, bajas_media_7d, ...featuresUsadas]
  const dias = serie.length
  const X = serie.map((row, i) => {
    const diaNorm = i / dias
    const base = [1, diaNorm, bajasMedia7dPrev(i), ...feat(row)]
    return base
  })

  const beta = fitPoissonIRLS(X, y)

  // ── Backtest rolling-origin: entrenar con [0..k-1], evaluar k; k va de MIN hasta dias-1
  const backtest = []
  for (let k = MIN_DIAS_GLM; k < dias; k++) {
    const Xsub = X.slice(0, k)
    const ysub = y.slice(0, k)
    const betaSub = fitPoissonIRLS(Xsub, ysub)
    const muK = Math.exp(Math.min(dot(X[k], betaSub), 30))
    const yBaseline = media(ysub.slice(-7))  // línea base = media 7 d
    backtest.push({ fecha: serie[k].fecha, y: y[k], muModelo: muK, muBaseline: yBaseline })
  }
  const metrica = evaluarBacktest(backtest)

  // ── Predicción horizonte ──────────────────────────────────────
  // Features futuras: usar valor medio de últimos 14 días (ambiental + postura + consumo)
  const ult14 = serie.slice(-14)
  const futFeat = Object.fromEntries(featuresUsadas.map(k => [k, media(ult14.map(r => r[k]))]))

  const bajasRecientes = [...y]
  const prediccion = Array.from({ length: horizonte }, (_, i) => {
    const diaNorm = (dias + i) / dias
    const bajasMedia = bajasRecientes.slice(-7).reduce((s, v) => s + v, 0) / 7
    const xi = [1, diaNorm, bajasMedia, ...featuresUsadas.map(k => futFeat[k])]
    const mu = Math.exp(Math.min(dot(xi, beta), 30))
    bajasRecientes.push(mu)
    return intervaloYProb(diaIso(serie[dias - 1].fecha, i + 1), mu, umbralDia)
  })

  return {
    modelo: {
      tipo: 'Poisson-GLM',
      features: ['intercept', 'dia_norm', 'bajas_media_7d', ...featuresUsadas],
      beta: Object.fromEntries(['intercept', 'dia_norm', 'bajas_media_7d', ...featuresUsadas].map((k, i) => [k, beta[i]])),
    },
    prediccion,
    backtest,
    metrica,
  }
}

function intervaloYProb(fecha, mu, umbralDia) {
  const sigma = Math.sqrt(Math.max(mu, 0.01))
  const bajo = Math.max(0, Math.round(mu - 1.96 * sigma))
  const alto = Math.round(mu + 1.96 * sigma)
  const umbral = Math.max(1, Math.round(umbralDia))
  const pExcede = colaPoisson(umbral, mu)
  return { fecha, mu: Number(mu.toFixed(2)), intervaloBajo: bajo, intervaloAlto: alto, pExcede }
}

function evaluarBacktest(backtest) {
  if (!backtest.length) return null
  const mae = media(backtest.map(r => Math.abs(r.y - r.muModelo)))
  const maeBase = media(backtest.map(r => Math.abs(r.y - r.muBaseline)))
  // Deviance Poisson: 2 * sum(y log(y/mu) - (y - mu))
  const devModel = suma(backtest.map(r => {
    const y = r.y, mu = Math.max(r.muModelo, 1e-6)
    return y > 0 ? 2 * (y * Math.log(y / mu) - (y - mu)) : 2 * (-(y - mu))
  }))
  const devBase = suma(backtest.map(r => {
    const y = r.y, mu = Math.max(r.muBaseline, 1e-6)
    return y > 0 ? 2 * (y * Math.log(y / mu) - (y - mu)) : 2 * (-(y - mu))
  }))
  return {
    mae: Number(mae.toFixed(2)),
    maeBaseline: Number(maeBase.toFixed(2)),
    deviance: Number(devModel.toFixed(2)),
    devianceBaseline: Number(devBase.toFixed(2)),
    mejoraVsBaseline: maeBase > 0 ? Number(((maeBase - mae) / maeBase * 100).toFixed(1)) : null,
    n: backtest.length,
  }
}
