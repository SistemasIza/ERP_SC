import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add a request interceptor to include auth headers
api.interceptors.request.use((config) => {
  const savedSession = localStorage.getItem('sparkbot_session');
  if (savedSession) {
    try {
      const { user, organizationId } = JSON.parse(savedSession);
      if (organizationId) {
        config.headers['X-Organization-ID'] = organizationId;
      }
      if (user?.id) {
        config.headers['X-User-ID'] = user.id;
      }
    } catch (e) {
      console.error('Interceptor: Failed to parse session', e);
    }
  }
  return config;
}, (error) => {
  return Promise.reject(error);
});

export const getUsers = async () => {
  try {
    const response = await api.get('/users');
    return response.data;
  } catch (error) {
    console.error('Error fetching users:', error);
    throw error;
  }
};

export const getSystemUsers = async () => {
  try {
    const response = await api.get('/admin/users');
    return Array.isArray(response.data) ? response.data : [];
  } catch (error) {
    console.error('Error fetching system users:', error);
    return [];
  }
};

export const getTeamUsers = async () => {
  try {
    const response = await api.get('/users/team');
    return Array.isArray(response.data) ? response.data : [];
  } catch (error) {
    console.error('Error fetching team users:', error);
    return [];
  }
};

export const getClients = async () => {
  try {
    const response = await api.get('/crm/clients');
    return response.data;
  } catch (error) {
    console.error('Error fetching clients:', error);
    throw error;
  }
};

export const getContacts = async () => {
  try {
    // Usar el endpoint /conversations/contacts que devuelve TODOS los contactos
    // de la org, incluidos los creados al iniciar una conversación desde el
    // negocio y los clientes que escribieron por Cloud API.
    const response = await api.get('/conversations/contacts');
    const contactsFromDb = Array.isArray(response.data) ? response.data : [];

    // Obtener el número de WhatsApp de la conexión activa
    let whatsappLineNumber = '';
    try {
      const connectionsResponse = await api.get('/whatsapp-connections');
      const connections = Array.isArray(connectionsResponse.data) ? connectionsResponse.data : [];
      const activeConnection = connections.find((c: any) => c.status === 'connected');
      if (activeConnection && activeConnection.phone_number) {
        whatsappLineNumber = activeConnection.phone_number;
      }
    } catch (e) {
      console.log('Could not fetch WhatsApp connections:', e);
    }

    // Mapear conversation_id por contacto (solo los que ya tienen conversación)
    const convByContact = new Map();
    try {
      const convResponse = await api.get('/conversations');
      const conversations = Array.isArray(convResponse.data) ? convResponse.data : [];
      conversations.forEach((conv: any) => {
        const contactId = conv.contactId?.id || conv.contactId?._id || conv.contact?.id || conv.contact_id;
        if (contactId && !convByContact.has(contactId)) {
          convByContact.set(contactId, conv.id || conv._id);
        }
      });
    } catch (e) {
      console.log('Could not fetch conversations:', e);
    }

    const contacts = contactsFromDb.map((c: any) => {
      const phoneNumber = c.phone_number || '';
      return {
        id: c.id,
        conversation_id: convByContact.get(c.id) || null,
        phone_number: phoneNumber || 'Desconocido',
        profile_name: c.profile_name || phoneNumber || 'Sin nombre',
        profile_picture: c.profile_picture || null,
        platform_type: c.platform_type || 'whatsapp',
        bot_state: c.bot_state || 'main_menu',
        tags: Array.isArray(c.tags)
          ? c.tags
          : (Array.isArray(c.custom_attributes?.tags) ? c.custom_attributes.tags : []),
        assigned_to: c.assigned_to || null,
        assigned_agent: c.assigned_agent || null,
        last_active_at: c.last_active_at,
        whatsapp_line_number: whatsappLineNumber,
        custom_attributes: {
          ...(c.custom_attributes || {}),
          whatsapp_jid: phoneNumber,
          real_phone_number: phoneNumber,
        },
      };
    });

    return contacts;
  } catch (error) {
    console.error('Error fetching contacts:', error);
    throw error;
  }
};

export const assignAgentToConversation = async (conversationId: string, userId: string) => {
  try {
    const response = await api.post('/assignment/assign', { conversationId, userId });
    return response.data;
  } catch (error) {
    console.error('Error assigning agent to conversation:', error);
    throw error;
  }
};

export const getAuditLogs = async (params: {
  search?: string;
  action?: string;
  userId?: string;
  page?: number;
  pageSize?: number;
} = {}) => {
  try {
    const response = await api.get('/audit-logs', { params });
    return response.data;
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    throw error;
  }
};

