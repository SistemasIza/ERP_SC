-- Migration: Agregar campo de placa a contactos
-- ==================================================

-- No se requiere cambiar la estructura de la tabla, ya que custom_attributes es JSONB
-- Solo necesitamos documentar que el campo placa se almacenará en custom_attributes

-- El campo placa se guardará dentro del JSONB custom_attributes como:
-- {
--   "plate": "ABC123"
-- }

-- No se requiere reversión específica para esta migración, ya que solo documenta el uso de un campo existente
