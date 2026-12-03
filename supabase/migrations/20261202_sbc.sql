-- ================================================================
-- Migración: Sistema Basado en Conocimiento (SBC)
-- Fecha: 2026-12-02
-- Objetivo: base de conocimiento explícita (signos clínicos +
--           reglas de producción) para diagnóstico asistido.
-- ----------------------------------------------------------------
-- Tablas:
--   signos_clinicos        — catálogo de síntomas observables
--   reglas_conocimiento    — condiciones jsonb + conclusión + CF
--   mortalidad.signos      — array de códigos registrados por el encargado
-- ================================================================

-- ---------------- signos_clinicos ----------------
CREATE TABLE IF NOT EXISTS public.signos_clinicos (
  codigo      TEXT        PRIMARY KEY,
  nombre      TEXT        NOT NULL,
  descripcion TEXT,
  activo      BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.signos_clinicos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signos_clinicos_read_all" ON public.signos_clinicos;
CREATE POLICY "signos_clinicos_read_all"
  ON public.signos_clinicos FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "signos_clinicos_admin_write" ON public.signos_clinicos;
CREATE POLICY "signos_clinicos_admin_write"
  ON public.signos_clinicos FOR ALL TO authenticated
  USING (is_admin()) WITH CHECK (is_admin());

INSERT INTO public.signos_clinicos (codigo, nombre, descripcion) VALUES
  ('estornudos',         'Estornudos',             'Estornudos frecuentes, secreción nasal'),
  ('estertores',         'Estertores respiratorios','Sonidos anormales al respirar'),
  ('jadeo',              'Jadeo',                  'Respiración abierta por calor'),
  ('diarrea',            'Diarrea',                'Heces líquidas, a veces con sangre o moco'),
  ('plumas_erizadas',    'Plumas erizadas',        'Aspecto desaliñado, aves ahuecadas'),
  ('decaimiento',        'Decaimiento',            'Aves inactivas, somnolientas'),
  ('cresta_palida',      'Cresta pálida',          'Cresta y barbillas descoloridas'),
  ('huevo_deforme',      'Huevos deformes',        'Cáscara rugosa, en fárfara o deforme'),
  ('cojera',             'Cojera',                 'Dificultad al caminar o apoyar una pata'),
  ('inflamacion_ojos',   'Inflamación ocular',     'Ojos hinchados, lagrimeo'),
  ('consumo_bajo',       'Consumo bajo',           'Menos alimento consumido vs. habitual'),
  ('agua_baja',          'Consumo agua bajo',      'Menos agua consumida vs. habitual'),
  ('canibalismo',        'Canibalismo / picoteo',  'Agresión entre aves, heridas'),
  ('mortalidad_subita',  'Mortalidad súbita',      'Bajas abruptas sin signos previos')
ON CONFLICT (codigo) DO NOTHING;


-- ---------------- reglas_conocimiento ----------------
CREATE TABLE IF NOT EXISTS public.reglas_conocimiento (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo        TEXT        NOT NULL UNIQUE,
  nombre        TEXT        NOT NULL,
  condiciones   JSONB       NOT NULL,
  conclusion    TEXT        NOT NULL,
  recomendacion TEXT,
  certeza       NUMERIC     NOT NULL DEFAULT 0.6 CHECK (certeza BETWEEN 0 AND 1),
  fuente        TEXT,
  activa        BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS reglas_conocimiento_activa_idx ON public.reglas_conocimiento (activa);

DROP TRIGGER IF EXISTS reglas_conocimiento_set_updated_at ON public.reglas_conocimiento;
CREATE TRIGGER reglas_conocimiento_set_updated_at
  BEFORE UPDATE ON public.reglas_conocimiento
  FOR EACH ROW EXECUTE FUNCTION extensions.moddatetime(updated_at);

-- Auditoría global
DROP TRIGGER IF EXISTS trg_audit_reglas_conocimiento ON public.reglas_conocimiento;
CREATE TRIGGER trg_audit_reglas_conocimiento
  AFTER INSERT OR UPDATE OR DELETE ON public.reglas_conocimiento
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

ALTER TABLE public.reglas_conocimiento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reglas_conocimiento_read_all" ON public.reglas_conocimiento;
CREATE POLICY "reglas_conocimiento_read_all"
  ON public.reglas_conocimiento FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "reglas_conocimiento_admin_write" ON public.reglas_conocimiento;
CREATE POLICY "reglas_conocimiento_admin_write"
  ON public.reglas_conocimiento FOR ALL TO authenticated
  USING (is_admin()) WITH CHECK (is_admin());

-- ---------------- mortalidad.signos ----------------
ALTER TABLE public.mortalidad
  ADD COLUMN IF NOT EXISTS signos TEXT[] DEFAULT '{}';

-- ---------------- Semilla de reglas ----------------
-- Formato condiciones: array de { hecho, op, valor }.
-- Operadores soportados en el motor JS: '>', '>=', '<', '<=', '=', '!=', 'in', 'not_in'.
-- Hechos: cualquier campo de "hechos" construido por src/lib/sbc.js
--   (signos: código del signo; delta_postura_7d; delta_consumo_7d; bajas_vs_media;
--    temp_max; humedad_pct; postura_pct; consumo_ave; anomalia_variable).
INSERT INTO public.reglas_conocimiento (codigo, nombre, condiciones, conclusion, recomendacion, certeza, fuente) VALUES
  ('R01_respiratoria',
   'Sospecha de enfermedad respiratoria',
   '[{"hecho":"signo","op":"in","valor":"estornudos"},{"hecho":"signo","op":"in","valor":"estertores"},{"hecho":"delta_postura_7d","op":"<","valor":-5}]'::jsonb,
   'Sospecha de bronquitis infecciosa o Newcastle',
   'Aislar aves afectadas, consultar al veterinario, revisar el plan de vacunación y bioseguridad.',
   0.70, 'Manual avícola / veterinario'),

  ('R02_calor',
   'Estrés calórico',
   '[{"hecho":"temp_max","op":">","valor":32},{"hecho":"signo","op":"in","valor":"jadeo"}]'::jsonb,
   'Estrés calórico (temp_max > 32 °C y jadeo)',
   'Aumentar ventilación, agua fresca permanente, electrolitos y sombra. Evitar manipulación en las horas de más calor.',
   0.85, 'Manual técnico'),

  ('R03_calor_consumo',
   'Estrés calórico con caída de consumo',
   '[{"hecho":"temp_max","op":">","valor":32},{"hecho":"delta_consumo_7d","op":"<","valor":-10}]'::jsonb,
   'Estrés calórico confirmado por caída de consumo',
   'Ajustar el pico de alimentación a horas frescas, revisar la ventilación y la densidad del galpón.',
   0.80, 'Manual técnico'),

  ('R04_coccidiosis',
   'Sospecha de coccidiosis o enteritis',
   '[{"hecho":"signo","op":"in","valor":"diarrea"},{"hecho":"bajas_vs_media","op":">","valor":2},{"hecho":"delta_consumo_7d","op":"<","valor":-5}]'::jsonb,
   'Sospecha de coccidiosis o enteritis bacteriana',
   'Revisar heces para confirmar, hidratar con electrolitos, iniciar tratamiento específico con autorización veterinaria.',
   0.65, 'Manual avícola'),

  ('R05_bronquitis_calcio',
   'Problema de cáscara',
   '[{"hecho":"signo","op":"in","valor":"huevo_deforme"},{"hecho":"delta_postura_7d","op":"<","valor":-3}]'::jsonb,
   'Bronquitis infecciosa o deficiencia de calcio',
   'Revisar niveles de calcio y vitamina D₃ en el alimento; descartar bronquitis por análisis veterinario.',
   0.55, 'Manual avícola'),

  ('R06_depredador',
   'Riesgo de depredador o bioseguridad',
   '[{"hecho":"bajas_vs_media","op":">","valor":4},{"hecho":"sin_signos","op":"=","valor":true}]'::jsonb,
   'Mortalidad súbita sin signos: revisar bioseguridad perimetral',
   'Revisar mallas, puertas y trampas. Verificar huellas o entradas. Reportar al administrador.',
   0.60, 'Manual de bioseguridad'),

  ('R07_deshidratacion',
   'Deshidratación por agua baja',
   '[{"hecho":"signo","op":"in","valor":"agua_baja"},{"hecho":"temp_max","op":">","valor":28}]'::jsonb,
   'Riesgo de deshidratación',
   'Verificar bebederos, presión y temperatura del agua. Revisar flujo de agua por ave.',
   0.75, 'Manual técnico'),

  ('R08_canibalismo',
   'Problema de manejo o densidad',
   '[{"hecho":"signo","op":"in","valor":"canibalismo"}]'::jsonb,
   'Canibalismo: densidad, luz o déficit nutricional',
   'Revisar densidad, intensidad lumínica (bajar a 5–10 lux), proteína y sal en el alimento. Separar aves agredidas.',
   0.65, 'Manual técnico'),

  ('R09_decaimiento_general',
   'Problema sanitario general',
   '[{"hecho":"signo","op":"in","valor":"decaimiento"},{"hecho":"signo","op":"in","valor":"plumas_erizadas"},{"hecho":"delta_postura_7d","op":"<","valor":-4}]'::jsonb,
   'Problema sanitario general — descartar coriza, micoplasma, salmonelosis',
   'Enviar muestras de aves muertas al laboratorio. Aislar galpón, reforzar bioseguridad.',
   0.55, 'Manual avícola'),

  ('R10_cresta_palida',
   'Posible anemia o parasitismo',
   '[{"hecho":"signo","op":"in","valor":"cresta_palida"},{"hecho":"signo","op":"in","valor":"decaimiento"}]'::jsonb,
   'Posible anemia infecciosa o parasitismo',
   'Revisar presencia de piojos y ácaros. Chequear hematocrito si es posible. Consultar al veterinario.',
   0.50, 'Manual veterinario'),

  ('R11_ojos_coriza',
   'Sospecha de coriza infecciosa',
   '[{"hecho":"signo","op":"in","valor":"inflamacion_ojos"},{"hecho":"signo","op":"in","valor":"estornudos"}]'::jsonb,
   'Sospecha de coriza infecciosa (Avibacterium)',
   'Aislar aves, tratamiento antibiótico bajo supervisión veterinaria, desinfectar galpón.',
   0.70, 'Manual veterinario'),

  ('R12_cojera',
   'Problema locomotor',
   '[{"hecho":"signo","op":"in","valor":"cojera"}]'::jsonb,
   'Problema locomotor (podo-dermatitis, lesión, deficiencia)',
   'Revisar cama (humedad), revisar nutrición (calcio, vitamina D). Si varias aves: descartar artritis viral.',
   0.55, 'Manual avícola'),

  ('R13_humedad_alta_respiratorio',
   'Ambiente húmedo + respiratorio',
   '[{"hecho":"humedad_pct","op":">","valor":80},{"hecho":"signo","op":"in","valor":"estornudos"}]'::jsonb,
   'Humedad alta favorece enfermedad respiratoria',
   'Aumentar ventilación, revisar cama (cambiar si está húmeda), descartar bronquitis.',
   0.60, 'Manual técnico'),

  ('R14_postura_baja_sin_signos',
   'Caída de postura sin signos clínicos',
   '[{"hecho":"delta_postura_7d","op":"<","valor":-10},{"hecho":"sin_signos","op":"=","valor":true}]'::jsonb,
   'Caída de postura — descartar error de registro o estrés no visible',
   'Revisar registros de los días anteriores, iluminación, fotoperíodo y densidad. Confirmar contador de huevos.',
   0.45, 'Experiencia operativa')
ON CONFLICT (codigo) DO NOTHING;
