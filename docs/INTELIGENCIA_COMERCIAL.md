# Inteligencia Comercial y Conciliación de Mensajería

Módulo empresarial integrado en el CRM (`/intelligence`, API `/api/intelligence`) para conciliar mensajería, controlar cupones y ventas, y reportar resultados comerciales con trazabilidad reproducible desde el mensaje enviado hasta la venta final.

**Principio rector:** no se inventan datos ni se estiman silenciosamente. Ante información ausente se devuelve `null` / «no disponible». Las cifras con cupón **nunca** se presentan como ventas incrementales sin grupo de control verificable.

---

## 1. Arquitectura y esquema

La migración aditiva y reversible es `database/migrations/013_intelligence_comercial.sql` (reversión: `013_intelligence_comercial_down.sql`). Reutiliza las tablas existentes (`campaigns`, `contacts`, `sedes`, `messages`, `reminder_contacts`, `campaign_contacts`, `crm_coupons`, `sales_operations`) y añade tablas `ci_*`:

| Tabla | Función |
| --- | --- |
| `ci_message_logicals` | Mensaje lógico único (clave `logical_key`, campaña, cliente, placa, sede, teléfono, proveedor, estado actual/final). |
| `ci_message_attempts` | Cada intento de envío/reintento, con `attempt_number`, `provider_message_id` y estado. |
| `ci_message_events` | Historial inmutable de eventos (CRM, webhook, proveedor) con fecha, estado y motivo. |
| `ci_provider_message_reports` | Filas importadas del informe del proveedor, ligadas a `ci_import_batches`. |
| `ci_reconciliation_runs` / `ci_reconciliation_findings` | Corridas reproducibles (`input_checksum_sha256`, `filters`, `engine_version`, `exclusive_partition`) y hallazgos. |
| `ci_promotional_campaigns` | Metadatos comerciales de campañas (presupuesto, reglas de cupón por placa, sedes participantes). |
| `ci_coupon_events` / `ci_coupon_redemptions` | Historial de estados de cupón y canjes vinculados a `sales_operations`. |
| `ci_import_batches` | Lote de importación con nombre de archivo, formato, sistema de origen, filas y checksum SHA-256. |
| `ci_control_group_members` / `ci_incrementality_runs` | Grupos tratado/control y resultados de incrementalidad. |
| `ci_audit_entries` | Auditoría inalterable (activada por trigger) con usuario, fecha, sede, anterior/nuevo, motivo, operación, ID relacionado. |
| `ci_user_sedes` | Asignación de sedes para `supervisor_sede`. |

Incluye índices, restricciones, RLS por `organization_id` y triggers de inmutabilidad de eventos/auditoría.

### Aplicación de la migración

```bash
# Ejemplo con psql / Supabase CLI
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/013_intelligence_comercial.sql
# Reversión (solo si se requiere)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/013_intelligence_comercial_down.sql
```

Mientras la migración no esté aplicada, los endpoints responden `503 MIGRATION_REQUIRED` en lugar de degradar silenciosamente los resultados.

### Compatibilidad con datos previos

Si `ci_message_logicals` está vacío, el repositorio construye mensajes lógicos **solo con registros reales** de `campaign_contacts`, `reminder_contacts` y `messages` (sin estimaciones), etiquetando la fuente en `sources.mensajes`.

---

## 2. Modelo de mensajería y partición excluyente

- **Mensaje lógico:** un envío con identidad propia (`logical_key`, generalmente `wamid:<id_proveedor>` o clave compuesta de campaña/teléfono/registro).
- **Intento:** cada ejecución de envío/reintento de un mensaje lógico. Varios intentos **nunca** suman mensajes únicos.
- **Evento:** hecho inmutable con timestamp, origen y estado; el estado final se deriva de la secuencia de eventos.

Estados: `Pendiente (pending)`, `En cola (queued)`, `Enviado (sent)`, `Entregado (delivered)`, `Leído (read)`, `Fallido (failed)`, `Cancelado (cancelled)`, `Reintentando (retrying)`. `read` implica entrega.

**Identidad excluyente de mensajes únicos:**

