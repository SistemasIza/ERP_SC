import { reconcile, validateExclusiveCounts, normalizePhone, computeInputChecksum } from '../domain/reconciliation';
import { LogicalMessage, MessageAttempt, MessageEvent, MessageStatus, ProviderReportRow } from '../domain/types';

const makeEvent = (status: MessageStatus, occurredAt: string, source: MessageEvent['source'] = 'crm', providerMessageId?: string): MessageEvent => ({
  id: `ev-${status}-${occurredAt}`,
  source,
  status,
  occurredAt,
  providerMessageId,
});

const makeAttempt = (
  id: string,
  status: MessageStatus,
  sentAt: string,
  providerMessageId?: string,
  extra: Partial<MessageAttempt> = {}
): MessageAttempt => ({
  id,
  attemptNumber: extra.attemptNumber ?? 1,
  provider: 'whatsapp_cloud',
  providerMessageId,
  status,
  sedeId: extra.sedeId ?? 'sede-a',
  sentAt,
  deliveredAt: status === 'delivered' || status === 'read' ? sentAt : null,
  failureReason: status === 'failed' ? 'Meta 131026: número inválido' : null,
  events: [makeEvent(status, sentAt, 'provider', providerMessageId)],
  ...extra,
});

const makeMessage = (id: string, overrides: Partial<LogicalMessage> = {}): LogicalMessage => {
  const attempts = overrides.attempts ?? [makeAttempt(`${id}-a1`, 'delivered', '2026-01-10T10:00:00Z', `wamid-${id}`)];
  return {
    id,
    logicalKey: `key-${id}`,
    campaignId: 'camp-1',
    phone: '51987654321',
    sedeId: 'sede-a',
    expectedSedeId: 'sede-a',
    provider: 'whatsapp_cloud',
    createdAt: '2026-01-10T09:59:00Z',
    firstSentAt: '2026-01-10T10:00:00Z',
    attempts,
    events: [],
    ...overrides,
  };
};

