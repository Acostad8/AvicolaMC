# Plan de implementación SIAMC — alinear el software con el Parcial I y el informe final

Repositorio: `C:\Users\USUARIO\Desktop\IA\sistema-avicola-mc` (React 19 + Vite PWA + Supabase).
Objetivo del Parcial I: **detección de anomalías + sistema basado en conocimiento (SBC) + predicción de mortalidad + chatbot**.
Hoy el software tiene: predicción de producción (regresión lineal), Gemelo Digital (reglas ponderadas), chatbot (Groq) y alertas por umbral fijo. Faltan las piezas de abajo.

## Brecha actual vs. propuesta

| Propuesta Parcial I | Estado en el software | Qué falta |
|---|---|---|
| Variables ambientales (temperatura, humedad, agua) | No existen | Tabla + formulario + sync offline |
| Detección de anomalías | Solo umbral fijo de mortalidad (`useAlertasUmbrales.js`) | Detector estadístico (z robusto, Poisson, reglas) + módulo de alertas con retroalimentación |
| Sistema basado en conocimiento | Reglas implícitas en `healthScore.js` | Base de reglas explícita + motor de inferencia con explicación |
| Predicción de mortalidad | Solo producción de huevos | Modelo de mortalidad (Poisson) + evaluación vs. línea base |
| Chatbot | Existe (`chat-avicola`) | Inyectar anomalías y diagnósticos del SBC en su contexto |
| Coherencia documental | Código usa ventana 60 días, UI muestra 30 | Unificar y documentar |

## Lista priorizada (orden de implementación)

### 1. Condiciones ambientales (base para todo lo demás)
- **Migración** `supabase/migrations/20261202_condiciones_ambientales.sql`:
  - Tabla `condiciones_ambientales(id uuid pk, fecha date, galpon_id fk, temp_min numeric, temp_max numeric, humedad_pct numeric, agua_litros numeric, observaciones text, registrado_por uuid, created_at, updated_at)`, `UNIQUE(fecha, galpon_id)`.
  - `CHECK` de rangos físicos (temp −5..50 °C, humedad 0..100, agua ≥ 0).
  - RLS igual que `produccion` (admin todo; encargado solo su galpón).
  - Trigger `fn_audit_trigger` para auditoría.
- **Frontend**: `src/pages/private/ambiente/AmbienteForm.jsx` y `AmbienteList.jsx`, ruta en `App.jsx`, enlace en `Sidebar.jsx`.
- **Offline**: registrar la tabla en `src/lib/outbox.js` / `offlineSync.js` / `db.js`, igual que `produccion`.
- **Hecho cuando**: un encargado registra temp/humedad diaria offline y sincroniza; aparece en auditoría.

### 2. Módulo de detección de anomalías
- **Lógica** `src/lib/anomalias.js` (puerto 1:1 de `Examen-Final-IA/analisis/evaluacion_modelo.py → detectar_anomalias`):
  - Postura y consumo: z-score robusto `z = (x − mediana) / max(1.4826·MAD, piso)` sobre los 14 registros previos; umbral |z| > 3.5 (postura solo caídas). Piso: 1,5 pts de postura; 4 % del consumo.
  - Bajas: cola Poisson `P(X ≥ k | λ = media previa) < 0.001` y `k ≥ 15`.
  - Regla experta: valor < 50 % de la mediana de 30 días → "posible error de registro".
  - Ambiente: temp_max > 32 °C o humedad > 80 % → alerta de estrés calórico.
  - Reiniciar ventana tras huecos > 7 días.
  - **CUSUM/EWMA** sobre postura y bajas para deterioros lentos: el prototipo NO detectó el estrés calórico simulado de G2 (10–16 ago) porque fue gradual y las bajas (7–11/día) no llegaron al mínimo de 15.
- **Persistencia**: tabla `anomalias(id, galpon_id, fecha, variable, valor, esperado, estadistico, severidad, estado ∈ {pendiente, confirmada, descartada}, comentario, revisado_por, created_at)` `UNIQUE(galpon_id, fecha, variable)`.
  - Cálculo: función SQL `fn_detectar_anomalias(galpon_id, fecha)` llamada por trigger AFTER INSERT en `produccion`/`mortalidad`/`condiciones_ambientales`, **o** cálculo en cliente y upsert (más simple; recomendado para el examen).