export const deleteUser = async (id: string) => {
  try {
    const response = await api.delete(`/users/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting user:', error);
    throw error;
  }
};

export const deleteUsersBulk = async (ids: string[]) => {
  try {
    const response = await api.post('/users/delete-bulk', { ids });
    return response.data;
  } catch (error) {
    console.error('Error deleting users bulk:', error);
    throw error;
  }
};

export const getConversations = async (
  params?: { limit?: number; offset?: number; search?: string; channel?: string; status?: string; conversationId?: string; contactId?: string; summary?: boolean },
  signal?: AbortSignal
) => {
  try {
    const response = await api.get('/conversations', {
      params: params?.summary ? { ...params, summary: 1 } : params,
      signal,
    });
    return response.data;
  } catch (error: any) {
    if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED') {
      console.error('Error fetching conversations:', error);
    }
    throw error;
  }
};

export const phoneSearchKeys = (raw: string): string[] => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return [];
  const keys = new Set<string>([digits]);
  if (digits.length === 9) keys.add('51' + digits);
  else if (digits.startsWith('51') && digits.length > 9) keys.add(digits.slice(2));
  if (digits.length > 9) keys.add(digits.slice(-9));
  return Array.from(keys);
};

/**
 * Busca la conversación asociada a un teléfono. Devuelve el id de la conversación
 * o null si el contacto todavía no tiene ninguna.
 */
export const findConversationByPhone = async (phone: string): Promise<string | null> => {
  const keys = phoneSearchKeys(phone);
  if (keys.length === 0) return null;

  try {
    const response = await api.get('/conversations', {
      params: { search: keys[0], limit: 50 },
    });
    const list = Array.isArray(response.data) ? response.data : [];
    const match = list.find((conv: any) => {
      const candidates = [
        conv?.contactId?.phoneNumber,
        conv?.contactId?.phone_number,
        conv?.contact?.phoneNumber,
        conv?.contact?.phone_number,
        conv?.phoneNumber,
        conv?.phone_number,
      ];
      return candidates.some((raw: any) => {
        const storedKeys = phoneSearchKeys(raw);
        return storedKeys.some((key) => keys.includes(key));
      });
    });
    if (!match) return null;
    return String(match._id || match.id || '') || null;
  } catch (error) {
    console.error('Error finding conversation by phone:', error);
    return null;
  }
};


export const getStickerLibrary = async () => {
  try {
    const response = await api.get('/conversations/stickers');
    return response.data;
  } catch (error) {
    console.error('Error fetching sticker library:', error);
    throw error;
  }
};

export const saveSticker = async (messageId: string) => {
  const response = await api.post('/conversations/stickers/save', { messageId });
  return response.data;
};

export const deleteSticker = async (stickerId: string) => {
  const response = await api.delete(`/conversations/stickers/${encodeURIComponent(stickerId)}`);
  return response.data;
};

export const getConversationMessages = async (
  id: string,
  options?: { markRead?: boolean; signal?: AbortSignal }
) => {
  try {
    const response = await api.get(`/conversations/${id}/messages`, {
      params: options?.markRead === false ? { markRead: false } : undefined,
      signal: options?.signal,
    });
    return {
      messages: response.data,
      eventVersion: Number(response.headers['x-message-event-version'] || 0),
    };
  } catch (error: any) {
    if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED') {
      console.error('Error fetching messages:', error);
    }
    throw error;
  }
};

export const getConversationMessageUpdates = async (id: string, since: string, signal?: AbortSignal) => {
  try {
    const response = await api.get(`/conversations/${id}/messages/updates`, {
      params: { since, wait: 1, waitMs: 2500 },
      signal,
      timeout: 5000,
    });
    return response.data;
  } catch (error: any) {
    if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED' && error?.code !== 'ECONNABORTED') {
      console.warn('Message update check timed out or failed; polling will retry.');
    }
    throw error;
  }
};

export const updateConversationTags = async (id: string, tags: string[]) => {
  try {
    const response = await api.put(`/conversations/${id}/tags`, { tags });
    return response.data;
  } catch (error) {
    console.error('Error updating conversation tags:', error);
    throw error;
  }
};

export const updateConversationLead = async (id: string, isPotentialLead: boolean) => {
  try {
    const response = await api.put(`/conversations/${id}/lead`, { isPotentialLead });
    return response.data;
  } catch (error) {
    console.error('Error updating conversation lead:', error);
    throw error;
  }
};

export const deleteConversation = async (id: string) => {
  try {
    const response = await api.delete(`/conversations/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting conversation:', error);
    throw error;
  }
};

export const getAnalytics = async () => {
  try {
    const response = await api.get('/analytics');
    return response.data;
  } catch (error) {
    console.error('Error fetching analytics:', error);
    throw error;
  }
};

export const getDashboardAnalytics = async (range: string = '7d') => {
  try {
    const response = await api.get(`/analytics/dashboard?range=${range}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching dashboard analytics:', error);
    throw error;
  }
};

export const getSettings = async () => {
  try {
    const response = await api.get('/settings');
    return response.data;
  } catch (error) {
    console.error('Error fetching settings:', error);
    throw error;
  }
};

export const saveSettings = async (settingsData: any) => {
  try {
    const response = await api.post('/settings', settingsData);
    return response.data;
  } catch (error) {
    console.error('Error saving settings:', error);
    throw error;
  }
};

export const getFlows = async () => {
  try {
    const response = await api.get('/flows');
    return response.data;
  } catch (error) {
    console.error('Error fetching flows:', error);
    throw error;
  }
};

export const saveFlows = async (flowData: any, id?: string) => {
  try {
    if (id) {
      const response = await api.put(`/flows/${id}`, flowData);
      return response.data;
    } else {
      const response = await api.post('/flows', flowData);
      return response.data;
    }
  } catch (error) {
    console.error('Error saving flow:', error);
    throw error;
  }
};

export const getActiveConnectionsForFlow = async (flowId: string) => {
  try {
    const response = await api.get(`/flows/${flowId}/active-connections`);
    return response.data;
  } catch (error) {
    console.error('Error fetching active connections for flow:', error);
    throw error;
  }
};

export const getOrganizations = async () => {
  try {
    const response = await api.get('/admin/organizations');
    return response.data;
  } catch (error) {
    console.error('Error fetching organizations:', error);
    throw error;
  }
};

export const createOrganization = async (orgData: any) => {
  try {
    const response = await api.post('/admin/organizations', orgData);
    return response.data;
  } catch (error) {
    console.error('Error creating organization:', error);
    throw error;
  }
};

export const updateOrganization = async (id: string, orgData: any) => {
  try {
    const response = await api.put(`/admin/organizations/${id}`, orgData);
    return response.data;
  } catch (error) {
    console.error('Error updating organization:', error);
    throw error;
  }
};

export const deleteOrganization = async (id: string) => {
  try {
    const response = await api.delete(`/admin/organizations/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting organization:', error);
    throw error;
  }
};

export const updateOrganizationPayment = async (id: string, paymentStatus: string) => {
  try {
    const response = await api.put(`/admin/organizations/${id}/payment`, { paymentStatus });
    return response.data;
  } catch (error) {
    console.error('Error updating payment:', error);
    throw error;
  }
};

export const updateOrganizationNotification = async (id: string, notification: string | null, showPopup: boolean) => {
  try {
    const response = await api.put(`/admin/organizations/${id}/notification`, { notification, showPopup });
    return response.data;
  } catch (error) {
    console.error('Error updating notification:', error);
    throw error;
  }
};

export const getOrganizationNotifications = async () => {
  try {
    const response = await api.get('/admin/organizations/notifications');
    return response.data;
  } catch (error) {
    console.error('Error fetching notifications:', error);
    throw error;
  }
};

export const getLeads = async () => {
  try {
    const response = await api.get('/leads');
    return response.data;
  } catch (error) {
    console.error('Error fetching leads:', error);
    throw error; // Let the component handle the fallback
  }
};

export const getQRStatus = async () => {
  try {
    const response = await api.get('/qr/status');
    return response.data;
  } catch (error) {
    console.error('Error fetching QR status:', error);
    throw error;
  }
};

export const initializeQR = async () => {
  try {
    const response = await api.post('/qr/init');
    return response.data;
  } catch (error) {
    console.error('Error initializing QR:', error);
    throw error;
  }
};

export const logoutQR = async () => {
  try {
    const response = await api.post('/qr/logout');
    return response.data;
  } catch (error) {
    console.error('Error logging out QR:', error);
    throw error;
  }
};

export const getPlatformConnections = async () => {
  try {
    const response = await api.get('/platform/connections');
    return response.data;
  } catch (error) {
    console.error('Error fetching platform connections:', error);
    return [];
  }
};

export const createPlatformConnection = async (data: { platformType: string; displayName: string; config: any }) => {
  try {
    const response = await api.post('/platform/connections', data);
    return response.data;
  } catch (error) {
    console.error('Error creating platform connection:', error);
    throw error;
  }
};

export const startPlatformConnection = async (id: string) => {
  try {
    const response = await api.post(`/platform/connections/${id}/start`);
    return response.data;
  } catch (error) {
    console.error('Error starting platform connection:', error);
    throw error;
  }
};

export const deletePlatformConnection = async (id: string) => {
  try {
    const response = await api.post(`/platform/connections/${id}/delete`);
    return response.data;
  } catch (error) {
    console.error('Error deleting platform connection:', error);
    throw error;
  }
};

export const getMarketingMessagesEligibility = async (id: string) => {
  try {
    const response = await api.get(`/platform/connections/${id}/marketing-eligibility`);
    return response.data;
  } catch (error) {
    console.error('Error fetching MM API eligibility:', error);
    throw error;
  }
};

export const createWhatsAppCloudConnection = async (data: {
  phoneNumberId: string;
  accessToken: string;
  displayName: string;
  webhookVerifyToken?: string;
  phoneNumber?: string;
}) => {
  try {
    const response = await api.post('/platform/whatsapp-cloud', data);
    return response.data;
  } catch (error) {
    console.error('Error creating WhatsApp Cloud connection:', error);
    throw error;
  }
};

export const updateWhatsAppCloudPhone = async (connectionId: string, phoneNumber: string) => {
  try {
    const response = await api.patch(`/platform/connections/${connectionId}/phone`, { phoneNumber });
    return response.data;
  } catch (error) {
    console.error('Error updating WhatsApp Cloud phone number:', error);
    throw error;
  }
};

// Automation / Workflows endpoints
export const getWorkflows = async () => {
  try {
    const response = await api.get('/automation/workflows');
    return response.data;
  } catch (error) {
    console.error('Error fetching workflows:', error);
    throw error;
  }
};

export const getWorkflow = async (id: string) => {
  try {
    const response = await api.get(`/automation/workflows/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching workflow:', error);
    throw error;
  }
};

export const createWorkflow = async (workflowData: any) => {
  try {
    const response = await api.post('/automation/workflows', workflowData);
    return response.data;
  } catch (error) {
    console.error('Error creating workflow:', error);
    throw error;
  }
};

export const updateWorkflow = async (id: string, workflowData: any) => {
  try {
    const response = await api.put(`/automation/workflows/${id}`, workflowData);
    return response.data;
  } catch (error) {
    console.error('Error updating workflow:', error);
    throw error;
  }
};

export const deleteWorkflow = async (id: string) => {
  try {
    const response = await api.delete(`/automation/workflows/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting workflow:', error);
    throw error;
  }
};

export const activateWorkflow = async (id: string) => {
  try {
    const response = await api.post(`/automation/workflows/${id}/activate`);
    return response.data;
  } catch (error) {
    console.error('Error activating workflow:', error);
    throw error;
  }
};

export const deactivateWorkflow = async (id: string) => {
  try {
    const response = await api.post(`/automation/workflows/${id}/deactivate`);
    return response.data;
  } catch (error) {
    console.error('Error deactivating workflow:', error);
    throw error;
  }
};

export const executeWorkflow = async (id: string, triggerEvent: any) => {
  try {
    const response = await api.post(`/automation/workflows/${id}/execute`, { triggerEvent });
    return response.data;
  } catch (error) {
    console.error('Error executing workflow:', error);
    throw error;
  }
};

export const getWorkflowExecutions = async (id: string) => {
  try {
    const response = await api.get(`/automation/workflows/${id}/executions`);
    return response.data;
  } catch (error) {
    console.error('Error fetching workflow executions:', error);
    throw error;
  }
};

export const getExecution = async (id: string) => {
  try {
    const response = await api.get(`/automation/executions/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching execution:', error);
    throw error;
  }
};

export const stopExecution = async (id: string) => {
  try {
    const response = await api.post(`/automation/executions/${id}/stop`);
    return response.data;
  } catch (error) {
    console.error('Error stopping execution:', error);
    throw error;
  }
};

export const getNodeTypes = async () => {
  try {
    const response = await api.get('/automation/nodes');
    return response.data;
  } catch (error) {
    console.error('Error fetching node types:', error);
    throw error;
  }
};

export const getNodeSchema = async (type: string) => {
  try {
    const response = await api.get(`/automation/nodes/${type}/schema`);
    return response.data;
  } catch (error) {
    console.error('Error fetching node schema:', error);
    throw error;
  }
};

export const validateWorkflow = async (workflow: any) => {
  try {
    const response = await api.post('/automation/validate', workflow);
    return response.data;
  } catch (error) {
    console.error('Error validating workflow:', error);
    throw error;
  }
};

export const triggerWorkflows = async (event: any) => {
  try {
    const response = await api.post('/automation/trigger', event);
    return response.data;
  } catch (error) {
    console.error('Error triggering workflows:', error);
    throw error;
  }
};

// Billing endpoints

export const getInvoices = async (tenantId: string) => {
  try {
    const response = await api.get(`/billing/invoices/${tenantId}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching invoices:', error);
    throw error;
  }
};

export const createInvoice = async (data: { tenantId: string; subscriptionId: string; items: any[] }) => {
  try {
    const response = await api.post('/billing/invoices', data);
    return response.data;
  } catch (error) {
    console.error('Error creating invoice:', error);
    throw error;
  }
};

export const payInvoice = async (id: string, paymentMethodId: string) => {
  try {
    const response = await api.post(`/billing/invoices/${id}/pay`, { paymentMethodId });
    return response.data;
  } catch (error) {
    console.error('Error paying invoice:', error);
    throw error;
  }
};

export const getPaymentMethods = async (tenantId: string) => {
  try {
    const response = await api.get(`/billing/payment-methods/${tenantId}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching payment methods:', error);
    throw error;
  }
};

export const addPaymentMethod = async (data: any) => {
  try {
    const response = await api.post('/billing/payment-methods', data);
    return response.data;
  } catch (error) {
    console.error('Error adding payment method:', error);
    throw error;
  }
};

export const setDefaultPaymentMethod = async (id: string, tenantId: string) => {
  try {
    const response = await api.put(`/billing/payment-methods/${id}/default`, { tenantId });
    return response.data;
  } catch (error) {
    console.error('Error setting default payment method:', error);
    throw error;
  }
};

export const getUsage = async () => {
  try {
    const response = await api.get('/billing/usage');
    return response.data;
  } catch (error) {
    console.error('Error fetching usage:', error);
    throw error;
  }
};

// Auth endpoints
export const login = async (email: string, password: string) => {
  try {
    const response = await api.post('/auth/login', { email, password });
    return response.data;
  } catch (error) {
    console.error('Error logging in:', error);
    throw error;
  }
};

export const register = async (data: { email: string; password: string; name: string; organizationName?: string }) => {
  try {
    const response = await api.post('/auth/register', data);
    return response.data;
  } catch (error) {
    console.error('Error registering:', error);
    throw error;
  }
};

export const recoverPassword = async (email: string) => {
  try {
    const response = await api.post('/auth/recover-password', { email });
    return response.data;
  } catch (error) {
    console.error('Error recovering password:', error);
    throw error;
  }
};

export const resetPassword = async (token: string, newPassword: string) => {
  try {
    const response = await api.post('/auth/reset-password', { token, newPassword });
    return response.data;
  } catch (error) {
    console.error('Error resetting password:', error);
    throw error;
  }
};

export const logout = async () => {
  try {
    const response = await api.post('/auth/logout');
    return response.data;
  } catch (error) {
    console.error('Error logging out:', error);
    throw error;
  }
};

// CRM endpoints
export const getCrmClients = async () => {
  try {
    const response = await api.get('/crm/clients');
    return response.data;
  } catch (error) {
    console.error('Error fetching CRM clients:', error);
    throw error;
  }
};

export const createCrmClient = async (data: any) => {
  try {
    const response = await api.post('/crm/clients', data);
    return response.data;
  } catch (error) {
    console.error('Error creating CRM client:', error);
    throw error;
  }
};

export const updateCrmClient = async (id: string, data: any) => {
  try {
    const response = await api.put(`/crm/clients/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating CRM client:', error);
    throw error;
  }
};

export const deleteCrmClient = async (id: string) => {
  try {
    const response = await api.delete(`/crm/clients/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting CRM client:', error);
    throw error;
  }
};

export const getCrmDeals = async () => {
  try {
    const response = await api.get('/crm/deals');
    return response.data;
  } catch (error) {
    console.error('Error fetching CRM deals:', error);
    throw error;
  }
};

export const createCrmDeal = async (data: any) => {
  try {
    const response = await api.post('/crm/deals', data);
    return response.data;
  } catch (error) {
    console.error('Error creating CRM deal:', error);
    throw error;
  }
};

export const updateCrmDeal = async (id: string, data: any) => {
  try {
    const response = await api.put(`/crm/deals/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating CRM deal:', error);
    throw error;
  }
};

export const deleteCrmDeal = async (id: string) => {
  try {
    const response = await api.delete(`/crm/deals/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting CRM deal:', error);
    throw error;
  }
};

export const getCrmPipeline = async () => {
  try {
    const response = await api.get('/crm/pipeline');
    return response.data;
  } catch (error) {
    console.error('Error fetching CRM pipeline:', error);
    throw error;
  }
};

export const getCrmDashboard = async () => {
  try {
    const response = await api.get('/crm/dashboard');
    return response.data;
  } catch (error) {
    console.error('Error fetching CRM dashboard:', error);
    throw error;
  }
};

// Catalogs endpoints
const MOCK_CATALOGS = [
  {
    id: 'mock-cat-1',
    name: 'Productos Destacados',
    description: 'Catálogo de productos más vendidos',
    status: 'active',
    items: [
      { id: 'mock-item-1', title: 'Camiseta Premium', price: '29.99', type: 'image', url: '', description: 'Camiseta de algodón orgánico', media_url: 'https://picsum.photos/seed/shirt/400/400', media_type: 'image' },
      { id: 'mock-item-2', title: 'Taza Personalizada', price: '14.99', type: 'image', url: '', description: 'Taza de cerámica con diseño exclusivo', media_url: 'https://picsum.photos/seed/mug/400/400', media_type: 'image' },
      { id: 'mock-item-3', title: 'Gorra Deportiva', price: '19.99', type: 'image', url: '', description: 'Gorra ajustable transpirable', media_url: 'https://picsum.photos/seed/cap/400/400', media_type: 'image' },
    ],
  },
  {
    id: 'mock-cat-2',
    name: 'Servicios Digitales',
    description: 'Paquetes de servicios online',
    status: 'active',
    items: [
      { id: 'mock-item-4', title: 'Plan Básico', price: '9.99', type: 'image', url: '', description: 'Acceso a contenido básico por 1 mes', media_url: 'https://picsum.photos/seed/basic/400/400', media_type: 'image' },
      { id: 'mock-item-5', title: 'Plan Premium', price: '29.99', type: 'image', url: '', description: 'Acceso ilimitado + soporte prioritario', media_url: 'https://picsum.photos/seed/premium/400/400', media_type: 'image' },
    ],
  },
  {
    id: 'mock-cat-3',
    name: 'Ofertas Especiales',
    description: 'Productos en descuento por tiempo limitado',
    status: 'draft',
    items: [
      { id: 'mock-item-6', title: 'Pack Bienvenida', price: '49.99', type: 'image', url: '', description: 'Kit completo de bienvenida con 3 productos', media_url: 'https://picsum.photos/seed/welcome/400/400', media_type: 'image' },
    ],
  },
];

export const getCatalogs = async () => {
  try {
    const response = await api.get('/catalogs');
    return response.data;
  } catch (error) {
    console.warn('API fallback: using mock catalog data');
    return MOCK_CATALOGS;
  }
};

export const createCatalog = async (data: any) => {
  try {
    const response = await api.post('/catalogs', data);
    return response.data;
  } catch (error) {
    console.error('Error creating catalog:', error);
    throw error;
  }
};

export const updateCatalog = async (id: string, data: any) => {
  try {
    const response = await api.put(`/catalogs/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating catalog:', error);
    throw error;
  }
};

export const deleteCatalog = async (id: string) => {
  try {
    const response = await api.delete(`/catalogs/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting catalog:', error);
    throw error;
  }
};

// ============ Knowledge Base (RAG) endpoints ============
export const getKnowledgeBases = async () => (await api.get('/knowledge/bases')).data;
export const createKnowledgeBase = async (data: { name: string; description?: string }) => (await api.post('/knowledge/bases', data)).data;
export const deleteKnowledgeBase = async (id: string) => (await api.delete('/knowledge/bases/' + id)).data;
export const getKnowledgeDocuments = async (baseId: string) => (await api.get('/knowledge/bases/' + baseId + '/documents')).data;
export const addDocument = async (baseId: string, data: { title: string; content?: string; url?: string; type: string }) => (await api.post('/knowledge/bases/' + baseId + '/documents', data)).data;
export const reindexKnowledgeDocument = async (docId: string) => (await api.post('/knowledge/documents/' + docId + '/reindex')).data;
export const deleteDocument = async (_baseId: string, docId: string) => (await api.delete('/knowledge/documents/' + docId)).data;
export const ragQuery = async (data: { knowledgeBaseId: string; query: string }) => (await api.post('/knowledge/rag', data)).data;

export const simulateKnowledgeBot = async (data: {
  knowledgeBaseId: string;
  query: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  provider?: string;
  model?: string;
  systemPrompt?: string;
  userPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  topK?: number;
  minSimilarity?: number;
  autoHandoff?: boolean;
}) => {
  const response = await api.post('/knowledge/simulate', data);
  return response.data;
};

// ============ AI Provider endpoints ============
export const getAIProviders = async () => (await api.get('/ai/providers')).data;
export const saveAIProvider = async (data: { provider: string; apiKey: string; model: string; baseUrl?: string }) => (await api.post('/ai/providers', data)).data;
export const testAIProvider = async (provider: string) => (await api.post('/ai/providers/' + provider + '/test')).data;
export const deleteAIProvider = async (provider: string) => (await api.delete('/ai/providers/' + provider)).data;

export const uploadProductMedia = async (file: File) => {
  try {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = async () => {
        try {
          const base64Data = reader.result as string;
          // Extract base64 content
          const content = base64Data.split(',')[1];
          const response = await api.post('/catalogs/upload', {
            fileName: file.name,
            contentType: file.type,
            base64Data: content
          });
          resolve(response.data.url);
        } catch (err) {
          console.error('Error uploading to backend:', err);
          reject(err);
        }
      };
      reader.onerror = (error) => {
        console.error('Error reading file:', error);
        reject(error);
      };
    });
  } catch (error) {
    console.error('Error uploading media:', error);
    throw error;
  }
};

export const uploadFlowMedia = async (file: File) => {
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = reject;
  });
  const response = await api.post('/flows/upload-media', {
    fileName: file.name,
    contentType: file.type || 'application/octet-stream',
    base64Data,
  });
  return response.data as { url: string; fileName: string };
};

// ============ Calendar endpoints ============
export const getCalendarEvents = async () => {
  try {
    const response = await api.get('/calendar/events');
    return response.data;
  } catch (error) {
    console.error('Error fetching calendar events:', error);
    throw error;
  }
};

export const createCalendarEvent = async (data: any) => {
  try {
    const response = await api.post('/calendar/events', data);
    return response.data;
  } catch (error) {
    console.error('Error creating calendar event:', error);
    throw error;
  }
};

export const updateCalendarEvent = async (id: string, data: any) => {
  try {
    const response = await api.put(`/calendar/events/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating calendar event:', error);
    throw error;
  }
};

export const deleteCalendarEvent = async (id: string) => {
  try {
    const response = await api.delete(`/calendar/events/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting calendar event:', error);
    throw error;
  }
};

// ============ Business Hours endpoints ============
export const getBusinessHours = async () => {
  try {
    const response = await api.get('/business-hours');
    return response.data;
  } catch (error) {
    console.error('Error fetching business hours:', error);
    throw error;
  }
};

export const createBusinessHour = async (data: any) => {
  try {
    const response = await api.post('/business-hours', data);
    return response.data;
  } catch (error) {
    console.error('Error creating business hour:', error);
    throw error;
  }
};

export const updateBusinessHour = async (id: string, data: any) => {
  try {
    const response = await api.put(`/business-hours/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating business hour:', error);
    throw error;
  }
};

export const deleteBusinessHour = async (id: string) => {
  try {
    const response = await api.delete(`/business-hours/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting business hour:', error);
    throw error;
  }
};

// ============ Promotions endpoints ============
export const getPromotions = async () => {
  try {
    const response = await api.get('/promotions');
    return response.data;
  } catch (error) {
    console.error('Error fetching promotions:', error);
    throw error;
  }
};

export const createPromotion = async (data: any) => {
  try {
    const response = await api.post('/promotions', data);
    return response.data;
  } catch (error) {
    console.error('Error creating promotion:', error);
    throw error;
  }
};

export const updatePromotion = async (id: string, data: any) => {
  try {
    const response = await api.put(`/promotions/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating promotion:', error);
    throw error;
  }
};

export const deletePromotion = async (id: string) => {
  try {
    const response = await api.delete(`/promotions/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting promotion:', error);
    throw error;
  }
};

// ============ Quotes endpoints ============
export const getQuotes = async () => {
  try {
    const response = await api.get('/quotes');
    return response.data;
  } catch (error) {
    console.error('Error fetching quotes:', error);
    throw error;
  }
};

export const createQuote = async (data: any) => {
  try {
    const response = await api.post('/quotes', data);
    return response.data;
  } catch (error) {
    console.error('Error creating quote:', error);
    throw error;
  }
};

export const updateQuote = async (id: string, data: any) => {
  try {
    const response = await api.put(`/quotes/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating quote:', error);
    throw error;
  }
};

export const deleteQuote = async (id: string) => {
  try {
    const response = await api.delete(`/quotes/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting quote:', error);
    throw error;
  }
};

// ============ Orders endpoints ============
export const getOrders = async () => {
  try {
    const response = await api.get('/orders');
    return response.data;
  } catch (error) {
    console.error('Error fetching orders:', error);
    throw error;
  }
};

export const createOrder = async (data: any) => {
  try {
    const response = await api.post('/orders', data);
    return response.data;
  } catch (error) {
    console.error('Error creating order:', error);
    throw error;
  }
};

export const updateOrder = async (id: string, data: any) => {
  try {
    const response = await api.put(`/orders/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating order:', error);
    throw error;
  }
};

export const deleteOrder = async (id: string) => {
  try {
    const response = await api.delete(`/orders/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting order:', error);
    throw error;
  }
};

// ============ Campaigns (mensajes masivos desde Excel) endpoints ============
export const parseCampaignExcel = async (fileName: string, base64Data: string) => {
  try {
    const response = await api.post('/campaigns/parse-excel', { fileName, base64Data });
    return response.data;
  } catch (error) {
    console.error('Error parsing campaign Excel:', error);
    throw error;
  }
};

export const getCampaigns = async () => {
  try {
    const response = await api.get('/campaigns');
    return response.data;
  } catch (error) {
    console.error('Error fetching campaigns:', error);
    throw error;
  }
};

export const getCampaign = async (id: string) => {
  try {
    const response = await api.get(`/campaigns/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching campaign:', error);
    throw error;
  }
};

export const createCampaign = async (data: any) => {
  try {
    const response = await api.post('/campaigns', data);
    return response.data;
  } catch (error) {
    console.error('Error creating campaign:', error);
    throw error;
  }
};

export const updateCampaign = async (id: string, data: any) => {
  try {
    const response = await api.put(`/campaigns/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating campaign:', error);
    throw error;
  }
};

export const sendCampaign = async (id: string) => {
  try {
    const response = await api.post(`/campaigns/${id}/send`);
    return response.data;
  } catch (error) {
    console.error('Error sending campaign:', error);
    throw error;
  }
};

export const pauseCampaign = async (id: string) => {
  try {
    const response = await api.post(`/campaigns/${id}/pause`);
    return response.data;
  } catch (error) {
    console.error('Error pausing campaign:', error);
    throw error;
  }
};

export const resumeCampaign = async (id: string) => {
  try {
    const response = await api.post(`/campaigns/${id}/resume`);
    return response.data;
  } catch (error) {
    console.error('Error resuming campaign:', error);
    throw error;
  }
};

export const deleteCampaign = async (id: string) => {
  try {
    const response = await api.delete(`/campaigns/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting campaign:', error);
    throw error;
  }
};

// ========== REMINDERS ==========
export const parseReminderExcel = async (fileName: string, base64Data: string) => {
  try {
    const response = await api.post('/reminders/parse-excel', { fileName, base64Data });
    return response.data;
  } catch (error) {
    console.error('Error parsing reminder Excel:', error);
    throw error;
  }
};

export const downloadDynamicTemplateExcel = async (variables: string[], templateName?: string): Promise<Blob> => {
  const response = await api.post('/reminders/template-excel-dynamic', { variables, templateName }, { responseType: 'blob' });
  return response.data;
};

export const exportReminderExcel = async (id: string, reminderName?: string): Promise<void> => {
  try {
    const response = await api.get(`/reminders/${id}/export-excel`, { responseType: 'blob' });
    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cleanName = (reminderName || 'recordatorio').toLowerCase().replace(/[^a-z0-9]/g, '_');
    link.download = `reporte_${cleanName}_${new Date().toISOString().split('T')[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error exporting reminder report:', error);
    throw error;
  }
};

export const exportGeneralRemindersExcel = async (): Promise<void> => {
  try {
    const response = await api.get('/reminders/export/general', { responseType: 'blob' });
    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reporte_general_recordatorios_${new Date().toISOString().split('T')[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error exporting general reminders report:', error);
    throw error;
  }
};

export const getAllReminderContacts = async (id: string) => {
  try {
    const response = await api.get(`/reminders/${id}/contacts-all`);
    return response.data;
  } catch (error) {
    console.error('Error fetching all reminder contacts:', error);
    throw error;
  }
};

export const getReminders = async () => {
  try {
    const response = await api.get('/reminders');
    return response.data;
  } catch (error) {
    console.error('Error fetching reminders:', error);
    throw error;
  }
};

export interface ReminderStats {
  validNumbers: number;
  invalidNumbers: number;
  totalContacts: number;
  uniqueClients: number;
  pending: number;
  delivered: number;
  failed: number;
  deliveryRate: number;
  totalReminders: number;
  scheduledReminders: number;
  salesTotal: number;
  vehicles: number;
}

export const getReminderStats = async (): Promise<ReminderStats> => {
  try {
    const response = await api.get('/reminders/stats');
    return response.data;
  } catch (error) {
    console.error('Error fetching reminder stats:', error);
    throw error;
  }
};

export const getReminder = async (id: string) => {
  try {
    const response = await api.get(`/reminders/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching reminder:', error);
    throw error;
  }
};

export interface ReminderReply {
  replied: boolean;
  repliedAt: string | null;
  conversationId: string | null;
}

export const getReminderReplies = async (id: string): Promise<Record<string, ReminderReply>> => {
  try {
    const response = await api.get(`/reminders/${id}/replies`);
    return response.data || {};
  } catch (error) {
    console.error('Error fetching reminder replies:', error);
    return {};
  }
};

export const createReminder = async (data: {
  name: string;
  messageTemplate: string;
  whatsappConnectionId: string | null;
  scheduleType?: string;
  scheduledAt?: string | null;
  recurringCron?: string | null;
  delayMs?: number;
  contacts: Array<{ phone: string; variables: Record<string, string> }>;
  imageBase64?: string | null;
  metaTemplateName?: string;
  metaTemplateLanguage?: string;
}) => {
  try {
    const response = await api.post('/reminders', data);
    return response.data;
  } catch (error) {
    console.error('Error creating reminder:', error);
    throw error;
  }
};

export const updateReminder = async (id: string, data: any) => {
  try {
    const response = await api.put(`/reminders/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating reminder:', error);
    throw error;
  }
};

export const sendReminder = async (id: string) => {
  try {
    const response = await api.post(`/reminders/${id}/send`);
    return response.data;
  } catch (error) {
    console.error('Error sending reminder:', error);
    throw error;
  }
};

export const pauseReminder = async (id: string) => {
  try {
    const response = await api.post(`/reminders/${id}/pause`);
    return response.data;
  } catch (error) {
    console.error('Error pausing reminder:', error);
    throw error;
  }
};

export const resumeReminder = async (id: string) => {
  try {
    const response = await api.post(`/reminders/${id}/resume`);
    return response.data;
  } catch (error) {
    console.error('Error resuming reminder:', error);
    throw error;
  }
};

export const cancelReminder = async (id: string) => {
  try {
    const response = await api.post(`/reminders/${id}/cancel`);
    return response.data;
  } catch (error) {
    console.error('Error cancelling reminder:', error);
    throw error;
  }
};

export const deleteReminder = async (id: string) => {
  try {
    const response = await api.delete(`/reminders/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting reminder:', error);
    throw error;
  }
};

// ========== MESSAGE TEMPLATES ==========
export const getMessageTemplates = async (category?: string) => {
  try {
    const params = category && category !== 'all' ? { category } : {};
    const response = await api.get('/message-templates', { params });
    return response.data;
  } catch (error) {
    console.error('Error fetching message templates:', error);
    throw error;
  }
};

export const getMessageTemplate = async (id: string) => {
  try {
    const response = await api.get(`/message-templates/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error fetching message template:', error);
    throw error;
  }
};

export const getMessageTemplateStats = async () => {
  try {
    const response = await api.get('/message-templates/stats');
    return response.data;
  } catch (error) {
    console.error('Error fetching message template stats:', error);
    throw error;
  }
};

export const createMessageTemplate = async (data: {
  name: string;
  category: string;
  content: string;
}) => {
  try {
    const response = await api.post('/message-templates', data);
    return response.data;
  } catch (error) {
    console.error('Error creating message template:', error);
    throw error;
  }
};

export const updateMessageTemplate = async (id: string, data: {
  name?: string;
  category?: string;
  content?: string;
}) => {
  try {
    const response = await api.put(`/message-templates/${id}`, data);
    return response.data;
  } catch (error) {
    console.error('Error updating message template:', error);
    throw error;
  }
};

export const deleteMessageTemplate = async (id: string) => {
  try {
    const response = await api.delete(`/message-templates/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting message template:', error);
    throw error;
  }
};

// ─── WhatsApp Cloud API — Templates de Meta ────────────────────────────────

/** Obtiene todos los templates de Meta (APPROVED, PENDING, REJECTED…) de una conexión */
export const getConnectionTemplates = async (connectionId: string) => {
  try {
    const response = await api.get(`/platform/connections/${connectionId}/templates`);
    return response.data;
  } catch (error) {
    console.error('Error fetching connection templates:', error);
    throw error;
  }
};

/** Envía un nuevo template a Meta para aprobación */
export const createConnectionTemplate = async (connectionId: string, data: {
  name: string;
  category: string;
  language: string;
  components: any[];
  parameter_format?: 'named' | 'positional';
}) => {
  try {
    const response = await api.post(`/platform/connections/${connectionId}/templates`, data);
    return response.data;
  } catch (error) {
    console.error('Error creating connection template:', error);
    throw error;
  }
};

/** Elimina un template de Meta */
export const deleteConnectionTemplate = async (connectionId: string, templateName: string, templateId?: string) => {
  try {
    const params = templateId ? `?templateId=${templateId}` : '';
    const response = await api.delete(`/platform/connections/${connectionId}/templates/${encodeURIComponent(templateName)}${params}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting connection template:', error);
    throw error;
  }
};

export type ReportSource = 'conversations' | 'campaigns' | 'reminders' | 'leads';
export type ReportMode = 'general' | 'specific';

export interface ReportMetric {
  label: string;
  value: string | number;
  hint?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'datetime' | 'status' | 'tags';
}

export interface ReportSection {
  key: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: Record<string, any>[];
}

export interface GeneralReport {
  mode: 'general';
  source: ReportSource;
  title: string;
  description: string;
  generatedAt: string;
  filters: {
    startDate: string;
    endDate: string;
    status: string;
    channel: string;
    search: string;
  };
  summary: ReportMetric[];
  columns: ReportColumn[];
  rows: Record<string, any>[];
}

export interface DetailReport {
  mode: 'specific';
  source: ReportSource;
  title: string;
  generatedAt: string;
  entity: Record<string, any>;
  summary: ReportMetric[];
  sections: ReportSection[];
}

export interface ReportFilters {
  startDate?: string;
  endDate?: string;
  status?: string;
  channel?: string;
  search?: string;
}

export const getGeneralReport = async (source: ReportSource, filters: ReportFilters = {}): Promise<GeneralReport> => {
  const response = await api.get('/reports/general', { params: { source, ...filters } });
  return response.data;
};

export const getReportDetail = async (source: ReportSource, id: string): Promise<DetailReport> => {
  const response = await api.get(`/reports/${source}/${id}`);
  return response.data;
};

const downloadReportExcel = async (url: string, params: Record<string, string>, fallbackName: string) => {
  const response = await api.get(url, { params, responseType: 'blob' });
  const disposition = response.headers['content-disposition'] || '';
  const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  let fileName = fallbackName;
  try {
    fileName = decodeURIComponent(encodedName || plainName || fallbackName);
  } catch {
    fileName = plainName || fallbackName;
  }
  const blob = new Blob([response.data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(objectUrl);
};

export const exportGeneralReportExcel = async (source: ReportSource, filters: ReportFilters = {}): Promise<void> => {
  await downloadReportExcel(
    '/reports/general',
    { source, format: 'xlsx', ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) },
    `reporte_general_${source}.xlsx`,
  );
};

export const exportSpecificReportExcel = async (source: ReportSource, id: string): Promise<void> => {
  await downloadReportExcel(
    `/reports/${source}/${id}`,
    { format: 'xlsx' },
    `reporte_especifico_${source}.xlsx`,
  );
};

export interface ReconciliationFilters {
  startDate?: string;
  endDate?: string;
  sedeId?: string;
  campaignId?: string;
  phone?: string;
}

export interface ReconciliationFilterOptions {
  sedes: Array<{ id: string; name: string }>;
  campaigns: Array<{ id: string; name: string }>;
}

export interface ReconciliationReport {
  generatedAt: string;
  filters: {
    startDate: string;
    endDate: string;
    sedeId: string;
    campaignId: string;
    phone: string;
  };
  indicators: {
    totalLogicalCommunications: number;
    totalSendAttempts: number;
    totalProviderAccepted: number;
    totalConfirmedDeliveries: number;
    totalDefinitiveFailures: number;
    totalAntispamFailures: number;
    totalRateLimitFailures: number;
    totalTechnicalFailures: number;
    totalPending: number;
    totalDuplicatesIdentified: number;
    avgFrequencyPerRecipient: number;
  };
  reconciliation: {
    rawSentRecords: number;
    confirmedDeliveries: number;
    definitiveFailures: number;
    pendingConfirmation: number;
    mathematicalDifference: number;
    explainedDifference: number;
    unexplainedDifference: number;
    isReconciled: boolean;
    auditStatus: string;
    explanations: Array<{
      category: string;
      count: number;
      description: string;
      verifiableSource: string;
    }>;
  };
  failureClassification: Array<{
    category: string;
    label: string;
    count: number;
    percentage: number;
    remainsAsDeliveryFailure: boolean;
  }>;
  repetitionSummary: {
    logicalDuplicates: number;
    technicalRetries: number;
    repetitiveCommunications: number;
  };
  diagnostics: {
    repetitiveNumbers: Array<{
      phone: string;
      totalAttempts: number;
      uniqueCampaigns: number;
      antispamBlocks: number;
      lastSentAt: string | null;
    }>;
    frequentContents: Array<{
      contentPreview: string;
      contentHash: string;
      sendCount: number;
      uniqueRecipients: number;
      antispamBlocks: number;
    }>;
    campaignsWithAntispam: Array<{
      campaignId: string;
      campaignName: string;
      sourceType: 'campaign' | 'reminder' | 'direct';
      totalAttempts: number;
      delivered: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      failureRate: number;
    }>;
    sedesFailureRates: Array<{
      sedeId: string;
      sedeName: string;
      totalAttempts: number;
      delivered: number;
      failed: number;
      antispamBlocks: number;
      failureRate: number;
    }>;
    periodsWithBlocks: Array<{
      period: string;
      totalAttempts: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      otherFailures: number;
    }>;
    providersRestrictions: Array<{
      provider: string;
      totalAttempts: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      providerRestrictions: number;
      technicalErrors: number;
    }>;
  };
  records: Array<{
    id: string;
    logicalKey: string;
    sourceType: 'campaign' | 'reminder' | 'direct';
    campaignId: string;
    campaignName: string;
    sedeName: string;
    provider: string;
    phone: string;
    messageId: string;
    contentPreview: string;
    attempts: number;
    finalStatus: 'delivered' | 'accepted' | 'failed' | 'pending';
    failureCategory: string | null;
    failureCategoryLabel: string;
    repetitionType: string;
    repetitionTypeLabel: string;
    providerResponse: string;
    sentAt: string | null;
  }>;
}

export const getReconciliationFilterOptions = async (): Promise<ReconciliationFilterOptions> => {
  const { data } = await api.get('/reports/reconciliation/filters');
  return data;
};

export const getReconciliationReport = async (filters: ReconciliationFilters = {}): Promise<ReconciliationReport> => {
  const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''));
  const { data } = await api.get('/reports/reconciliation', { params });
  return data;
};

export const exportReconciliationExcel = async (filters: ReconciliationFilters = {}): Promise<void> => {
  await downloadReportExcel(
    '/reports/reconciliation',
    { format: 'xlsx', ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')) },
    'conciliacion_antispam.xlsx',
  );
};

// ─── Tableros ITV (números válidos / interacciones / ITV aprobado) ──────────

export interface ItvMetrics {
  validNumbers: number;
  interactingCustomers: number;
  customersWithITV: number;
  excludedContacts?: number;
  pendingITV?: number;
  failedITV?: number;
}

export interface ItvRecord {
  id: string;
  organization_id: string;
  contact_id: string | null;
  sede_id: string | null;
  phone_number: string;
  profile_name: string | null;
  is_valid_number: boolean;
  number_invalid_reason: string | null;
  has_interacted: boolean;
  interaction_excluded: boolean;
  interaction_excluded_reason: string | null;
  interacted_at: string | null;
  itv_status: 'pending' | 'passed' | 'failed';
  itv_source: 'counter' | 'coupon' | 'flow' | 'manual' | null;
  itv_coupon_code: string | null;
  itv_origin_answer: string | null;
  itv_validated_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ItvBoard = 'valid' | 'interactions' | 'itv';

export const getItvDashboard = async (sedeId?: string): Promise<ItvMetrics> => {
  const response = await api.get('/itv/dashboard', { params: sedeId ? { sedeId } : {} });
  return response.data;
};

export const getItvRecords = async (params: {
  board?: ItvBoard;
  sedeId?: string;
  search?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{ records: ItvRecord[]; total: number }> => {
  const response = await api.get('/itv/records', { params });
  return response.data;
};

// ─── Sedes (sedes/sucursales de la empresa) ─────────────────────────────────

export interface Sede {
  id: string;
  organization_id: string;
  name: string;
  code: string | null;
  address: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export const getSedes = async (): Promise<Sede[]> => {
  const response = await api.get('/sedes');
  return response.data;
};

export const createSede = async (data: { name: string; code?: string; address?: string; phone?: string }): Promise<Sede> => {
  const response = await api.post('/sedes', data);
  return response.data;
};

export const updateSede = async (id: string, data: Partial<Sede>): Promise<Sede> => {
  const response = await api.put(`/sedes/${id}`, data);
  return response.data;
};

export const deleteSede = async (id: string): Promise<void> => {
  await api.delete(`/sedes/${id}`);
};

export const syncItvRecords = async (): Promise<{ synced: number; skippedFake: number }> => {
  const response = await api.post('/itv/sync');
  return response.data;
};

export const createItvRecord = async (data: Partial<ItvRecord>): Promise<ItvRecord> => {
  const response = await api.post('/itv/records', data);
  return response.data;
};

export const updateItvRecord = async (id: string, data: Partial<ItvRecord>): Promise<ItvRecord> => {
  const response = await api.put(`/itv/records/${id}`, data);
  return response.data;
};

export const deleteItvRecord = async (id: string): Promise<void> => {
  await api.delete(`/itv/records/${id}`);
};

/** Enlace público (token) para que usuarios externos validen su ITV. */
export const getItvPublicLink = async (): Promise<{ token: string; name: string; is_active: boolean }> => {
  const response = await api.get('/itv/public-link');
  return response.data;
};

export const setItvPublicLink = async (isActive: boolean) => {
  const response = await api.patch('/itv/public-link', { is_active: isActive });
  return response.data;
};

/** Consulta pública (sin sesión) del listado ITV por teléfono. */
export const checkItvPublic = async (token: string, phone?: string): Promise<{
  name: string;
  records: Array<{
    profile_name: string;
    phone: string;
    itv_status: string;
    itv_validated_at: string | null;
    passed: boolean;
  }>;
}> => {
  const response = await api.get(`/public-itv/${encodeURIComponent(token)}/records`, {
    params: phone ? { phone } : undefined,
  });
  return response.data;
};

export default api;
