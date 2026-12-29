import { createHash } from 'crypto';
import {
  DELIVERED_STATUSES,
  ENGINE_VERSION,
  Finding,
  FindingSeverity,
  Indicator,
  LogicalMessage,
  MessageAttempt,
  MessageDetailRow,
  MessageEvent,
  MessageStatus,
  ProviderReportRow,
  ReconciliationFilters,
  ReconciliationInput,
  ReconciliationReport,
  SedeSummary,
  TERMINAL_STATUSES,
} from './types';

const SEVERITY_RANK: Record<FindingSeverity, number> = { info: 0, warning: 1, critical: 2 };

export const normalizePhone = (raw: unknown): string => {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 9 && !digits.startsWith('51')) return `51${digits}`;
  return digits;
};

const asTime = (value?: string | null): number | null => {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
};

const inPeriod = (value: string | null | undefined, from?: string, to?: string): boolean => {
  const t = asTime(value);
  if (t === null) return !from && !to;
  const f = asTime(from);
  const e = asTime(to);
  if (f !== null && t < f) return false;
  if (e !== null && t > e) return false;
  return true;
};

const canonical = (value: unknown): string => JSON.stringify(value, (_k, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.keys(v).sort().reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = (v as Record<string, unknown>)[key];
      return acc;
    }, {});
  }
  return v;
});

export const computeInputChecksum = (input: {
  messages: LogicalMessage[];
  providerRows: ProviderReportRow[];
  filters?: ReconciliationFilters;
}): string => createHash('sha256')
  .update(canonical({
    messages: [...input.messages].sort((a, b) => a.logicalKey.localeCompare(b.logicalKey) || a.id.localeCompare(b.id)),
    providerRows: [...input.providerRows].sort((a, b) =>
      String(a.providerMessageId || a.logicalKey || a.id || '').localeCompare(
        String(b.providerMessageId || b.logicalKey || b.id || '')
      )
    ),
    filters: input.filters || {},
    engineVersion: ENGINE_VERSION,
  }))
  .digest('hex');

const matchProviderRow = (
  row: ProviderReportRow,
  messages: LogicalMessage[]
): LogicalMessage | undefined => {
  if (row.providerMessageId) {
    const byWamid = messages.find((m) =>
      m.attempts.some((a) => a.providerMessageId === row.providerMessageId) ||
      m.events.some((e) => e.providerMessageId === row.providerMessageId)
    );
    if (byWamid) return byWamid;
  }
  if (row.logicalKey) {
    const byKey = messages.find((m) => m.logicalKey === row.logicalKey);
    if (byKey) return byKey;
  }
  const phone = normalizePhone(row.phone);
  if (phone) {
    return messages.find((m) =>
      normalizePhone(m.phone) === phone &&
      (!row.campaignId || m.campaignId === row.campaignId || m.sourceCampaignId === row.campaignId)
    );
  }
  return undefined;
};

/** Valida el supuesto de categorías excluyentes sobre cifras reportadas. */
export function validateExclusiveCounts(reported: { sent: number; delivered: number; failed: number }) {
  const sum = reported.delivered + reported.failed;
  const difference = sum - reported.sent;
  return {
    label: 'Validación de categorías excluyentes: entregados + fallidos vs enviados',
    reportedSent: reported.sent,
    reportedDelivered: reported.delivered,
    reportedFailed: reported.failed,
    difference,
    isExclusive: difference === 0,
    explanation: difference === 0
      ? 'Entregados + Fallidos = Enviados: las categorías cuadran bajo el supuesto de excluyentes.'
      : `Entregados (${reported.delivered}) + Fallidos (${reported.failed}) = ${sum}, pero Enviados = ${reported.sent}. ` +
        `Diferencia de ${Math.abs(difference)}: los indicadores no son categorías excluyentes o existe doble conteo ` +
        `(reintentos, duplicados o estados sobreescritos). No se puede afirmar que "${reported.sent}" sean mensajes únicos.`,
  };
}

