import api from '../../services/api';

export interface IntelligenceFilters {
  from?: string;
  to?: string;
  sedeId?: string;
  campaignId?: string;
  status?: string;
  provider?: string;
  phone?: string;
  plate?: string;
  messageId?: string;
}

const qs = (params: Record<string, unknown>): string => {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  return sp.toString();
};

export const intelligenceApi = {
  bootstrap: () => api.get('/intelligence/bootstrap').then((r) => r.data),
  dashboard: (filters: IntelligenceFilters) => api.get('/intelligence/dashboard', { params: filters }).then((r) => r.data),
  executive: (filters: IntelligenceFilters) => api.get('/intelligence/dashboard/executive', { params: filters }).then((r) => r.data),
  metricDetails: (key: string, filters: IntelligenceFilters) =>
    api.get(`/intelligence/dashboard/metric/${encodeURIComponent(key)}/details`, { params: filters }).then((r) => r.data),
  runReconciliation: (payload: { filters: IntelligenceFilters; reportedCounts?: { sent: number; delivered: number; failed: number }; persist?: boolean }) =>
    api.post('/intelligence/reconciliation/run', payload).then((r) => r.data),
  listRuns: () => api.get('/intelligence/reconciliation/runs').then((r) => r.data),
  reproduceRun: (runId: string) => api.get(`/intelligence/reconciliation/runs/${runId}/reproduce`).then((r) => r.data),
  exportUrl: (format: 'xlsx' | 'csv', params: Record<string, unknown> = {}) =>
    `/intelligence/reconciliation/export/${format}?${qs(params)}`,
  listCampaigns: () => api.get('/intelligence/campaigns').then((r) => r.data),
  createCampaign: (body: unknown) => api.post('/intelligence/campaigns', body).then((r) => r.data),
  listCoupons: (params: Record<string, unknown> = {}) => api.get('/intelligence/coupons', { params }).then((r) => r.data),
  createCoupon: (body: unknown) => api.post('/intelligence/coupons', body).then((r) => r.data),
  transitionCoupon: (id: string, body: unknown) => api.post(`/intelligence/coupons/${id}/transition`, body).then((r) => r.data),
  redeemCoupon: (id: string, body: unknown) => api.post(`/intelligence/coupons/${id}/redeem`, body).then((r) => r.data),
  couponTrace: (id: string) => api.get(`/intelligence/coupons/${id}/trace`).then((r) => r.data),
  importProviderReport: (body: unknown) => api.post('/intelligence/imports/provider-report', body).then((r) => r.data),
  importSales: (body: unknown) => api.post('/intelligence/imports/sales', body).then((r) => r.data),
  importControlGroup: (body: unknown) => api.post('/intelligence/imports/control-group', body).then((r) => r.data),
  incrementality: (params: Record<string, unknown>) => api.get('/intelligence/incrementality', { params }).then((r) => r.data),
  audit: (params: Record<string, unknown> = {}) => api.get('/intelligence/audit', { params }).then((r) => r.data),
  manualAdjustment: (body: unknown) => api.post('/intelligence/audit/manual-adjustment', body).then((r) => r.data),
};

/** Descarga un export preservando los headers de autenticación del interceptor. */
export const downloadIntelligenceExport = async (format: 'xlsx' | 'csv', params: Record<string, unknown>) => {
  const response = await api.get(intelligenceApi.exportUrl(format, params), { responseType: 'blob' });
  const url = URL.createObjectURL(new Blob([response.data]));
  const link = document.createElement('a');
  link.href = url;
  const cd = String(response.headers['content-disposition'] || '');
  const match = cd.match(/filename="?([^";]+)"?/);
  link.download = match ? match[1] : `conciliacion.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return {
    checksum: response.headers['x-input-checksum'] || null,
    engineVersion: response.headers['x-engine-version'] || null,
  };
};
