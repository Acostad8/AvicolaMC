/**
 * Detección de anomalías en series avícolas.
 * Puerto 1:1 de Examen-Final-IA/analisis/evaluacion_modelo.py → detectar_anomalias.
 *
 * Tres estadísticos + dos reglas expertas:
 *   1. z-robusto sobre postura (solo caídas, |z| > 3.5)
 *   2. z-robusto sobre consumo/ave (|z| > 3.5)
 *   3. Cola Poisson sobre bajas: P(X ≥ k | λ = media previa) < 0.001 y k ≥ 15
 *   4. Error de registro: valor < 50 % de la mediana de 30 días previos
 *   5. Ambiente: temp_max > 32 °C o humedad > 80 % (estrés calórico)
 *
 * La ventana se reinicia tras huecos > 7 días para no mezclar lotes.
 */

export const UMBRAL_Z         = 3.5
export const UMBRAL_P_POISSON = 0.001
export const BAJAS_MIN        = 15
export const VENTANA_CORTA    = 14    // registros previos para z-robusto
export const VENTANA_LARGA    = 30    // registros previos para regla de error
export const MIN_PREVIOS      = 7     // mínimo para activar el detector
export const GAP_MAX_DIAS     = 7
export const PISO_MAD_POSTURA = 1.5   // pts porcentuales
export const PISO_MAD_CONSUMO_FRAC = 0.04 // 4 % de la mediana

export const TEMP_MAX_ALERTA   = 32
export const HUMEDAD_ALERTA    = 80

// ───────────────────────── Estadística básica ─────────────────────────