export function reconcile(input: ReconciliationInput): ReconciliationReport {
  const filters: ReconciliationFilters = input.filters || {};
  const allProviderRows = input.providerRows || [];
  const allMessages = input.messages;
  const findings: Finding[] = [];

  const matchesFilters = (m: LogicalMessage): boolean => {
    if (filters.sedeId && m.sedeId !== filters.sedeId && m.expectedSedeId !== filters.sedeId) return false;
    if (filters.campaignId && m.campaignId !== filters.campaignId && m.sourceCampaignId !== filters.campaignId) return false;
    if (filters.provider && m.provider !== filters.provider) return false;
    if (filters.phone && !normalizePhone(m.phone).includes(normalizePhone(filters.phone))) return false;
    if (filters.plate && String(m.plate || '').toUpperCase() !== String(filters.plate).toUpperCase()) return false;
    if (filters.messageId) {
      const needle = String(filters.messageId);
      if (m.logicalKey !== needle && m.id !== needle &&
        !m.attempts.some((a) => a.providerMessageId === needle) &&
        !m.events.some((e) => e.providerMessageId === needle)) return false;
    }
    if (filters.status) {
      const statuses = new Set<MessageStatus>([
        ...m.attempts.map((a) => a.status),
        ...m.events.map((e) => e.status),
      ]);
      if (m.currentStatus) statuses.add(m.currentStatus);
      if (m.finalStatus) statuses.add(m.finalStatus);
      if (!statuses.has(filters.status)) return false;
    }
    return true;
  };

  const messages = allMessages.filter((m) => {
    const stamp = m.firstSentAt || m.createdAt;
    const inRange = inPeriod(stamp, filters.from, filters.to) ||
      m.attempts.some((a) => inPeriod(a.sentAt || a.deliveredAt, filters.from, filters.to));
    return inRange && matchesFilters(m);
  });

  const providerRows = allProviderRows.filter((row) => {
    const stamp = row.reportedAt || row.deliveredAt;
    if (filters.from || filters.to) {
      if (!inPeriod(stamp, filters.from, filters.to)) {
        findings.push({
          type: 'OUT_OF_PERIOD',
          severity: 'info',
          providerMessageId: row.providerMessageId || null,
          phone: row.phone || null,
          sedeId: row.sedeId || null,
          campaignId: row.campaignId || null,
          description: 'Registro del proveedor fuera del periodo seleccionado',
          evidence: { reportedAt: row.reportedAt || null, filters },
        });
        return false;
      }
    }
    if (filters.sedeId && row.sedeId && row.sedeId !== filters.sedeId) return false;
    if (filters.campaignId && row.campaignId && row.campaignId !== filters.campaignId) return false;
    if (filters.provider && row.provider !== filters.provider) return false;
    if (filters.phone && row.phone && !normalizePhone(row.phone).includes(normalizePhone(filters.phone))) return false;
    return true;
  });

  // 1. Duplicados lógicos (misma clave en más de un registro) e IDs de proveedor repetidos
  const byLogicalKey = new Map<string, LogicalMessage[]>();
  messages.forEach((m) => {
    const list = byLogicalKey.get(m.logicalKey) || [];
    list.push(m);
    byLogicalKey.set(m.logicalKey, list);
  });
  byLogicalKey.forEach((group, key) => {
    if (group.length > 1) {
      findings.push({
        type: 'DUPLICATE_LOGICAL',
        severity: 'warning',
        logicalId: group[0].id,
        phone: group[0].phone,
        sedeId: group[0].sedeId || null,
        campaignId: group[0].campaignId || null,
        description: `Clave lógica "${key}" registrada ${group.length} veces`,
        evidence: { ids: group.map((g) => g.id), count: group.length },
      });
    }
  });

  const wamidOwners = new Map<string, Set<string>>();
  messages.forEach((m) => {
    m.attempts.forEach((a) => {
      if (!a.providerMessageId) return;
      const set = wamidOwners.get(a.providerMessageId) || new Set<string>();
      set.add(m.id);
      wamidOwners.set(a.providerMessageId, set);
    });
  });
  wamidOwners.forEach((owners, wamid) => {
    if (owners.size > 1) {
      findings.push({
        type: 'DUPLICATE_PROVIDER_ID',
        severity: 'critical',
        providerMessageId: wamid,
        description: `El ID de proveedor "${wamid}" está asociado a ${owners.size} mensajes lógicos distintos`,
        evidence: { logicalIds: Array.from(owners) },
      });
    }
  });

  // 2. Duplicados en informes del proveedor
  const providerWamidCounts = new Map<string, ProviderReportRow[]>();
  providerRows.forEach((row) => {
    if (!row.providerMessageId) return;
    const list = providerWamidCounts.get(row.providerMessageId) || [];
    list.push(row);
    providerWamidCounts.set(row.providerMessageId, list);
  });
  providerWamidCounts.forEach((rows, wamid) => {
    if (rows.length > 1) {
      const statuses = new Set(rows.map((r) => r.reportedStatus));
      findings.push({
        type: 'DUPLICATE_PROVIDER_REPORT',
        severity: statuses.size > 1 ? 'critical' : 'warning',
        providerMessageId: wamid,
        phone: rows[0].phone || null,
        description: `El proveedor reportó "${wamid}" ${rows.length} veces${statuses.size > 1 ? ' con estados conflictivos' : ''}`,
        evidence: { statuses: Array.from(statuses), reportedAt: rows.map((r) => r.reportedAt) },
      });
    }
  });

  // 3. Índices de informes del proveedor para cruce
  const rowsByWamid = new Map<string, ProviderReportRow[]>();
  const rowsByLogicalKey = new Map<string, ProviderReportRow[]>();
  providerRows.forEach((row) => {
    if (row.providerMessageId) {
      const list = rowsByWamid.get(row.providerMessageId) || [];
      list.push(row);
      rowsByWamid.set(row.providerMessageId, list);
    }
    if (row.logicalKey) {
      const list = rowsByLogicalKey.get(row.logicalKey) || [];
      list.push(row);
      rowsByLogicalKey.set(row.logicalKey, list);
    }
  });
  const matchedProviderIds = new Set<string>();

  // 4. Evaluación por mensaje lógico
  const findLogicalFindings = new Map<string, Finding[]>();
  const details: MessageDetailRow[] = [];
  const attemptRows: ReconciliationReport['attempts'] = [];
  const eventRows: ReconciliationReport['events'] = [];
  let totalAttempts = 0;
  let retries = 0;

  for (const m of messages) {
    const msgFindings: Finding[] = [];
    const allEvents: MessageEvent[] = [
      ...m.events,
      ...m.attempts.flatMap((a) => a.events),
    ].sort((a, b) => (asTime(a.occurredAt) ?? 0) - (asTime(b.occurredAt) ?? 0));

    const lastAttempt = m.attempts[m.attempts.length - 1];
    const currentStatus: MessageStatus = allEvents.length
      ? allEvents[allEvents.length - 1].status
      : (m.currentStatus || lastAttempt?.status || 'pending');

    const terminalEvents = allEvents.filter((e) => TERMINAL_STATUSES.includes(e.status));
    const distinctTerminals = new Set(terminalEvents.map((e) => e.status));

    // Un reintento fallido seguido de uno entregado es normal; los estados finales
    // contradictorios dentro del mismo intento (o sin reintentos documentados) sí son inconsistencias.
    const conflictingAttempt = m.attempts.find((a) =>
      new Set(a.events.filter((e) => TERMINAL_STATUSES.includes(e.status)).map((e) => e.status)).size > 1
    );
    const terminalProgress = terminalEvents.map((e) => e.status);
    const successAfterFailure = terminalProgress.some((s, i) =>
      DELIVERED_STATUSES.includes(s) && terminalProgress.slice(i + 1).some((later) => later === 'failed' || later === 'cancelled')
    );
    let finalStatus: MessageStatus | null = null;
    if (distinctTerminals.size === 1) {
      finalStatus = Array.from(distinctTerminals)[0];
    } else if (distinctTerminals.size > 1) {
      finalStatus = terminalEvents[terminalEvents.length - 1].status;
      if (conflictingAttempt || m.attempts.length <= 1 || successAfterFailure) {
        msgFindings.push({
          type: 'INCONSISTENT_STATE',
          severity: 'critical',
          logicalId: m.id,
          phone: m.phone,
          sedeId: m.sedeId || null,
          campaignId: m.campaignId || null,
          description: 'El mensaje registra estados finales mutuamente excluyentes en su historial',
          evidence: { statuses: Array.from(distinctTerminals), conflictingAttemptId: conflictingAttempt?.id || null },
        });
      }
    } else if (m.finalStatus && TERMINAL_STATUSES.includes(m.finalStatus)) {
      finalStatus = m.finalStatus;
    } else if (lastAttempt && TERMINAL_STATUSES.includes(lastAttempt.status)) {
      finalStatus = lastAttempt.status;
    }
    if (finalStatus && m.finalStatus && TERMINAL_STATUSES.includes(m.finalStatus) && m.finalStatus !== finalStatus) {
      msgFindings.push({
        type: 'INCONSISTENT_STATE',
        severity: 'critical',
        logicalId: m.id,
        phone: m.phone,
        description: 'El estado final almacenado contradice el historial de eventos',
        evidence: { storedFinalStatus: m.finalStatus, derivedFinalStatus: finalStatus },
      });
    }

    // Regresión de estado: tras un estado final aparece un evento no final o de menor rango
    let terminalSeen = false;
    for (const ev of allEvents) {
      if (TERMINAL_STATUSES.includes(ev.status)) terminalSeen = true;
      else if (terminalSeen) {
        msgFindings.push({
          type: 'STATE_REGRESSION',
          severity: 'critical',
          logicalId: m.id,
          attemptId: ev.attemptId || null,
          phone: m.phone,
          description: `Evento "${ev.status}" posterior a un estado final (${finalStatus || 'desconocido'})`,
          evidence: { eventId: ev.id, occurredAt: ev.occurredAt, source: ev.source },
        });
        break;
      }
    }

    // Coherencia de fechas y lectura/entrega
    const firstSent = m.firstSentAt || m.attempts.find((a) => a.sentAt)?.sentAt || null;
    const deliveredAt = m.deliveredAt ||
      (DELIVERED_STATUSES.includes(finalStatus as MessageStatus)
        ? (allEvents.find((e) => e.status === 'delivered')?.occurredAt || lastAttempt?.deliveredAt || firstSent)
        : null);
    if (firstSent && deliveredAt && asTime(deliveredAt)! < asTime(firstSent)!) {
      msgFindings.push({
        type: 'INCONSISTENT_STATE',
        severity: 'critical',
        logicalId: m.id,
        phone: m.phone,
        description: 'La fecha de entrega es anterior a la fecha de envío',
        evidence: { firstSentAt: firstSent, deliveredAt },
      });
    }
    if (finalStatus === 'read' && !deliveredAt) {
      msgFindings.push({
        type: 'INCONSISTENT_STATE',
        severity: 'warning',
        logicalId: m.id,
        phone: m.phone,
        description: 'El mensaje fue leído sin confirmación de entrega',
        evidence: { finalStatus },
      });
    }

    // Sede incorrecta
    const attemptSedes = new Set(m.attempts.map((a) => a.sedeId).filter(Boolean));
    const expectedSede = m.expectedSedeId || m.sedeId;
    if (expectedSede && attemptSedes.size > 0 && (attemptSedes.size > 1 || !attemptSedes.has(expectedSede))) {
      msgFindings.push({
        type: 'WRONG_SEDE',
        severity: 'warning',
        logicalId: m.id,
        phone: m.phone,
        sedeId: expectedSede,
        description: 'El intento de envío está asociado a una sede distinta de la sede esperada del cliente',
        evidence: { expectedSedeId: expectedSede, attemptSedeIds: Array.from(attemptSedes) },
      });
    }

    // Reintentos (nunca se contabilizan como mensajes únicos adicionales)
    const attemptCount = m.attempts.length;
    totalAttempts += attemptCount;
    if (attemptCount > 1) {
      retries += attemptCount - 1;
      msgFindings.push({
        type: 'MULTIPLE_ATTEMPTS',
        severity: 'info',
        logicalId: m.id,
        phone: m.phone,
        description: `Mensaje lógico con ${attemptCount} intentos (${attemptCount - 1} reintento(s))`,
        evidence: { attempts: attemptCount, logicalKey: m.logicalKey },
      });
    }

    // Cruce con informe del proveedor
    const wamids = Array.from(new Set(m.attempts.map((a) => a.providerMessageId).filter(Boolean) as string[]));
    const relevantProviderRows: ProviderReportRow[] = [];
    if (providerRows.length > 0) {
      wamids.forEach((w) => (rowsByWamid.get(w) || []).forEach((r) => relevantProviderRows.push(r)));
      (rowsByLogicalKey.get(m.logicalKey) || []).forEach((r) => relevantProviderRows.push(r));
      if (relevantProviderRows.length === 0) {
        relevantProviderRows.push(...providerRows.filter((r) =>
          r.phone && normalizePhone(r.phone) === normalizePhone(m.phone) &&
          (!r.campaignId || r.campaignId === m.campaignId || r.campaignId === m.sourceCampaignId)
        ));
      }
    }
    const uniqueProviderRows = Array.from(new Map(relevantProviderRows.map((r) => [r.id || JSON.stringify(r), r])).values());
    uniqueProviderRows.forEach((r) => { if (r.id) matchedProviderIds.add(r.id); });

    if (providerRows.length > 0 && uniqueProviderRows.length === 0 && wamids.length > 0) {
      msgFindings.push({
        type: 'PROVIDER_MISSING',
        severity: 'warning',
        logicalId: m.id,
        providerMessageId: wamids[wamids.length - 1],
        phone: m.phone,
        description: 'El mensaje tiene ID de proveedor pero no aparece en el informe importado',
        evidence: { providerMessageIds: wamids },
      });
    }

    uniqueProviderRows.forEach((r) => {
      const crmTerminal = finalStatus && TERMINAL_STATUSES.includes(finalStatus) ? finalStatus : null;
      const provTerminal = TERMINAL_STATUSES.includes(r.reportedStatus) ? r.reportedStatus : null;
      const crmDelivered = crmTerminal && DELIVERED_STATUSES.includes(crmTerminal);
      const provDelivered = provTerminal && DELIVERED_STATUSES.includes(provTerminal);
      const crmFailed = crmTerminal === 'failed';
      const provFailed = provTerminal === 'failed';

      if ((crmDelivered && provFailed) || (crmFailed && provDelivered) ||
        (crmTerminal && provTerminal && crmTerminal !== provTerminal)) {
        msgFindings.push({
          type: 'STATUS_DIVERGENCE',
          severity: 'critical',
          logicalId: m.id,
          providerMessageId: r.providerMessageId || null,
          phone: m.phone,
          description: `Divergencia CRM (${finalStatus}) vs proveedor (${r.reportedStatus})`,
          evidence: { crmStatus: finalStatus, providerStatus: r.reportedStatus, batchId: r.sourceBatchId || null },
        });
      }
    });

    if (finalStatus === null || !TERMINAL_STATUSES.includes(finalStatus)) {
      msgFindings.push({
        type: 'UNCONFIRMED_MESSAGE',
        severity: 'warning',
        logicalId: m.id,
        phone: m.phone,
        description: `Mensaje sin estado final confirmado (${currentStatus})`,
        evidence: { currentStatus, attempts: attemptCount },
      });
    }

    findings.push(...msgFindings);
    findLogicalFindings.set(m.id, msgFindings);

    const exclusiveBucket: MessageDetailRow['exclusiveBucket'] = msgFindings.some((f) => f.severity === 'critical')
      ? 'inconsistent'
      : finalStatus && DELIVERED_STATUSES.includes(finalStatus)
        ? 'delivered'
        : finalStatus === 'failed'
          ? 'failed'
          : finalStatus === 'cancelled'
            ? 'cancelled'
            : 'pendingNoFinal';

    details.push({
      id: m.id,
      logicalKey: m.logicalKey,
      campaignId: m.campaignId || m.sourceCampaignId || null,
      phone: m.phone,
      plate: m.plate || null,
      sedeId: m.sedeId || null,
      provider: m.provider || null,
      currentStatus,
      finalStatus,
      exclusiveBucket,
      attempts: attemptCount,
      retries: Math.max(0, attemptCount - 1),
      providerMessageIds: wamids.join('|'),
      firstSentAt: firstSent,
      deliveredAt: deliveredAt || null,
      failureReason: m.failureReason || lastAttempt?.failureReason || null,
      providerReportedStatus: uniqueProviderRows.length ? uniqueProviderRows[uniqueProviderRows.length - 1].reportedStatus : null,
      findings: msgFindings.map((f) => f.type),
    });

    m.attempts.forEach((a: MessageAttempt) => {
      attemptRows.push({
        logicalId: m.id,
        logicalKey: m.logicalKey,
        attemptId: a.id,
        attemptNumber: a.attemptNumber,
        provider: a.provider || m.provider || null,
        providerMessageId: a.providerMessageId || null,
        status: a.status,
        sedeId: a.sedeId || m.sedeId || null,
        sentAt: a.sentAt || null,
        deliveredAt: a.deliveredAt || null,
        failureReason: a.failureReason || null,
      });
      a.events.forEach((ev) => eventRows.push({
        logicalId: m.id,
        attemptId: a.id,
        source: ev.source,
        status: ev.status,
        statusFrom: null,
        occurredAt: ev.occurredAt,
        providerMessageId: ev.providerMessageId || a.providerMessageId || null,
        reason: ev.reason || null,
        actorId: ev.actorId || null,
      }));
    });
    m.events.forEach((ev) => eventRows.push({
      logicalId: m.id,
      attemptId: null,
      source: ev.source,
      status: ev.status,
      statusFrom: null,
      occurredAt: ev.occurredAt,
      providerMessageId: ev.providerMessageId || null,
      reason: ev.reason || null,
      actorId: ev.actorId || null,
    }));
  }

  // 5. Registros del proveedor sin contraparte en el CRM
  providerRows.forEach((row) => {
    if (row.id && matchedProviderIds.has(row.id)) return;
    const match = matchProviderRow(row, messages);
    if (match) return;
    findings.push({
      type: 'CRM_MISSING',
      severity: 'warning',
      providerMessageId: row.providerMessageId || null,
      phone: row.phone || null,
      sedeId: row.sedeId || null,
      campaignId: row.campaignId || null,
      description: 'Mensaje reportado por el proveedor sin registro correspondiente en el CRM',
      evidence: { reportedStatus: row.reportedStatus, batchId: row.sourceBatchId || null },
    });
  });

  // 6. Partición excluyente de mensajes únicos
  const partition = {
    delivered: details.filter((d) => d.exclusiveBucket === 'delivered').length,
    failed: details.filter((d) => d.exclusiveBucket === 'failed').length,
    cancelled: details.filter((d) => d.exclusiveBucket === 'cancelled').length,
    pendingNoFinal: details.filter((d) => d.exclusiveBucket === 'pendingNoFinal').length,
    inconsistent: details.filter((d) => d.exclusiveBucket === 'inconsistent').length,
    totalUnique: details.length,
    balance: 0,
    identity: 'total_unicos = entregados + fallidos + cancelados + sin_estado_final + inconsistentes',
  };
  partition.balance = partition.totalUnique -
    (partition.delivered + partition.failed + partition.cancelled + partition.pendingNoFinal + partition.inconsistent);

  const totalDuplicates = findings.filter((f) => f.type.startsWith('DUPLICATE_')).length +
    findings.filter((f) => f.type === 'DUPLICATE_LOGICAL').reduce((acc, f) => acc + (Number(f.evidence.count) || 2) - 1, 0);
  const totalInconsistent = details.filter((d) => d.exclusiveBucket === 'inconsistent').length;
  const differences = findings.filter((f) =>
    ['STATUS_DIVERGENCE', 'CRM_MISSING', 'PROVIDER_MISSING', 'WRONG_SEDE', 'OUT_OF_PERIOD', 'NON_EXCLUSIVE_STATES'].includes(f.type)
  ).length;

  const formulas: Record<string, string> = {
    total_unique_messages: 'COUNT(DISTINCT logical_key) tras aplicar filtros de periodo y dimensionales',
    total_attempts: 'SUM(número de intentos por cada mensaje lógico)',
    total_retries: 'total_attempts - COUNT(mensajes lógicos con al menos 1 intento)',
    total_delivered: 'COUNT(mensajes únicos con estado final delivered o read; read implica entrega)',
    total_failed: 'COUNT(mensajes únicos con estado final failed)',
    total_cancelled: 'COUNT(mensajes únicos con estado final cancelled)',
    total_pending: 'COUNT(mensajes únicos sin estado final: pending, queued, sent o retrying)',
    total_without_final_status: 'COUNT(mensajes únicos cuyo último evento no pertenece a {delivered, read, failed, cancelled})',
    total_duplicates: 'COUNT(hallazgos DUPLICATE_*) + registros lógicos excedentes por clave duplicada',
    total_inconsistent: 'COUNT(mensajes únicos con hallazgo crítico: estados excluyentes, regresión, divergencia o fechas imposibles)',
    delivery_rate: '100 * total_delivered / total_unique_messages (denominador: mensajes únicos del periodo)',
    failure_rate: '100 * total_failed / total_unique_messages (denominador: mensajes únicos del periodo)',
    finalization_rate: '100 * (total_delivered + total_failed + total_cancelled) / total_unique_messages',
    difference_count: 'COUNT(hallazgos de diferencia entre CRM y proveedor, sede, periodo o excluyencia)',
    exclusive_identity: partition.identity,
  };

  const pct = (num: number, den: number): number => den > 0 ? Math.round((num / den) * 10000) / 100 : 0;
  const indicators: Indicator[] = [
    { key: 'total_unique_messages', label: 'Total de mensajes únicos', value: partition.totalUnique, formula: formulas.total_unique_messages },
    { key: 'total_attempts', label: 'Total de intentos', value: totalAttempts, formula: formulas.total_attempts },
    { key: 'total_retries', label: 'Total de reintentos', value: retries, formula: formulas.total_retries },
    { key: 'total_delivered', label: 'Total entregado', value: partition.delivered, formula: formulas.total_delivered },
    { key: 'total_failed', label: 'Total fallido', value: partition.failed, formula: formulas.total_failed },
    { key: 'total_cancelled', label: 'Total cancelado', value: partition.cancelled, formula: formulas.total_cancelled },
    { key: 'total_pending', label: 'Total pendiente', value: partition.pendingNoFinal, formula: formulas.total_pending },
    { key: 'total_without_final_status', label: 'Total sin estado final', value: partition.pendingNoFinal, formula: formulas.total_without_final_status },
    { key: 'total_duplicates', label: 'Total duplicado', value: totalDuplicates, formula: formulas.total_duplicates },
    { key: 'total_inconsistent', label: 'Total con inconsistencias', value: totalInconsistent, formula: formulas.total_inconsistent },
    {
      key: 'delivery_rate',
      label: 'Porcentaje de entrega',
      value: pct(partition.delivered, partition.totalUnique),
      formula: formulas.delivery_rate,
      denominator: 'total_unique_messages',
    },
    {
      key: 'failure_rate',
      label: 'Porcentaje de fallos',
      value: pct(partition.failed, partition.totalUnique),
      formula: formulas.failure_rate,
      denominator: 'total_unique_messages',
    },
    {
      key: 'finalization_rate',
      label: 'Porcentaje con estado final',
      value: pct(partition.delivered + partition.failed + partition.cancelled, partition.totalUnique),
      formula: formulas.finalization_rate,
      denominator: 'total_unique_messages',
    },
    { key: 'difference_count', label: 'Diferencias detectadas', value: differences, formula: formulas.difference_count },
  ];

  // 7. Validación matemática de excluyencia (ej. 4905 enviados / 4087 entregados / 1256 fallidos)
  const mathematicalCheck = input.reportedCounts
    ? validateExclusiveCounts(input.reportedCounts)
    : {
        label: 'Partición excluyente de mensajes únicos',
        reportedSent: partition.totalUnique,
        reportedDelivered: partition.delivered,
        reportedFailed: partition.failed,
        difference: 0,
        isExclusive: partition.delivered + partition.failed + partition.cancelled +
          partition.pendingNoFinal + partition.inconsistent === partition.totalUnique,
        explanation: `Total únicos (${partition.totalUnique}) = entregados (${partition.delivered}) + fallidos (${partition.failed}) + ` +
          `cancelados (${partition.cancelled}) + sin estado final (${partition.pendingNoFinal}) + inconsistentes (${partition.inconsistent}).`,
      };
  if (input.reportedCounts && !mathematicalCheck.isExclusive) {
    findings.push({
      type: 'NON_EXCLUSIVE_STATES',
      severity: 'critical',
      description: mathematicalCheck.explanation,
      evidence: mathematicalCheck as unknown as Record<string, unknown>,
    });
  }

  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.type.localeCompare(b.type));

  // 8. Resumen por sede (partición excluyente por sede)
  const sedeMap = new Map<string, SedeSummary>();
  const sedeNameOf = (id: string | null) => (id ? (input.sedeNames?.[id] || id) : 'Sin sede');
  const ensureSede = (id: string | null): SedeSummary => {
    const key = id || 'sin_sede';
    let entry = sedeMap.get(key);
    if (!entry) {
      entry = {
        sedeId: key,
        sedeName: sedeNameOf(id),
        uniqueMessages: 0,
        attempts: 0,
        delivered: 0,
        failed: 0,
        pending: 0,
        inconsistent: 0,
        duplicates: 0,
        differences: 0,
      };
      sedeMap.set(key, entry);
    }
    return entry;
  };
  details.forEach((d) => {
    const row = ensureSede(d.sedeId);
    row.uniqueMessages++;
    row.attempts += d.attempts;
    if (d.exclusiveBucket === 'delivered') row.delivered++;
    else if (d.exclusiveBucket === 'failed') row.failed++;
    else if (d.exclusiveBucket === 'pendingNoFinal') row.pending++;
    else if (d.exclusiveBucket === 'inconsistent') row.inconsistent++;
  });
  findings.forEach((f) => {
    if (!f.sedeId) return;
    const row = ensureSede(f.sedeId);
    if (f.type.startsWith('DUPLICATE_')) row.duplicates++;
    if (['STATUS_DIVERGENCE', 'CRM_MISSING', 'PROVIDER_MISSING', 'WRONG_SEDE', 'OUT_OF_PERIOD', 'NON_EXCLUSIVE_STATES'].includes(f.type)) {
      row.differences++;
    }
  });

  const inputChecksumSha256 = computeInputChecksum({ messages, providerRows, filters });
  const isReconciled = mathematicalCheck.isExclusive && !findings.some((f) => f.severity === 'critical');

  return {
    engineVersion: ENGINE_VERSION,
    generatedAt: new Date().toISOString(),
    filters,
    inputChecksumSha256,
    indicators,
    formulas,
    exclusivePartition: partition,
    mathematicalCheck,
    findings,
    duplicates: findings.filter((f) => f.type.startsWith('DUPLICATE_') || f.type === 'MULTIPLE_ATTEMPTS'),
    bySede: Array.from(sedeMap.values()).sort((a, b) => a.sedeName.localeCompare(b.sedeName)),
    details,
    attempts: attemptRows,
    events: eventRows,
    isReconciled,
  };
}
