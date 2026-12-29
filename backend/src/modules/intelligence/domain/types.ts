/** Tipos del dominio de Inteligencia Comercial y Conciliación de Mensajería. */

export const ENGINE_VERSION = '1.0.0';

export const MESSAGE_STATUSES = [
  'pending',
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'cancelled',
  'retrying',
] as const;

export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const TERMINAL_STATUSES: readonly MessageStatus[] = ['delivered', 'read', 'failed', 'cancelled'];
export const NON_TERMINAL_STATUSES: readonly MessageStatus[] = ['pending', 'queued', 'sent', 'retrying'];
export const DELIVERED_STATUSES: readonly MessageStatus[] = ['delivered', 'read'];

export const ROLES = [
  'super_admin',
  'admin',
  'gerencia',
  'comercial',
  'contabilidad',
  'supervisor_sede',
  'auditor',
  'empresa',
  'staff',
  'agent',
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Superadministrador',
  admin: 'Administrador',
  gerencia: 'Gerencia',
  comercial: 'Comercial',
  contabilidad: 'Contabilidad',
  supervisor_sede: 'Supervisor de sede',
  auditor: 'Auditor',
  empresa: 'Empresa (legacy)',
  staff: 'Staff (legacy)',
  agent: 'Agente (legacy)',
};

export type IntelligenceAction =
  | 'dashboard:view'
  | 'reconciliation:view'
  | 'reconciliation:run'
  | 'reconciliation:export'
  | 'campaign:view'
  | 'campaign:manage'
  | 'coupon:view'
  | 'coupon:create'
  | 'coupon:redeem'
  | 'coupon:void'
  | 'sales:import'
  | 'incrementality:view'
  | 'manual_adjustment'
  | 'audit:view';

export interface ReconciliationFilters {
  from?: string;
  to?: string;
  sedeId?: string;
  campaignId?: string;
  status?: MessageStatus;
  provider?: string;
  phone?: string;
  plate?: string;
  messageId?: string;
}

export interface MessageEvent {
  id: string;
  attemptId?: string | null;
  source: 'crm' | 'provider' | 'webhook' | 'import' | 'manual';
  status: MessageStatus;
  occurredAt: string;
  providerMessageId?: string | null;
  reason?: string | null;
  sedeId?: string | null;
  actorId?: string | null;
  rawPayload?: Record<string, unknown>;
}

export interface MessageAttempt {
  id: string;
  attemptNumber: number;
  provider?: string | null;
  providerMessageId?: string | null;
  status: MessageStatus;
  sedeId?: string | null;
  sentAt?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  failureReason?: string | null;
  sourceRecordId?: string | null;
  events: MessageEvent[];
}

export interface LogicalMessage {
  id: string;
  logicalKey: string;
  campaignId?: string | null;
  sourceCampaignId?: string | null;
  sourceType?: 'campaign' | 'reminder' | 'direct' | 'bot' | 'import';
  sourceRecordId?: string | null;
  contactId?: string | null;
  phone: string;
  plate?: string | null;
  sedeId?: string | null;
  expectedSedeId?: string | null;
  provider?: string | null;
  currentStatus?: MessageStatus;
  finalStatus?: MessageStatus | null;
  createdAt: string;
  firstSentAt?: string | null;
  deliveredAt?: string | null;
  failureReason?: string | null;
  attempts: MessageAttempt[];
  events: MessageEvent[];
}

export interface ProviderReportRow {
  id?: string;
  sourceBatchId?: string | null;
  provider: string;
  providerMessageId?: string | null;
  logicalKey?: string | null;
  phone?: string | null;
  campaignId?: string | null;
  sedeId?: string | null;
  reportedStatus: MessageStatus;
  reportedAt?: string | null;
  deliveredAt?: string | null;
  failureReason?: string | null;
  rawRow?: Record<string, unknown>;
}

export type FindingType =
  | 'DUPLICATE_LOGICAL'
  | 'DUPLICATE_PROVIDER_ID'
  | 'DUPLICATE_PROVIDER_REPORT'
  | 'UNCONFIRMED_MESSAGE'
  | 'INCONSISTENT_STATE'
  | 'STATE_REGRESSION'
  | 'STATUS_DIVERGENCE'
  | 'MULTIPLE_ATTEMPTS'
  | 'CRM_MISSING'
  | 'PROVIDER_MISSING'
  | 'WRONG_SEDE'
  | 'OUT_OF_PERIOD'
  | 'NON_EXCLUSIVE_STATES';

export type FindingSeverity = 'info' | 'warning' | 'critical';

export interface Finding {
  type: FindingType;
  severity: FindingSeverity;
  logicalId?: string;
  attemptId?: string | null;
  providerMessageId?: string | null;
  phone?: string | null;
  sedeId?: string | null;
  campaignId?: string | null;
  description: string;
  evidence: Record<string, unknown>;
}

export interface Indicator {
  key: string;
  label: string;
  value: number;
  formula: string;
  denominator?: string;
}

export interface ExclusivePartition {
  delivered: number;
  failed: number;
  cancelled: number;
  pendingNoFinal: number;
  inconsistent: number;
  totalUnique: number;
  balance: number;
  identity: string;
}

export interface MathematicalCheck {
  label: string;
  reportedSent: number;
  reportedDelivered: number;
  reportedFailed: number;
  difference: number;
  isExclusive: boolean;
  explanation: string;
}