- **UI** `src/pages/private/anomalias/Anomalias.jsx`: lista con filtros, gráfico de la serie con el punto marcado, botones **Confirmar / Descartar** (etiqueta del encargado). Badge en `Header.jsx` con pendientes.
- **Métricas**: tarjeta con precisión = confirmadas / (confirmadas + descartadas). Esto da la evaluación real que pide la rúbrica.
- **Hecho cuando**: al registrar 40 bajas en un galpón con media 2,5 aparece alerta; los eventos de `datos_simulados/eventos_simulados.json` (G3 20–25 jul, G2 10–16 ago, G1 3–6 nov) se detectan.

### 3. Sistema basado en conocimiento (SBC) de diagnóstico
- **Base de conocimiento** (migración): tablas `signos_clinicos(codigo, nombre)` y `reglas_conocimiento(id, nombre, condiciones jsonb, conclusion, recomendacion, certeza numeric 0..1, fuente text, activa bool)`.
  - Semilla mínima de 10–15 reglas, por ejemplo:
    - SI estornudos ∧ estertores ∧ caída postura > 5 pts → "Sospecha enfermedad respiratoria (Bronquitis/Newcastle)", certeza 0,7 → "Aislar, consultar veterinario, revisar plan vacunal".
    - SI temp_max > 32 ∧ jadeo ∧ ↓consumo → "Estrés calórico", 0,8 → "Ventilación, agua fresca, electrolitos".
    - SI diarrea ∧ ↑bajas ∧ ↓consumo → "Sospecha coccidiosis/enteritis", 0,6.
    - SI huevos fárfara/deformes ∧ ↓postura → "Bronquitis infecciosa / deficiencia de calcio", 0,5.
    - SI bajas súbitas ∧ sin signos ∧ causa depredador → "Revisar bioseguridad perimetral", 0,6.
  - Campo `fuente` (manual técnico / veterinario) → trazabilidad que pide la rúbrica.
- **Captura de hechos**: en `MortalidadForm.jsx` (y opcional en un formulario "Inspección") checkboxes de signos clínicos → columna `signos text[]` en `mortalidad`.
- **Motor de inferencia** `src/lib/sbc.js`: encadenamiento hacia adelante; hechos = signos + variables derivadas (variación de postura 7 d, consumo, bajas, temp/humedad, anomalías activas). Combina certezas tipo MYCIN `CF = CF1 + CF2·(1 − CF1)`. Devuelve `{conclusion, certeza, reglas_disparadas, explicacion}`.
- **UI**: panel "Diagnóstico asistido" en `GalponDetalle.jsx` y en `GemeloDigital.jsx` con la **explicación** ("Se activó R3 porque: temp_max 34 °C > 32, consumo −9 %") y aviso "no sustituye al veterinario".
- **Admin**: CRUD de reglas en `Configuracion.jsx` (solo admin).
- **Hecho cuando**: con los datos de G2 10–16 ago el SBC concluye "estrés calórico" con explicación.

### 4. Predicción de mortalidad
- `src/lib/prediccionMortalidad.js`: regresión de Poisson (GLM log-link, ajuste por IRLS en JS, ~40 líneas) sobre ventana 60 días con variables: tendencia (día), bajas media 7 d, % postura, consumo/ave, temp_max, humedad (cuando existan).
  - Alternativa simple si no hay tiempo: media móvil exponencial + intervalo Poisson (λ ± 2√λ).
- Salida: bajas esperadas próximos 7/14 días + intervalo + probabilidad de superar el umbral de configuración.
- **Evaluación** en `Examen-Final-IA/analisis/evaluacion_modelo.py`: misma validación rolling-origin contra línea base (media 7 d); reportar MAE y deviance.
- UI: pestaña "Mortalidad" en `Predicciones.jsx` (reutiliza el gráfico actual).
- **Hecho cuando**: la pestaña muestra predicción + intervalo y el script reporta métricas vs. línea base.

### 5. Chatbot conectado al SBC y anomalías
- `supabase/functions/chat-avicola/index.ts`: al construir el contexto, añadir las últimas 10 anomalías (pendientes/confirmadas), los diagnósticos SBC vigentes por galpón y la predicción de mortalidad.
- Instrucción de sistema: citar la regla/estadístico que respalda cada afirmación; disclaimer veterinario; no inventar datos.
- **Hecho cuando**: "¿qué pasó en el galpón 2 en agosto?" responde con la anomalía y el diagnóstico de estrés calórico.