function median(arr) {
  const s = [...arr].sort((a, b) => a - b)
  const n = s.length
  if (n === 0) return 0
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

function mad(arr) {
  if (!arr.length) return 0
  const m = median(arr)
  return median(arr.map(v => Math.abs(v - m)))
}

/**
 * z-score robusto con estimador MAD. Devuelve null si no hay suficientes datos.
 * sigma = max(1.4826 · MAD, pisoMad).
 */
export function zRobusto(valor, previos, { pisoMad = 0 } = {}) {
  const clean = previos.filter(v => v != null && Number.isFinite(v))
  if (clean.length < MIN_PREVIOS) return null
  const m = median(clean)
  const sigma = Math.max(1.4826 * mad(clean), pisoMad)
  if (sigma <= 0) return null
  return (valor - m) / sigma
}

export function medianaArr(arr) {
  return median(arr.filter(v => v != null && Number.isFinite(v)))
}

// ───────────────────────── Cola Poisson ─────────────────────────

function logFactorial(n) {
  // Lanczos para n grande; suma directa para n pequeño (nuestros k son pequeños).
  if (n < 2) return 0
  let s = 0
  for (let i = 2; i <= n; i++) s += Math.log(i)
  return s
}

function poissonPmfLog(k, lambda) {
  if (lambda <= 0) return k === 0 ? 0 : -Infinity
  return -lambda + k * Math.log(lambda) - logFactorial(k)
}

/**
 * P(X ≥ k | λ) para una Poisson. Usa suma directa del complemento;
 * precisión suficiente para k hasta ~1000.
 */
export function colaPoisson(k, lambda) {
  if (k <= 0) return 1
  if (lambda <= 0) return 0
  let cum = 0
  for (let i = 0; i < k; i++) cum += Math.exp(poissonPmfLog(i, lambda))
  return Math.max(0, Math.min(1, 1 - cum))
}

// ───────────────────────── Ventana con huecos ─────────────────────────

function diffDias(a, b) {
  // a, b: 'YYYY-MM-DD' — devuelve a - b en días.
  const da = new Date(a + 'T00:00:00')
  const db = new Date(b + 'T00:00:00')
  return (da - db) / 86_400_000
}

/**
 * Toma los `max` registros inmediatamente anteriores a idx sin cruzar
 * huecos mayores a `maxGap` días.
 */
export function ventanaPrevia(registros, idx, max, maxGap = GAP_MAX_DIAS) {
  const out = []
  if (idx <= 0) return out
  let lastDate = registros[idx].fecha
  for (let i = idx - 1; i >= 0; i--) {
    const d = registros[i].fecha
    const gap = diffDias(lastDate, d)
    if (gap > maxGap) break
    out.unshift(registros[i])
    lastDate = d
    if (out.length >= max) break
  }
  return out
}

// ───────────────────────── Detector principal ─────────────────────────

const SEV = { baja: 'baja', media: 'media', alta: 'alta' }

/**
 * @param {object} args
 * @param {string} args.galpon_id
 * @param {string} args.fecha
 * @param {Array<{fecha:string, postura_pct?:number, consumo_ave?:number, bajas?:number}>} args.registros
 *        Ordenados ascendente por fecha; incluir todos los días disponibles para el galpón (hasta la fecha evaluada).
 * @param {object} [args.ambiente] Condiciones ambientales del día: { temp_max, humedad_pct }
 * @returns {Array} Lista de anomalías detectadas.
 */
export function detectarAnomalias({ galpon_id, fecha, registros, ambiente } = {}) {
  const out = []
  if (!Array.isArray(registros) || !registros.length) {
    return detectarAmbienteSuelto({ galpon_id, fecha, ambiente }, out)
  }

  const idx = registros.findIndex(r => r.fecha === fecha)
  if (idx < 0) return detectarAmbienteSuelto({ galpon_id, fecha, ambiente }, out)

  const cur = registros[idx]
  const ventana14 = ventanaPrevia(registros, idx, VENTANA_CORTA)
  const ventana30 = ventanaPrevia(registros, idx, VENTANA_LARGA)

  // ── z-postura (solo caídas) ────────────────────────────────────
  if (cur.postura_pct != null) {
    const prev = ventana14.map(r => r.postura_pct).filter(v => v != null)
    const z = zRobusto(cur.postura_pct, prev, { pisoMad: PISO_MAD_POSTURA })
    if (z != null && z < -UMBRAL_Z) {
      out.push({
        galpon_id, fecha,
        variable: 'postura',
        valor: cur.postura_pct,
        esperado: medianaArr(prev),
        estadistico: `z=${z.toFixed(2)}`,
        severidad: z < -5 ? SEV.alta : SEV.media,
        descripcion: `Postura ${cur.postura_pct.toFixed(1)}% es caída anómala frente a mediana ${medianaArr(prev).toFixed(1)}%.`,
      })
    }
  }

  // ── z-consumo/ave ──────────────────────────────────────────────
  if (cur.consumo_ave != null) {
    const prev = ventana14.map(r => r.consumo_ave).filter(v => v != null)
    const mPrev = medianaArr(prev)
    const piso = Math.max(PISO_MAD_CONSUMO_FRAC * mPrev, 1e-4)
    const z = zRobusto(cur.consumo_ave, prev, { pisoMad: piso })
    if (z != null && Math.abs(z) > UMBRAL_Z) {
      out.push({
        galpon_id, fecha,
        variable: 'consumo',
        valor: cur.consumo_ave,
        esperado: mPrev,
        estadistico: `z=${z.toFixed(2)}`,
        severidad: Math.abs(z) > 5 ? SEV.alta : SEV.media,
        descripcion: `Consumo/ave ${cur.consumo_ave.toFixed(3)} kg diverge de mediana ${mPrev.toFixed(3)} kg.`,
      })
    }
  }

  // ── bajas (cola Poisson) ───────────────────────────────────────
  if (cur.bajas != null && cur.bajas >= BAJAS_MIN) {
    const previas = ventana14.map(r => r.bajas ?? 0)
    if (previas.length >= MIN_PREVIOS) {
      const lambda = Math.max(1, previas.reduce((s, v) => s + v, 0) / previas.length)
      const p = colaPoisson(cur.bajas, lambda)
      if (p < UMBRAL_P_POISSON) {
        out.push({
          galpon_id, fecha,
          variable: 'bajas',
          valor: cur.bajas,
          esperado: lambda,
          estadistico: `P(X≥${cur.bajas}|λ=${lambda.toFixed(2)})=${p.toExponential(2)}`,
          severidad: p < 1e-6 ? SEV.alta : SEV.media,
          descripcion: `${cur.bajas} bajas vs media esperada ${lambda.toFixed(1)}.`,
        })
      }
    }
  }

  // ── regla de error de registro (postura y consumo) ─────────────
  for (const key of ['postura_pct', 'consumo_ave']) {
    const prev = ventana30.map(r => r[key]).filter(v => v != null)
    if (prev.length < MIN_PREVIOS) continue
    const m = medianaArr(prev)
    const val = cur[key]
    if (val != null && m > 0 && val < 0.5 * m) {
      out.push({
        galpon_id, fecha,
        variable: key === 'postura_pct' ? 'postura_error' : 'consumo_error',
        valor: val,
        esperado: m,
        estadistico: `valor < 50% de la mediana (${m.toFixed(2)})`,
        severidad: SEV.media,
        descripcion: `Valor ${val.toFixed(2)} es menos de la mitad de la mediana de 30 días (${m.toFixed(2)}) — posible error de registro.`,
      })
    }
  }

  // ── ambiente ───────────────────────────────────────────────────
  detectarAmbienteSuelto({ galpon_id, fecha, ambiente }, out)

  return out
}

function detectarAmbienteSuelto({ galpon_id, fecha, ambiente }, out) {
  if (!ambiente) return out
  if (ambiente.temp_max != null && ambiente.temp_max > TEMP_MAX_ALERTA) {
    out.push({
      galpon_id, fecha,
      variable: 'temp_max',
      valor: ambiente.temp_max,
      esperado: TEMP_MAX_ALERTA,
      estadistico: `temp_max ${ambiente.temp_max} °C > ${TEMP_MAX_ALERTA} °C`,
      severidad: ambiente.temp_max > 35 ? SEV.alta : SEV.media,
      descripcion: `Temperatura máxima ${ambiente.temp_max} °C — riesgo de estrés calórico.`,
    })
  }
  if (ambiente.humedad_pct != null && ambiente.humedad_pct > HUMEDAD_ALERTA) {
    out.push({
      galpon_id, fecha,
      variable: 'humedad',
      valor: ambiente.humedad_pct,
      esperado: HUMEDAD_ALERTA,
      estadistico: `humedad ${ambiente.humedad_pct} % > ${HUMEDAD_ALERTA} %`,
      severidad: SEV.media,
      descripcion: `Humedad ${ambiente.humedad_pct} % — ventilación insuficiente.`,
    })
  }
  return out
}

// ───────────────────────── Util para construir registros ─────────────────────────

/**
 * Combina filas de producción (postura, consumo kg, aves) y mortalidad (bajas)
 * del galpón en una serie diaria normalizada: { fecha, postura_pct, consumo_ave, bajas }.
 *
 * @param {Array} produccion filas de produccion con { fecha, porcentaje_postura, consumo_alimento_kg, lote? }
 * @param {Array} mortalidad filas de mortalidad con { fecha, cantidad_bajas }
 * @param {number} avesRef   aves de referencia para calcular consumo/ave (puede venir del lote actual)
 */
export function construirSerie(produccion = [], mortalidad = [], avesRef = null) {
  const porFecha = new Map()
  for (const p of produccion) {
    const aves = p.lote?.cantidad_aves_actuales ?? avesRef ?? null
    const consumoKg = Number(p.consumo_alimento_kg ?? 0)
    porFecha.set(p.fecha, {
      fecha: p.fecha,
      postura_pct: p.porcentaje_postura != null ? Number(p.porcentaje_postura) : null,
      consumo_ave: aves && aves > 0 && consumoKg > 0 ? consumoKg / aves : null,
      bajas: 0,
    })
  }
  for (const m of mortalidad) {
    const entry = porFecha.get(m.fecha) || { fecha: m.fecha, postura_pct: null, consumo_ave: null, bajas: 0 }
    entry.bajas = (entry.bajas || 0) + Number(m.cantidad_bajas || 0)
    porFecha.set(m.fecha, entry)
  }
  return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha))
}