```
total_unicos = entregados + fallidos + cancelados + sin_estado_final + inconsistentes
```

`balance` debe ser `0`. Los indicadores `total_duplicates`, `total_retries`, `total_attempts` y los hallazgos son dimensiones auxiliares, **no** categorías de esta partición.

### Validación de cifras reportadas (caso 4905 / 4087 / 1256)

`entregados (4087) + fallidos (1256) = 5343`, frente a `enviados (4905)`: **diferencia = 438**. Por tanto `isExclusive = false` y se emite el hallazgo `NON_EXCLUSIVE_STATES`: las cifras no son categorías excluyentes o hay doble conteo (reintentos, duplicados o estados sobrescritos). La diferencia se reporta y explica; **no** se corrige ni se oculta estimando valores.

### Fórmulas y denominadores expuestos

La respuesta de conciliación y la hoja `Reproducibilidad` incluyen `formulas` y `denominator` por indicador:

| Indicador | Fórmula / denominador |
| --- | --- |
| `total_unique_messages` | `COUNT(DISTINCT logical_key)` tras filtros (denominador base) |
| `total_attempts` | `SUM(intentos por mensaje lógico)` |
| `total_retries` | `total_attempts − COUNT(mensajes con ≥1 intento)` |
| `total_delivered` | `COUNT(estado final IN (delivered, read))` |
| `total_failed` | `COUNT(estado final = failed)` |
| `total_cancelled` | `COUNT(estado final = cancelled)` |
| `total_pending` / `total_without_final_status` | `COUNT(estado final en pending/queued/sent/retrying)` |
| `total_duplicates` | Hallazgos `DUPLICATE_*` + registros lógicos excedentes |
| `total_inconsistent` | Mensajes con hallazgo crítico (estados excluyentes, regresión, divergencia, fechas imposibles) |
| `delivery_rate`, `failure_rate`, `finalization_rate` | `%` sobre `total_unique_messages` |
| `difference_count` | `COUNT(hallazgos de diferencia CRM/proveedor/sede/periodo/excluyencia)` |

Hallazgos detectados: duplicados lógicos y de ID proveedor, mensajes sin confirmación, estados inconsistentes, divergencia CRM/proveedor, mensaje ausente en CRM o proveedor, sede incorrecta, fuera de periodo y categorías no excluyentes.

---

## 3. Cupones, canje y ventas

Estados de cupón: `Generado → Enviado → Entregado → Disponible → Canjeado`, más `Vencido` y `Anulado` (transiciones restringidas en `domain/coupons.ts`). Un cupón es único por `code` y, si la campaña lo define, **máximo un cupón por placa**.

Reglas de canje validadas **antes** de escribir la venta (evita ventas huérfanas):

1. Estado canjeable, no anulado ni vencido, sin canje previo (salvo configuración explícita).
2. Evidencia de entrega (`ci_coupon_events` con `delivered`), salvo excepción autorizada.
3. Sede del canje congruente con la sede del cupón, salvo excepción autorizada.
4. Una sola placa canjeada por campaña, salvo excepción autorizada.
5. Venta real verificable (`sales_operations`), importe original no nulo, pago confirmado y no asociado a otro cupón.
6. Excepciones: solo `super_admin`, `admin`, `gerencia`, `contabilidad`, con justificación ≥10 caracteres, autorizador registrado y auditoría `coupon.redeem_exception`.

Cálculo financiero (sin inventar costos): `importe_final = importe_original − descuento`; `costo_descuento = descuento` salvo valor explícito; `margen_bruto = importe_final − costo_producto` (o `null` si falta `costo_producto`; el descuento ya está reflejado en `importe_final` y no se descuenta dos veces).

---

## 4. Indicadores comerciales e incrementalidad

`domain/metrics.ts` calcula mensajes, cupones, ventas asociadas, descuentos, costos, margen bruto, conversión, ROI, embudo, evolución temporal, resultados por campaña y tabla comparativa por sede. Cada métrica expone `formula`, `numerator`, `denominator` y notas metodológicas. Si falta información de costos o presupuesto, la métrica dependiente devuelve `null`.

