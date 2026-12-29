import * as XLSX from 'xlsx';
import { ReconciliationReport } from './types';

export type ExportSection =
  | 'resumen'
  | 'detalle'
  | 'intentos'
  | 'eventos'
  | 'inconsistencias'
  | 'duplicados'
  | 'estados_finales'
  | 'por_sede'
  | 'reproducibilidad';

const csvEscape = (value: unknown): string => {
  const str = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
};

const toCsv = (rows: Array<Array<unknown>>): string =>
  rows.map((row) => row.map(csvEscape).join(',')).join('\r\n') + '\r\n';

export function getExportSheets(report: ReconciliationReport): Record<ExportSection, Array<Array<unknown>>> {
  const summary: Array<Array<unknown>> = [
    ['REPORTE DE CONCILIACIÓN DE MENSAJERÍA'],
    ['Generado el', report.generatedAt],
    ['Versión del motor', report.engineVersion],
    ['Checksum SHA-256 de entrada', report.inputChecksumSha256],
    ['Filtros', JSON.stringify(report.filters)],
    ['Conciliado', report.isReconciled ? 'SÍ' : 'NO'],
    [],
    ['INDICADOR', 'VALOR', 'FÓRMULA / DENOMINADOR'],
    ...report.indicators.map((i) => [i.label, i.value, i.formula]),
    [],
    ['PARTICIÓN EXCLUYENTE', 'CANTIDAD'],
    ['Entregados', report.exclusivePartition.delivered],
    ['Fallidos', report.exclusivePartition.failed],
    ['Cancelados', report.exclusivePartition.cancelled],
    ['Sin estado final', report.exclusivePartition.pendingNoFinal],
    ['Inconsistentes', report.exclusivePartition.inconsistent],
    ['Total mensajes únicos', report.exclusivePartition.totalUnique],
    ['Balance (debe ser 0)', report.exclusivePartition.balance],
    ['Identidad', report.exclusivePartition.identity],
    [],
    ['VALIDACIÓN MATEMÁTICA DE CATEGORÍAS EXCLUYENTES'],
    ['Enviados reportados', report.mathematicalCheck.reportedSent],
    ['Entregados reportados', report.mathematicalCheck.reportedDelivered],
    ['Fallidos reportados', report.mathematicalCheck.reportedFailed],
    ['Diferencia (entregados + fallidos − enviados)', report.mathematicalCheck.difference],
    ['Cuadran', report.mathematicalCheck.isExclusive ? 'SÍ' : 'NO'],
    ['Explicación', report.mathematicalCheck.explanation],
  ];

  const detail: Array<Array<unknown>> = [
    ['ID lógico', 'Clave lógica', 'Campaña', 'Teléfono', 'Placa', 'Sede', 'Proveedor',
      'Estado actual', 'Estado final', 'Categoría excluyente', 'Intentos', 'Reintentos',
      'IDs proveedor', 'Primer envío', 'Entregado', 'Motivo fallo', 'Estado proveedor', 'Hallazgos'],
    ...report.details.map((d) => [
      d.id, d.logicalKey, d.campaignId, d.phone, d.plate, d.sedeId, d.provider,
      d.currentStatus, d.finalStatus, d.exclusiveBucket, d.attempts, d.retries,
      d.providerMessageIds, d.firstSentAt, d.deliveredAt, d.failureReason,
      d.providerReportedStatus, d.findings.join('|'),
    ]),
  ];

  const attempts: Array<Array<unknown>> = [
    ['ID lógico', 'Clave lógica', 'ID intento', 'N° intento', 'Proveedor', 'ID proveedor',
      'Estado', 'Sede', 'Enviado', 'Entregado', 'Motivo fallo'],
    ...report.attempts.map((a) => [
      a.logicalId, a.logicalKey, a.attemptId, a.attemptNumber, a.provider, a.providerMessageId,
      a.status, a.sedeId, a.sentAt, a.deliveredAt, a.failureReason,
    ]),
  ];

  const events: Array<Array<unknown>> = [
    ['ID lógico', 'ID intento', 'Origen', 'Estado', 'Fecha', 'ID proveedor', 'Motivo', 'Actor'],
    ...report.events.map((e) => [
      e.logicalId, e.attemptId, e.source, e.status, e.occurredAt,
      e.providerMessageId, e.reason, e.actorId,
    ]),
  ];

  const findings: Array<Array<unknown>> = [
    ['Tipo', 'Severidad', 'ID lógico', 'ID intento', 'ID proveedor', 'Teléfono', 'Sede', 'Descripción', 'Evidencia'],
    ...report.findings.map((f) => [
      f.type, f.severity, f.logicalId, f.attemptId, f.providerMessageId,
      f.phone, f.sedeId, f.description, JSON.stringify(f.evidence),
    ]),
  ];

  const duplicates: Array<Array<unknown>> = [
    ['Tipo', 'Severidad', 'ID lógico', 'ID proveedor', 'Descripción', 'Evidencia'],
    ...report.duplicates.map((f) => [
      f.type, f.severity, f.logicalId, f.providerMessageId, f.description, JSON.stringify(f.evidence),
    ]),
  ];

  const finalStates: Array<Array<unknown>> = [
    ['Estado final', 'Cantidad', 'Porcentaje sobre únicos'],
    ...(['delivered', 'failed', 'cancelled', 'pendingNoFinal', 'inconsistent'] as const).map((bucket) => {
      const count = report.exclusivePartition[bucket];
      return [
        bucket,
        count,
        report.exclusivePartition.totalUnique > 0
          ? Math.round((count / report.exclusivePartition.totalUnique) * 10000) / 100
          : 0,
      ];
    }),
  ];

  const bySede: Array<Array<unknown>> = [
    ['Sede', 'Únicos', 'Intentos', 'Entregados', 'Fallidos', 'Pendientes', 'Inconsistentes', 'Duplicados', 'Diferencias'],
    ...report.bySede.map((s) => [
      s.sedeName, s.uniqueMessages, s.attempts, s.delivered, s.failed,
      s.pending, s.inconsistent, s.duplicates, s.differences,
    ]),
  ];

  const reproducibility: Array<Array<unknown>> = [
    ['REPRODUCIBILIDAD'],
    ['Versión del motor', report.engineVersion],
    ['Checksum SHA-256 de los datos de entrada y filtros', report.inputChecksumSha256],
    ['Filtros aplicados', JSON.stringify(report.filters)],
    ['Fórmulas utilizadas'],
    ...Object.entries(report.formulas).map(([k, v]) => [k, v]),
    ['Instrucción', 'Reimportar los registros cubiertos por los filtros y ejecutar reconcile() con la misma versión del motor; el checksum debe coincidir.'],
  ];

  return {
    resumen: summary,
    detalle: detail,
    intentos: attempts,
    eventos: events,
    inconsistencias: findings,
    duplicados: duplicates,
    estados_finales: finalStates,
    por_sede: bySede,
    reproducibilidad: reproducibility,
  };
}

export function buildReconciliationWorkbook(report: ReconciliationReport): Buffer {
  const sheets = getExportSheets(report);
  const wb = XLSX.utils.book_new();
  const names: Array<[ExportSection, string]> = [
    ['resumen', 'Resumen'],
    ['detalle', 'Detalle_Mensajes'],
    ['intentos', 'Historial_Intentos'],
    ['eventos', 'Historial_Eventos'],
    ['inconsistencias', 'Inconsistencias'],
    ['duplicados', 'Duplicados'],
    ['estados_finales', 'Estados_Finales'],
    ['por_sede', 'Por_Sede'],
    ['reproducibilidad', 'Reproducibilidad'],
  ];
  names.forEach(([key, name]) => {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets[key]), name);
  });
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function buildReconciliationCsv(report: ReconciliationReport, section: ExportSection): string {
  const sheets = getExportSheets(report);
  return '\uFEFF' + toCsv(sheets[section]);
}

export function getCsvBundle(report: ReconciliationReport): Record<ExportSection, string> {
  const sheets = getExportSheets(report);
  return Object.fromEntries(
    Object.entries(sheets).map(([key, rows]) => [key, '\uFEFF' + toCsv(rows)])
  ) as Record<ExportSection, string>;
}
