-- Restricción 1:1 estricto entre galpón y encargado.
-- Un galpón solo puede tener un encargado (ya es FK simple).
-- Un encargado solo puede estar asignado a un galpón a la vez.
-- Se usa índice único parcial para permitir múltiples galpones sin encargado (NULL).
CREATE UNIQUE INDEX IF NOT EXISTS idx_galpones_encargado_unique
  ON public.galpones (encargado_id)
  WHERE encargado_id IS NOT NULL;