export interface SedeSummary {
  sedeId: string;
  sedeName: string;
  uniqueMessages: number;
  attempts: number;
  delivered: number;
  failed: number;
  pending: number;
  inconsistent: number;
  duplicates: number;
  differences: number;
}

export interface MessageDetailRow {
  id: string;
  logicalKey: string;
  campaignId: string | null;
  phone: string;
  plate: string | null;
  sedeId: string | null;
  provider: string | null;
  currentStatus: MessageStatus;
  finalStatus: MessageStatus | null;
  exclusiveBucket: 'delivered' | 'failed' | 'cancelled' | 'pendingNoFinal' | 'inconsistent';
  attempts: number;
  retries: number;
  providerMessageIds: string;
  firstSentAt: string | null;
  deliveredAt: string | null;
  failureReason: string | null;
  providerReportedStatus: string | null;
  findings: string[];
}

export interface ReconciliationReport {
  engineVersion: string;
  generatedAt: string;
  filters: ReconciliationFilters;
  inputChecksumSha256: string;
  indicators: Indicator[];
  formulas: Record<string, string>;
  exclusivePartition: ExclusivePartition;
  mathematicalCheck: MathematicalCheck;
  findings: Finding[];
  duplicates: Finding[];
  bySede: SedeSummary[];
  details: MessageDetailRow[];
  attempts: Array<{
    logicalId: string;
    logicalKey: string;
    attemptId: string;
    attemptNumber: number;
    provider: string | null;
    providerMessageId: string | null;
    status: MessageStatus;
    sedeId: string | null;
    sentAt: string | null;
    deliveredAt: string | null;
    failureReason: string | null;
  }>;
  events: Array<{
    logicalId: string;
    attemptId: string | null;
    source: MessageEvent['source'];
    status: MessageStatus;
    statusFrom: MessageStatus | null;
    occurredAt: string;
    providerMessageId: string | null;
    reason: string | null;
    actorId: string | null;
  }>;
  isReconciled: boolean;
}

export interface ReconciliationInput {
  messages: LogicalMessage[];
  providerRows?: ProviderReportRow[];
  filters?: ReconciliationFilters;
  /** Cifras reportadas externamente para validar exclusiones mutuas (ej. 4905/4087/1256). */
  reportedCounts?: { sent: number; delivered: number; failed: number };
  sedeNames?: Record<string, string>;
}

export interface CommercialMetric {
  key: string;
  label: string;
  value: number | null;
  formula: string;
  numerator?: number;
  denominator?: number;
  denominatorName?: string;
  note?: string;
}

export interface PromotionalCampaign {
  id: string;
  name: string;
  code: string;
  startDate: string | null;
  endDate: string | null;
  announcementDate: string | null;
  sedeIds: string[];
  promotionType: string;
  description: string | null;
  targetAudience: string | null;
  commercialOwner: string | null;
  budget: number;
  status: string;
}

export type CouponStatus =
  | 'generated'
  | 'sent'
  | 'delivered'
  | 'available'
  | 'redeemed'
  | 'expired'
  | 'cancelled';

export interface Coupon {
  id: string;
  code: string;
  plate: string | null;
  contactId: string | null;
  sedeId: string | null;
  campaignId: string | null;
  generatedAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  expiresAt: string | null;
  status: CouponStatus;
  maxRedemptions: number;
  redemptionCount: number;
  discountType?: 'amount' | 'percentage' | null;
  discountValue?: number | null;
}

export interface CouponEvent {
  id: string;
  couponId: string;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  sedeId: string | null;
  actorId: string | null;
  reason: string | null;
  saleOperationId: string | null;
  occurredAt: string;
}

export interface SaleRecord {
  id: string;
  campaignId?: string | null;
  couponId?: string | null;
  contactId?: string | null;
  sedeId?: string | null;
  plate?: string | null;
  performedAt: string;
  paymentStatus: string;
  source: 'counter' | 'coupon' | 'import' | 'manual';
  originalAmount: number | null;
  discountAmount: number | null;
  finalAmount: number | null;
  discountCost: number | null;
  productCost: number | null;
  grossMargin: number | null;
  sourceFile?: string | null;
  sourceBatchId?: string | null;
}

export interface IncrementalObservation {
  treatedPre: number[];
  treatedDuring: number[];
  controlPre: number[];
  controlDuring: number[];
}

export interface IncrementalResult {
  available: boolean;
  unavailableMessage?: string;
  methodology: string;
  period: { pre: string; during: string } | null;
  sampleSizes: {
    treatedPre: number;
    treatedDuring: number;
    controlPre: number;
    controlDuring: number;
  };
  metrics: {
    treatedPreAvg: number | null;
    treatedDuringAvg: number | null;
    controlPreAvg: number | null;
    controlDuringAvg: number | null;
    treatedDelta: number | null;
    controlDelta: number | null;
    didEstimate: number | null;
    incrementalBuyersDid: number | null;
    averageTicketTreated: number | null;
    averageTicketControl: number | null;
    purchaseFrequencyTreated: number | null;
    purchaseFrequencyControl: number | null;
    grossMarginTreated: number | null;
    grossMarginControl: number | null;
  } | null;
  limitations: string[];
}

export interface AuditEntryInput {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  sedeId?: string | null;
  operation: string;
  entityType: string;
  entityId?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  relatedRunId?: string | null;
  metadata?: Record<string, unknown>;
}