describe('Motor de conciliación de mensajería', () => {
  test('detecta que enviados/entregados/fallidos no son categorías excluyentes (ejemplo 4905/4087/1256 → diferencia 438)', () => {
    const check = validateExclusiveCounts({ sent: 4905, delivered: 4087, failed: 1256 });
    expect(check.difference).toBe(438);
    expect(check.isExclusive).toBe(false);
    expect(check.explanation).toContain('438');

    const report = reconcile({
      messages: [makeMessage('m1')],
      reportedCounts: { sent: 4905, delivered: 4087, failed: 1256 },
    });
    expect(report.mathematicalCheck.difference).toBe(438);
    expect(report.findings.some((f) => f.type === 'NON_EXCLUSIVE_STATES' && f.severity === 'critical')).toBe(true);
    expect(report.isReconciled).toBe(false);
  });

  test('los reintentos no se contabilizan como mensajes únicos adicionales', () => {
    const failed = makeAttempt('m1-a1', 'failed', '2026-01-10T10:00:00Z', 'wamid-1', { attemptNumber: 1 });
    const retry = makeAttempt('m1-a2', 'delivered', '2026-01-10T10:05:00Z', 'wamid-2', { attemptNumber: 2 });
    const report = reconcile({ messages: [makeMessage('m1', { attempts: [failed, retry] })] });

    const get = (key: string) => report.indicators.find((i) => i.key === key)?.value;
    expect(get('total_unique_messages')).toBe(1);
    expect(get('total_attempts')).toBe(2);
    expect(get('total_retries')).toBe(1);
    expect(get('total_delivered')).toBe(1);
    expect(get('total_failed')).toBe(0);
    expect(report.exclusivePartition.balance).toBe(0);
    expect(report.findings.some((f) => f.type === 'MULTIPLE_ATTEMPTS')).toBe(true);
    expect(report.findings.some((f) => f.type === 'UNCONFIRMED_MESSAGE')).toBe(false);
  });

  test('identifica duplicados lógicos, IDs de proveedor duplicados y duplicados en informes', () => {
    const m1 = makeMessage('m1');
    const m2 = makeMessage('m2', { logicalKey: 'key-m1', attempts: [makeAttempt('m2-a1', 'delivered', '2026-01-10T10:01:00Z', 'wamid-other')] });
    const m3 = makeMessage('m3', { attempts: [makeAttempt('m3-a1', 'delivered', '2026-01-10T10:02:00Z', 'wamid-m1')] });
    const providerRows: ProviderReportRow[] = [
      { provider: 'whatsapp_cloud', providerMessageId: 'wamid-m1', phone: '51987654321', reportedStatus: 'delivered', reportedAt: '2026-01-10T10:00:10Z', id: 'pr1' },
      { provider: 'whatsapp_cloud', providerMessageId: 'wamid-m1', phone: '51987654321', reportedStatus: 'delivered', reportedAt: '2026-01-10T10:00:20Z', id: 'pr2' },
    ];

    const report = reconcile({ messages: [m1, m2, m3], providerRows });
    const types = report.findings.map((f) => f.type);
    expect(types).toContain('DUPLICATE_LOGICAL');
    expect(types).toContain('DUPLICATE_PROVIDER_ID');
    expect(types).toContain('DUPLICATE_PROVIDER_REPORT');
    expect(report.indicators.find((i) => i.key === 'total_duplicates')!.value).toBeGreaterThanOrEqual(3);
  });

  test('detecta divergencias CRM vs proveedor, mensajes sin confirmación y registros sin CRM', () => {
    const m1 = makeMessage('m1', {
      attempts: [makeAttempt('m1-a1', 'delivered', '2026-01-10T10:00:00Z', 'wamid-1')],
    });
    const m2 = makeMessage('m2', {
      attempts: [makeAttempt('m2-a1', 'sent', '2026-01-10T10:01:00Z', 'wamid-2')],
    });
    const providerRows: ProviderReportRow[] = [
      { provider: 'whatsapp_cloud', providerMessageId: 'wamid-1', phone: '51987654321', reportedStatus: 'failed', reportedAt: '2026-01-10T10:00:30Z', failureReason: '131048' },
      { provider: 'whatsapp_cloud', providerMessageId: 'wamid-extra', phone: '51999999999', reportedStatus: 'delivered', reportedAt: '2026-01-10T10:02:00Z' },
    ];
    const report = reconcile({ messages: [m1, m2], providerRows });
    const types = report.findings.map((f) => f.type);
    expect(types).toContain('STATUS_DIVERGENCE');
    expect(types).toContain('CRM_MISSING');
    expect(types).toContain('UNCONFIRMED_MESSAGE');
    expect(report.findings.some((f) => f.type === 'STATUS_DIVERGENCE' && f.severity === 'critical')).toBe(true);
  });

  test('detecta sede incorrecta, fuera de periodo, estados inconsistentes y regresión', () => {
    const wrongSede = makeMessage('m1', {
      sedeId: 'sede-a',
      expectedSedeId: 'sede-a',
      attempts: [makeAttempt('m1-a1', 'delivered', '2026-01-10T10:00:00Z', 'wamid-1', { sedeId: 'sede-b' })],
    });
    const outOfPeriod = makeMessage('m2', { createdAt: '2025-12-01T10:00:00Z', firstSentAt: '2025-12-01T10:00:00Z' });
    const inconsistent = makeMessage('m3', {
      attempts: [makeAttempt('m3-a1', 'sent', '2026-01-10T10:00:00Z', 'wamid-3')],
      events: [makeEvent('delivered', '2026-01-10T10:01:00Z', 'webhook'), makeEvent('failed', '2026-01-10T10:02:00Z', 'webhook')],
    });
    const regression = makeMessage('m4', {
      attempts: [makeAttempt('m4-a1', 'delivered', '2026-01-10T10:00:00Z', 'wamid-4')],
      events: [makeEvent('sent', '2026-01-10T10:03:00Z', 'webhook')],
    });
    const report = reconcile({
      messages: [wrongSede, outOfPeriod, inconsistent, regression],
      providerRows: [
        { provider: 'whatsapp_cloud', providerMessageId: 'wamid-old', reportedStatus: 'delivered', reportedAt: '2025-11-01T00:00:00Z' },
      ],
      filters: { from: '2026-01-01T00:00:00Z', to: '2026-01-31T23:59:59Z' },
    });
    const types = report.findings.map((f) => f.type);
    expect(types).toContain('WRONG_SEDE');
    expect(types).toContain('OUT_OF_PERIOD');
    expect(types).toContain('INCONSISTENT_STATE');
    expect(types).toContain('STATE_REGRESSION');
    expect(report.details.some((d) => d.exclusiveBucket === 'inconsistent')).toBe(true);
  });

  test('aplica filtros por sede, campaña, estado, proveedor, teléfono, placa e ID', () => {
    const msgs = [
      makeMessage('a', { sedeId: 'sede-a', phone: '51987654321', plate: 'ABC-123', campaignId: 'c1' }),
      makeMessage('b', { sedeId: 'sede-b', phone: '51999999999', plate: 'XYZ-999', campaignId: 'c2', provider: 'twilio' }),
    ];
    expect(reconcile({ messages: msgs, filters: { sedeId: 'sede-b' } }).details).toHaveLength(1);
    expect(reconcile({ messages: msgs, filters: { campaignId: 'c1' } }).details[0].id).toBe('a');
    expect(reconcile({ messages: msgs, filters: { status: 'failed' } }).details).toHaveLength(0);
    expect(reconcile({ messages: msgs, filters: { provider: 'twilio' } }).details[0].id).toBe('b');
    expect(reconcile({ messages: msgs, filters: { phone: '999999999' } }).details[0].id).toBe('b');
    expect(reconcile({ messages: msgs, filters: { plate: 'abc-123' } }).details[0].id).toBe('a');
    expect(reconcile({ messages: msgs, filters: { messageId: 'wamid-b' } }).details[0].id).toBe('b');
  });

  test('el checksum es determinista y cambia con los datos de entrada', () => {
    const msgs = [makeMessage('a')];
    const c1 = computeInputChecksum({ messages: msgs, providerRows: [], filters: { sedeId: 'sede-a' } });
    const c2 = computeInputChecksum({ messages: msgs, providerRows: [], filters: { sedeId: 'sede-a' } });
    const c3 = computeInputChecksum({ messages: msgs, providerRows: [], filters: { sedeId: 'sede-b' } });
    expect(c1).toBe(c2);
    expect(c1).not.toBe(c3);
    expect(c1).toMatch(/^[a-f0-9]{64}$/);
  });

  test('normaliza teléfonos peruanos de 9 a 10 dígitos', () => {
    expect(normalizePhone('987 654 321')).toBe('51987654321');
    expect(normalizePhone('+51 987 654 321')).toBe('51987654321');
  });
});