### 6. Validaciones en formularios (prevención de errores)
- En `ProduccionForm.jsx` y `Alimentacion`/consumo: antes de guardar, aplicar la regla experta (< 50 % de la mediana o z > 3.5) y pedir confirmación ("El consumo de 10 kg es 90 % menor al habitual. ¿Es correcto?").
- Corrige la causa de los errores reales encontrados (G1 15-nov consumo 10 kg; G2 17-nov postura 33 %).

### 7. Coherencia y documentación
- `usePrediccion.js`: la regresión usa 60 días, la gráfica muestra 30 → rotular "ajuste con 60 días, se muestran 30" o unificar.
- Página "Acerca de la IA" (o sección en `Reportes.jsx`) con técnicas, variables, métricas y limitaciones — sirve para la sustentación.
- Corregir en BD los 2 registros erróneos de noviembre una vez confirmados por los encargados.

## Esfuerzo estimado

| Ítem | Esfuerzo | Prioridad examen |
|---|---|---|
| 1 Ambiente | 0,5 día | Alta (alimenta 2–4) |
| 2 Anomalías | 1 día | **Crítica** |
| 3 SBC | 1–1,5 días | **Crítica** |
| 4 Pred. mortalidad | 0,5–1 día | Alta |
| 5 Chatbot | 0,25 día | Media |
| 6 Validaciones | 0,25 día | Media |
| 7 Coherencia | 0,25 día | Baja |

---

## Prompt para Claude Code (copiar y pegar en una sesión abierta en `sistema-avicola-mc`)

