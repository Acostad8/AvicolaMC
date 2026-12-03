-- ================================================================
-- Migración: tabla anomalias (detección estadística + reglas)
-- Fecha: 2026-12-02
-- Objetivo: persistir anomalías detectadas en producción, mortalidad
--           y ambiente; permitir validación encargado (confirmar/descartar).
-- ----------------------------------------------------------------
-- Cálculo: cliente JS (src/lib/anomalias.js) — upsert idempotente.
-- Un registro por (galpon_id, fecha, variable).
-- ================================================================

CREATE TABLE IF NOT EXISTS public.anomalias (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  galpon_id     UUID        NOT NULL REFERENCES public.galpones(id) ON DELETE CASCADE,
  fecha         DATE        NOT NULL,
  variable      TEXT        NOT NULL,
  valor         NUMERIC,
  esperado      NUMERIC,
  estadistico   TEXT,
  descripcion   TEXT,
  severidad     TEXT        NOT NULL DEFAULT 'media'
                CHECK (severidad IN ('baja', 'media', 'alta')),
  estado        TEXT        NOT NULL DEFAULT 'pendiente'
                CHECK (estado IN ('pendiente', 'confirmada', 'descartada')),
  comentario    TEXT,
  revisado_por  UUID        REFERENCES public.perfiles(id),
  revisado_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT anomalias_galpon_fecha_variable_key UNIQUE (galpon_id, fecha, variable)
);

CREATE INDEX IF NOT EXISTS anomalias_fecha_idx        ON public.anomalias (fecha DESC);
CREATE INDEX IF NOT EXISTS anomalias_galpon_fecha_idx ON public.anomalias (galpon_id, fecha DESC);
CREATE INDEX IF NOT EXISTS anomalias_estado_idx       ON public.anomalias (estado);
CREATE INDEX IF NOT EXISTS anomalias_severidad_idx    ON public.anomalias (severidad);

-- Auto-update de updated_at
DROP TRIGGER IF EXISTS anomalias_set_updated_at ON public.anomalias;
CREATE TRIGGER anomalias_set_updated_at
  BEFORE UPDATE ON public.anomalias
  FOR EACH ROW
  EXECUTE FUNCTION extensions.moddatetime(updated_at);

-- ---------------- RLS ----------------
ALTER TABLE public.anomalias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anomalias_admin_all" ON public.anomalias;
CREATE POLICY "anomalias_admin_all"
  ON public.anomalias
  FOR ALL
  TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

DROP POLICY IF EXISTS "anomalias_encargado_select" ON public.anomalias;
CREATE POLICY "anomalias_encargado_select"
  ON public.anomalias
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = anomalias.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "anomalias_encargado_insert" ON public.anomalias;
CREATE POLICY "anomalias_encargado_insert"
  ON public.anomalias
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = anomalias.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "anomalias_encargado_update" ON public.anomalias;
CREATE POLICY "anomalias_encargado_update"
  ON public.anomalias
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = anomalias.galpon_id
        AND g.encargado_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.galpones g
      WHERE g.id = anomalias.galpon_id
        AND g.encargado_id = auth.uid()
    )
  );

-- ---------------- Realtime ----------------
ALTER TABLE public.anomalias REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename  = 'anomalias'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.anomalias;
  END IF;
END $$;
