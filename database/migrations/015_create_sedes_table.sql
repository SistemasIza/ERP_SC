-- Migration: Crear tabla de sedes
-- ==================================================

-- Crear la tabla de sedes
CREATE TABLE IF NOT EXISTS sedes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  code VARCHAR(50),
  address TEXT,
  phone VARCHAR(50),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Crear índices
CREATE INDEX IF NOT EXISTS idx_sedes_name ON sedes(name);
CREATE INDEX IF NOT EXISTS idx_sedes_code ON sedes(code);

-- Comentarios de la tabla
COMMENT ON TABLE sedes IS 'Tabla para almacenar las sedes o locales de la empresa';
COMMENT ON COLUMN sedes.id IS 'Identificador único de la sede';
COMMENT ON COLUMN sedes.name IS 'Nombre de la sede';
COMMENT ON COLUMN sedes.code IS 'Código de identificación de la sede';
COMMENT ON COLUMN sedes.address IS 'Dirección completa de la sede';
COMMENT ON COLUMN sedes.phone IS 'Teléfono de contacto de la sede';
COMMENT ON COLUMN sedes.created_at IS 'Fecha de creación del registro';
COMMENT ON COLUMN sedes.updated_at IS 'Fecha de última actualización del registro';

-- Crear trigger para actualizar updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_sedes_updated_at 
  BEFORE UPDATE ON sedes 
  FOR EACH ROW 
  EXECUTE FUNCTION update_updated_at_column();