```text
Contexto: este repo es SIAMC (React 19 + Vite PWA + Supabase; tablas produccion, mortalidad,
tratamientos, galpones, lotes, insumos, movimientos_insumos, auditoria; Edge Function chat-avicola
con Groq). Mi propuesta del Parcial I de IA prometió: detección de anomalías, sistema basado en
conocimiento (SBC), predicción de mortalidad y chatbot. Hoy solo existen predicción de producción
(src/hooks/usePrediccion.js, src/lib/estadistica.js), Gemelo Digital (src/lib/healthScore.js),
alertas por umbral fijo (src/hooks/useAlertasUmbrales.js) y el chatbot.

Implementa por fases. Al terminar cada fase: corre `npm run lint` y `npm run build`, muéstrame
el resumen de cambios y espera mi OK antes de la siguiente. No hagas commit ni push sin pedírmelo.
No apliques migraciones a la BD remota sin mostrarme el SQL primero.
Sigue el estilo existente (componentes en src/components/ui, hooks con TanStack Query,
useOfflineQuery/outbox para escrituras offline, RLS por rol admin/encargado, fn_audit_trigger).

FASE 1 — Condiciones ambientales
- Migración supabase/migrations/<fecha>_condiciones_ambientales.sql: tabla
  condiciones_ambientales(id uuid pk default gen_random_uuid(), fecha date not null,
  galpon_id uuid fk galpones, temp_min numeric, temp_max numeric, humedad_pct numeric,
  agua_litros numeric, observaciones text, registrado_por uuid fk perfiles, created_at, updated_at),
  UNIQUE(fecha, galpon_id), CHECKs de rango físico, RLS calcada de produccion, trigger de auditoría.
- AmbienteForm.jsx / AmbienteList.jsx en src/pages/private/ambiente, ruta y enlace en Sidebar.
- Soporte offline igual que produccion (outbox/offlineSync/db).

FASE 2 — Detección de anomalías
- src/lib/anomalias.js con funciones puras y tests (vitest si existe, si no un script node):
  * zRobusto(serie, i): mediana y MAD (×1.4826) de los 14 registros previos sin cruzar huecos
    > 7 días; piso MAD = 1.5 pts (postura) o 4 % de la mediana (consumo); alerta si z < -3.5
    en postura o |z| > 3.5 en consumo; requiere ≥ 7 previos.
  * colaPoisson(k, lambda): P(X ≥ k); alerta de bajas si p < 0.001 y k ≥ 15 (λ = media previa, mín 1).
  * reglaErrorRegistro: valor < 50 % de la mediana de los 30 previos (≥ 7) → "posible error de registro".
  * reglaAmbiente: temp_max > 32 °C o humedad > 80 %.
- Migración tabla anomalias(id, galpon_id, fecha, variable, valor, esperado, estadistico,
  severidad, estado check in ('pendiente','confirmada','descartada') default 'pendiente',
  comentario, revisado_por, created_at), UNIQUE(galpon_id, fecha, variable), RLS por galpón.
- Hook useAnomalias: tras guardar producción/mortalidad/ambiente, recalcula para ese galpón y
  fecha y hace upsert. Botón admin "Recalcular histórico".
- Página src/pages/private/anomalias/Anomalias.jsx: tabla filtrable, mini-gráfico (recharts) de
  la serie con el punto marcado, botones Confirmar/Descartar con comentario, tarjeta de
  precisión = confirmadas/(confirmadas+descartadas). Badge de pendientes en Header.
- Criterio: con los datos actuales se detectan G3 20–25 jul (respiratorio), G2 10–16 ago
  (calor) y G1 3–6 nov (brote).

FASE 3 — Sistema basado en conocimiento
- Migración: signos_clinicos(codigo pk, nombre) con semilla (estornudos, estertores, jadeo,
  diarrea, plumas_erizadas, decaimiento, cresta_palida, huevo_deforme, cojera, inflamacion_ojos);
  reglas_conocimiento(id, codigo, nombre, condiciones jsonb, conclusion, recomendacion,
  certeza numeric check 0..1, fuente text, activa bool default true); columna mortalidad.signos text[].
  Semilla de 10–15 reglas (respiratoria, estrés calórico, coccidiosis/enteritis, bronquitis
  infecciosa/calcio, depredador/bioseguridad, deshidratación por agua baja, sobrecarga de
  ocupación, etc.), cada una con fuente.
- Formato de condiciones jsonb: [{ "hecho": "temp_max", "op": ">", "valor": 32 },
  { "hecho": "signo", "op": "in", "valor": "jadeo" }, { "hecho": "delta_postura_7d", "op": "<", "valor": -5 }].
- src/lib/sbc.js: construirHechos(galpon, fecha) (signos últimos 3 días, delta postura 7 d,
  delta consumo/ave 7 d, bajas vs media, temp/humedad, anomalías activas) e inferir(hechos, reglas)
  por encadenamiento hacia adelante; combina certezas CF = CF1 + CF2(1 − CF1) para la misma
  conclusión; devuelve conclusiones ordenadas con reglas disparadas y explicación legible.
- Checkboxes de signos en MortalidadForm.jsx. Panel "Diagnóstico asistido" en GalponDetalle.jsx
  y GemeloDigital.jsx con explicación y aviso "no sustituye el criterio veterinario".
- CRUD de reglas en Configuracion.jsx solo para admin.
- Criterio: para G2 entre 10 y 16 ago concluye "estrés calórico" mostrando las condiciones cumplidas.

FASE 4 — Predicción de mortalidad
- src/lib/prediccionMortalidad.js: regresión de Poisson (log-link, IRLS, regularización L2
  pequeña) sobre 60 días con variables: día, bajas media 7 d, % postura, consumo/ave y, si hay,
  temp_max y humedad. Predice 7 y 14 días con intervalo (cuantiles Poisson) y P(superar umbral
  de config). Fallback: media móvil exponencial si < 14 puntos.
- Pestaña "Mortalidad" en src/pages/private/predicciones/Predicciones.jsx.
- Corrige la incoherencia de usePrediccion.js (ajuste con 60 días, gráfico de 30): rotúlalo.

FASE 5 — Chatbot
- supabase/functions/chat-avicola/index.ts: añade al contexto anomalías recientes, diagnósticos
  SBC por galpón y predicción de mortalidad. En el system prompt: citar la regla o estadístico
  que respalda cada afirmación, no inventar datos, disclaimer veterinario. No lo despliegues
  sin mi OK.

FASE 6 — Validaciones
- En ProduccionForm.jsx y el registro de consumo, antes de guardar usa reglaErrorRegistro y
  zRobusto para pedir confirmación ("El valor X es N % menor al habitual (mediana M). ¿Es correcto?").

Al final: lista de archivos tocados, migraciones nuevas y cómo probar cada fase manualmente.
```

## Datos simulados ya cargados (para que las gráficas y el detector tengan señal)
- Producción diaria completa 15-may → 1-dic-2026 para G1 (Marian), G2 (Carlos), G3 (Alfonso), mortalidad diaria realista (Poisson λ≈2,5), tratamientos y compras semanales de alimento.
- Eventos inyectados (verdad de terreno para evaluar el detector): `datos_simulados/eventos_simulados.json`.
- Reversión total: `datos_simulados/rollback_simulado.sql`.