**Incrementalidad (Grupo A tratado vs Grupo B control):** DiD sobre importe promedio por cliente comprador en periodo pre y durante, con al menos 5 observaciones por celda, grupos sin traslape, periodos válidos y ventas confirmadas con importe verificable. Se reportan muestra, periodo, metodología y limitaciones (tendencias paralelas, asignación observacional). Cuando falta evidencia se devuelve exactamente:

> `Incrementalidad no disponible: información insuficiente para establecer una estimación verificable`

y `metrics: null`; nunca se presentan las ventas con cupón como incrementales.

---

## 5. Filtros, exportación y reproducibilidad

Filtros disponibles: `from`, `to`, `sedeId`, `campaignId`, `status`, `provider`, `phone`, `plate`, `messageId`.

Cada conciliación guarda `runId` y `input_checksum_sha256` (SHA-256 canónico de los datos de entrada y parámetros). Los endpoints:

- `GET /api/intelligence/reconciliation/export/xlsx` (9 hojas) o `?section=<sección>` para CSV: `resumen`, `detalle`, `intentos`, `eventos`, `inconsistencias`, `duplicados`, `estados_finales`, `por_sede`, `reproducibilidad`.
- `GET /api/intelligence/reconciliation/runs/:id/reproduce` reconstruye la corrida y compara checksum.
- Si se exporta con `?runId=...` y los datos actuales difieren del checksum original, responde `409 CHECKSUM_MISMATCH` en lugar de entregar una versión distinta sin nueva conciliación.

---

## 6. Roles y auditoría

Matriz en `domain/rbac.ts` para `Superadministrador (super_admin)`, `Administrador (admin)`, `Gerencia (gerencia)`, `Comercial (comercial)`, `Contabilidad (contabilidad)`, `Supervisor de sede (supervisor_sede)` y `Auditor (auditor)`, además de roles legacy. `supervisor_sede` queda acotado a `ci_user_sedes` en bootstrap, filtros, exportaciones, cupones y canje.

Toda operación sensible (creación/transición/canje/anulación de cupones, ajustes manuales, importaciones, conciliaciones, exportaciones, cálculo de incrementalidad) registra `ci_audit_entries` con actor, fecha, sede, valor anterior/nuevo, motivo, operación y ID relacionado. Los ajustes manuales requieren permiso `manual_adjustment` y justificación ≥10 caracteres.

---

## 7. Importación de fuentes externas

Cuando no existe integración directa, se importan CSV/Excel (texto o `base64Data`) con nombre de archivo y sistema de origen identificados:

- `POST /api/intelligence/imports/provider-report`: informe del proveedor (`provider_message_id`, `estado`, `telefono`, `fecha`, ...).
- `POST /api/intelligence/imports/sales`: ventas reales (`id_venta`, `cupon`, `sede`, `importe_original`, `descuento`, `importe_final`, `costo_producto`, `fecha`), con deduplicación por `organization_id + dedupe_key`.
- `POST /api/intelligence/imports/control-group`: grupos `treated`/`control` por campaña, resolviendo `contact_id` desde `contacts.phone_number`.

Cada carga crea un `ci_import_batches` con checksum SHA-256 y una entrada de auditoría.

---

## 8. Verificación y pruebas

```bash
cd backend
npx jest src/modules/intelligence --no-coverage                 # dominio + integración HTTP (Supabase en memoria)
$env:LIVE_SUPABASE='1'; npx jest src/modules/intelligence --no-coverage  # + verificación de solo lectura contra Supabase real
npx tsc --noEmit
```

La prueba `live-data.verification.test.ts` (opt-in) concilia los registros reales de `reminder_contacts` y `messages`, verifica la identidad excluyente, la reproducibilidad del checksum y las 9 secciones de exportación, sin escribir en base de datos.

### Pendiente para validación en producción

1. Aplicar `013_intelligence_comercial.sql` en la base de datos objetivo (a la fecha del desarrollo, el esquema en vivo aún no tiene migraciones 011–013).
2. Ejecutar smoke test con una organización real: conciliación (incluido `4905/4087/1256`), importación de proveedor/ventas/control, canje con venta verificable, export y reproducción por `runId`/checksum.
