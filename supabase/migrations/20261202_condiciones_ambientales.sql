-- ================================================================
-- Migración: condiciones ambientales por galpón
-- Fecha: 2026-12-02
-- Objetivo: base para detección de anomalías (estrés calórico),
--           SBC (regla de calor + agua) y predicción de mortalidad.
-- ----------------------------------------------------------------
-- Variables: temperatura mínima/máxima, humedad, consumo de agua.
-- Un registro por día por galpón (UNIQUE(fecha, galpon_id)).
-- RLS calcada de produccion: admin todo; encargado solo su galpón.
-- Incluye columnas offline (updated_at, client_id, deleted_at) y
-- trigger de auditoría global.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.condiciones_ambientales (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha           DATE        NOT NULL,
  galpon_id       UUID        NOT NULL REFERENCES public.galpones(id) ON DELETE CASCADE,
  temp_min        NUMERIC,
  temp_max        NUMERIC,
  humedad_pct     NUMERIC,
  agua_litros     NUMERIC,
  observaciones   TEXT,
  registrado_por  UUID        REFERENCES public.perfiles(id),
  client_id       UUID,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT condiciones_ambientales_fecha_galpon_key UNIQUE (fecha, galpon_id),
  CONSTRAINT condiciones_ambientales_temp_min_range   CHECK (temp_min    IS NULL OR temp_min    BETWEEN -5 AND 50),
  CONSTRAINT condiciones_ambientales_temp_max_range   CHECK (temp_max    IS NULL OR temp_max    BETWEEN -5 AND 50),
  CONSTRAINT condiciones_ambientales_humedad_range    CHECK (humedad_pct IS NULL OR humedad_pct BETWEEN 0 AND 100),
  CONSTRAINT condiciones_ambientales_agua_positivo    CHECK (agua_litros IS NULL OR agua_litros >= 0),
  CONSTRAINT condiciones_ambientales_temp_rango       CHECK (temp_min IS NULL OR temp_max IS NULL OR temp_min <= temp_max)
);

CREATE UNIQUE INDEX IF NOT EXISTS condiciones_ambientales_client_id_key
  ON public.condiciones_ambientales (client_id) WHERE client_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS condiciones_ambientales_fecha_idx
  ON public.condiciones_ambientales (fecha);

CREATE INDEX IF NOT EXISTS condiciones_ambientales_galpon_fecha_idx
  ON public.condiciones_ambientales (galpon_id, fecha DESC);

CREATE INDEX IF NOT EXISTS condiciones_ambientales_updated_at_idx
  ON public.condiciones_ambientales (updated_at);

-- Auto-update de updated_at (delta sync)
DROP TRIGGER IF EXISTS condiciones_ambientales_set_updated_at ON public.condiciones_ambientales;
CREATE TRIGGER condiciones_ambientales_set_updated_at
  BEFORE UPDATE ON public.condiciones_ambientales
  FOR EACH ROW
  EXECUTE FUNCTION extensions.moddatetime(updated_at);

-- Auditoría global (reutiliza fn_audit_trigger)
DROP TRIGGER IF EXISTS trg_audit_condiciones_ambientales ON public.condiciones_ambientales;
CREATE TRIGGER trg_audit_condiciones_ambientales
  AFTER INSERT OR UPDATE OR DELETE ON public.condiciones_ambientales
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

-- ---------------- RLS ----------------
ALTER TABLE public.condiciones_ambientales ENABLE ROW LEVEL SECURITY;

-- Admin: todo
DROP POLICY IF EXISTS "condiciones_ambientales_admin_all" ON public.condiciones_ambientales;
CREATE POLICY "condiciones_ambientales_admin_all"
  ON public.condiciones_ambientales
  FOR ALL
  TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

-- Encargado: SELECT solo galpones a su cargo
DROP POLICY IF EXISTS "condiciones_ambientales_encargado_select" ON public.condiciones_ambientales;
CREATE POLICY "condiciones_ambientales_encargado_select"
  ON public.condiciones_ambientales
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = condiciones_ambientales.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

-- Encargado: INSERT solo para sus galpones (registrado_por = auth.uid())
DROP POLICY IF EXISTS "condiciones_ambientales_encargado_insert" ON public.condiciones_ambientales;
CREATE POLICY "condiciones_ambientales_encargado_insert"
  ON public.condiciones_ambientales
  FOR INSERT
  TO authenticated
  WITH CHECK (
    registrado_por = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = condiciones_ambientales.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

-- Encargado: UPDATE solo para sus galpones
DROP POLICY IF EXISTS "condiciones_ambientales_encargado_update" ON public.condiciones_ambientales;
CREATE POLICY "condiciones_ambientales_encargado_update"
  ON public.condiciones_ambientales
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = condiciones_ambientales.galpon_id
        AND g.encargado_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = condiciones_ambientales.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

-- ---------------- Realtime ----------------
ALTER TABLE public.condiciones_ambientales REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename  = 'condiciones_ambientales'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.condiciones_ambientales;
  END IF;
END $$;
