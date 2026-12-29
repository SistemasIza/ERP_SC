import express from 'express';
import { supabase } from '../../core/config/supabase';
import { multiWhatsAppService } from '../integrations/multiWhatsAppService';
import { whatsappCloudService } from '../integrations/platform/whatsappCloudService';
import { auditLogService } from '../audit/auditLogService';
import { uploadChatMedia, uploadDataUrlToChatMedia } from '../system/mediaService';
import { getMessageChangeVersion, publishMessageChange, waitForMessageChange } from './messageEvents';
import { insertMessage } from '../../core/utils/messageInsert';

const router = express.Router();

const MAX_CONVERSATIONS = 200;
const EVENT_VERSION_SEPARATOR = '|e:';

const normalizeConversationChannel = (value: string): string => {
  const channel = value.toLowerCase().trim();
  const aliases: Record<string, string> = {
    wa: 'whatsapp',
    wsp: 'whatsapp',
    ig: 'instagram',
    tg: 'telegram',
    facebook_messenger: 'messenger',
    fb: 'messenger',
    facebook: 'messenger',
  };
  return aliases[channel] || channel;
};

const safeSearchTerm = (value: string): string => value
  .trim()
  .slice(0, 80)
  .replace(/[\\%_*,()"\n\r\t]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const parseStickerMedia = (content: unknown, mediaUrl?: string | null) => {
  let parsed: any = content;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if ((parsed.type || parsed.media?.type) !== 'sticker') return null;

  const url = parsed.url || parsed.media?.url || mediaUrl;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;

  return {
    url,
    mimeType: parsed.mime_type || parsed.media?.mime_type || 'image/webp',
    content: parsed,
  };
};

// GET /api/conversations
router.get('/', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const requestedLimit = Number.parseInt(req.query.limit as string, 10);
    const requestedOffset = Number.parseInt(req.query.offset as string, 10);
    const limit = Math.min(Math.max(requestedLimit || 30, 1), MAX_CONVERSATIONS);
    const offset = Math.max(requestedOffset || 0, 0);
    const search = safeSearchTerm(String(req.query.search || ''));
    const conversationId = String(req.query.conversationId || '');
    if (conversationId && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(conversationId)) {
      return res.json([]);
    }
    const contactId = String(req.query.contactId || '');
    if (contactId && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(contactId)) {
      return res.json([]);
    }
    const filterStatus = String(req.query.status || 'all');
    const filterChannel = req.query.channel ? normalizeConversationChannel(String(req.query.channel)) : '';
    const includeSummary = req.query.summary === '1';

    const numericSearch = search.replace(/\D/g, '');
    const searchTerms = search
      ? Array.from(new Set([
        search,
        ...(/^[\d\s()+.-]+$/.test(search) && numericSearch ? [numericSearch] : []),
      ]))
      : [];
    const groupFilter = filterStatus === 'groups';
    const needsContactFilter = searchTerms.length > 0 || groupFilter;
    if (offset >= MAX_CONVERSATIONS) return res.json([]);

    const repliedJoin = filterStatus === 'replied' ? 'inner' : 'left';
    const contactJoin = needsContactFilter ? 'contacts!inner' : 'contacts';
    const selectFields = [
      'id, contact_id, last_message_at, status, assigned_to, created_at, platform_type, organization_id',
      `${contactJoin}(phone_number, profile_name, profile_picture, custom_attributes, bot_state)`,
      'assigned_agent:users!conversations_assigned_to_fkey(id, name, email, avatar_url)',
      'latest:messages(id, content, created_at)',
      'last_inbound:messages(id, created_at)',
      `replied:messages!${repliedJoin}(id)`,
    ];
    if (filterStatus === 'unread') selectFields.push('unread:messages!inner(id)');

    const buildQuery = (rowLimit: number): any => {
      let query = supabase
        .from('conversations')
        .select(selectFields.join(', '))
        .eq('organization_id', orgId)
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .order('id', { ascending: false })
        .order('created_at', { referencedTable: 'latest', ascending: false })
        .eq('replied.direction', 'inbound')
        .eq('last_inbound.direction', 'inbound')
        .order('created_at', { referencedTable: 'last_inbound', ascending: false })
        .limit(rowLimit)
        .limit(1, { referencedTable: 'latest' })
        .limit(1, { referencedTable: 'last_inbound' })
        .limit(1, { referencedTable: 'replied' });

      if (conversationId) query = query.eq('id', conversationId);
      if (contactId) query = query.eq('contact_id', contactId);
      if (filterStatus === 'not_replied') query = query.is('replied.id', null);
      if (filterStatus === 'unread') {
        query = query
          .eq('unread.direction', 'inbound')
          .neq('unread.status', 'read')
          .limit(1, { referencedTable: 'unread' });
      }
      if (filterChannel) {
        const channelValues: Record<string, string[]> = {
          whatsapp: ['whatsapp', 'whatsapp_cloud'],
          messenger: ['messenger', 'facebook_messenger', 'facebook'],
        };
        const values = channelValues[filterChannel] || [filterChannel];
        query = values.length === 1 ? query.eq('platform_type', values[0]) : query.in('platform_type', values);
      }
      return query;
    };

    let conversations: any[] = [];
    if (!needsContactFilter) {
      const { data, error } = await buildQuery(limit).range(offset, offset + limit - 1);
      if (error) {
        console.error('[Conversations API] DB Error:', error);
        return res.status(500).json({ error: 'Failed to fetch conversations' });
      }
      conversations = data || [];
    } else {
      const searchBranches: Array<(query: any) => any> = searchTerms.length > 0
        ? searchTerms.flatMap(term => [
          (query: any) => query.ilike('contacts.profile_name', `*${term}*`),
          (query: any) => query.ilike('contacts.phone_number', `*${term}*`),
        ])
        : [(query: any) => query];
      const groupBranches: Array<(query: any) => any> = groupFilter
        ? [
          (query: any) => query.eq('contacts.custom_attributes->>is_group', 'true'),
          (query: any) => query.like('contacts.phone_number', '%-%'),
        ]
        : [(query: any) => query];
      const branchLimit = Math.min(offset + limit, MAX_CONVERSATIONS);
      const results = await Promise.all(searchBranches.flatMap(searchBranch =>
        groupBranches.map(groupBranch => groupBranch(searchBranch(buildQuery(branchLimit))))
      ));
      const firstError = results.find((result: any) => result.error)?.error;
      if (firstError) {
        console.error('[Conversations API] DB Error:', firstError);
        return res.status(500).json({ error: 'Failed to fetch conversations' });
      }
      const merged = new Map<string, any>();
      for (const result of results) {
        for (const conversation of result.data || []) merged.set(conversation.id, conversation);
      }
      conversations = Array.from(merged.values())
        .sort((a, b) =>
          new Date(b.last_message_at || 0).getTime() - new Date(a.last_message_at || 0).getTime()
          || b.id.localeCompare(a.id)
        )
        .slice(offset, offset + limit);
    }
    let pendingChatsCount = 0;
    if (includeSummary) {
      const { count, error } = await supabase
        .from('conversations')
        .select('unread:messages!inner(id)', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('unread.direction', 'inbound')
        .neq('unread.status', 'read');
      if (error) console.warn('[Conversations API] Failed to count pending chats:', error);
      else pendingChatsCount = count || 0;
    }

    if (conversations.length === 0) {
      return res.json(includeSummary ? { conversations: [], pendingChatsCount } : []);
    }

    const convIds = conversations.map((conversation: any) => conversation.id);
    const { data: unreadRows, error: unreadError } = await supabase
      .from('messages')
      .select('conversation_id')
      .eq('organization_id', orgId)
      .in('conversation_id', convIds)
      .eq('direction', 'inbound')
      .neq('status', 'read');

    if (unreadError) {
      console.warn('[Conversations API] Failed to fetch unread counts:', unreadError);
    }
    const unreadMap = new Map<string, number>();
    for (const row of unreadRows || []) {
      unreadMap.set(row.conversation_id, (unreadMap.get(row.conversation_id) || 0) + 1);
    }

    const formattedConversations = conversations.map((conv: any) => {
      const storedPhone = conv.contacts?.phone_number || '';
      const phoneDigits = storedPhone.replace(/\D/g, '');
      const isLidPhone = storedPhone.length > 15 || phoneDigits.length > 15;
      const displayPhone = isLidPhone ? '' : storedPhone;

      return {
        _id: conv.id,
        id: conv.id,
        contactId: {
          id: conv.contact_id,
          _id: conv.contact_id,
          phoneNumber: displayPhone || storedPhone || 'Desconocido',
          name: (conv.contacts?.profile_name && conv.contacts.profile_name !== 'Sin nombre')
            ? conv.contacts.profile_name
            : (displayPhone || storedPhone || 'Sin nombre'),
          profilePicture: conv.contacts?.profile_picture || null,
          tags: Array.isArray(conv.contacts?.custom_attributes?.tags)
            ? conv.contacts.custom_attributes.tags.filter((tag: any) => typeof tag === 'string' && tag.trim())
            : [],
          isPotentialLead: !!conv.contacts?.custom_attributes?.is_potential_lead,
          isGroup: conv.contacts?.custom_attributes?.is_group ||
                   conv.contacts?.phone_number?.includes('-') ||
                   (displayPhone && displayPhone.length > 15)
        },
        lastMessageAt: conv.last_message_at,
        lastInboundAt: conv.last_inbound?.[0]?.created_at || null,
        lastMessageContent: conv.latest?.[0]?.content || 'Sin mensajes',
        hasReplied: (conv.replied?.length || 0) > 0,
        channel: conv.platform_type || 'whatsapp',
        unreadCount: unreadMap.get(conv.id) || 0,
        status: conv.status,
        botState: conv.contacts?.bot_state || 'main_menu',
        flowStatus: conv.contacts?.custom_attributes?.bot_status || null,
        agentAlert: conv.contacts?.custom_attributes?.agent_alert || null,
        handoffDismissed: !!conv.contacts?.custom_attributes?.handoff_alert?.dismissed,
        assignedTo: conv.assigned_to,
        assignedAgent: conv.assigned_agent || null,
        createdAt: conv.created_at
      };
    });

    if (includeSummary) {
      return res.json({ conversations: formattedConversations, pendingChatsCount });
    }

    res.json(formattedConversations);
  } catch (error) {
    console.error('[Conversations API] Error:', error);
    res.status(500).json({ error: 'Failed to fetch conversations' });
  }
});

router.get('/stickers', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { data: storedStickerFiles, error } = await supabase.storage
      .from('chat-media')
      .list(`${orgId}/stickers`, {
        limit: 1000,
        sortBy: { column: 'created_at', order: 'desc' },
      });
    if (error) throw error;

    const stickers = (storedStickerFiles || [])
      .filter(file => file.name.toLowerCase().endsWith('.webp'))
      .map(file => ({
        id: `stored-${file.name}`,
        url: supabase.storage.from('chat-media').getPublicUrl(`${orgId}/stickers/${file.name}`).data.publicUrl,
        mimeType: file.metadata?.mimetype || 'image/webp',
        createdAt: file.created_at || new Date(0).toISOString(),
      }));

    res.json(stickers);
  } catch (error: any) {
    console.error('[Conversations API] Error fetching stickers:', error);
    res.status(500).json({ error: 'No se pudieron cargar los stickers' });
  }
});

router.post('/stickers/save', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const messageId = String(req.body?.messageId || '');
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(messageId)) {
      return res.status(400).json({ error: 'Sticker no válido' });
    }

    const { data: message, error } = await supabase
      .from('messages')
      .select('id, conversation_id, organization_id, direction, type, content, media_url')
      .eq('id', messageId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (error) throw error;
    if (!message || message.direction !== 'inbound' || message.type !== 'image') {
      return res.status(404).json({ error: 'Sticker no encontrado' });
    }

    const sticker = parseStickerMedia(message.content, message.media_url);
    if (!sticker) return res.status(400).json({ error: 'El mensaje no es un sticker' });
    if (!/^image\/webp$/i.test(sticker.mimeType)) {
      return res.status(400).json({ error: 'Formato de sticker no válido' });
    }

    let sourceUrl: URL;
    try {
      sourceUrl = new URL(sticker.url);
    } catch {
      return res.status(400).json({ error: 'Sticker no válido' });
    }

    const sourcePrefix = `/storage/v1/object/public/chat-media/${orgId}/`;
    if (!sourceUrl.pathname.startsWith(sourcePrefix)) {
      return res.status(400).json({ error: 'Sticker no válido' });
    }

    let relativePath: string;
    try {
      relativePath = decodeURIComponent(sourceUrl.pathname.slice(sourcePrefix.length));
    } catch {
      return res.status(400).json({ error: 'Sticker no válido' });
    }
    if (!relativePath || relativePath.split('/').some(part => !part || part === '.' || part === '..')) {
      return res.status(400).json({ error: 'Sticker no válido' });
    }

    const sourcePath = `${orgId}/${relativePath}`;
    const expectedUrl = supabase.storage.from('chat-media').getPublicUrl(sourcePath).data.publicUrl;
    if (expectedUrl !== sticker.url) return res.status(400).json({ error: 'Sticker no válido' });

    const { data: sourceFile, error: downloadError } = await supabase.storage
      .from('chat-media')
      .download(sourcePath);
    if (downloadError || !sourceFile) {
      throw new Error(downloadError?.message || 'No se pudo descargar el sticker');
    }

    const url = await uploadChatMedia({
      buffer: Buffer.from(await sourceFile.arrayBuffer()),
      mimeType: sticker.mimeType,
      organizationId: orgId,
      keyBase: message.id,
      folder: 'stickers',
    });
    const savedAt = new Date().toISOString();
    const content = JSON.stringify({
      ...sticker.content,
      sticker_library_url: url,
      sticker_library_saved_at: savedAt,
    });
    const { error: updateError } = await supabase
      .from('messages')
      .update({ content })
      .eq('id', message.id)
      .eq('organization_id', orgId);
    if (updateError) throw updateError;

    publishMessageChange({
      organizationId: orgId,
      conversationId: message.conversation_id,
      messageId: message.id,
    });
    res.json({ id: message.id, url, mimeType: sticker.mimeType, createdAt: savedAt });
  } catch (error: any) {
    console.error('[Conversations API] Error saving sticker:', error);
    res.status(500).json({ error: 'No se pudo guardar el sticker' });
  }
});

router.delete('/stickers/:stickerId', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const stickerId = String(req.params.stickerId || '');
    const match = stickerId.match(/^stored-(sticker-[a-f0-9]{64}\.webp)$/);
    if (!match) return res.status(400).json({ error: 'Sticker no válido' });

    const fileName = match[1];
    const storagePath = `${orgId}/stickers/${fileName}`;
    const url = supabase.storage.from('chat-media').getPublicUrl(storagePath).data.publicUrl;
    const { data: linkedMessages, error } = await supabase
      .from('messages')
      .select('id, conversation_id, content')
      .eq('organization_id', orgId)
      .ilike('content', `%${url}%`)
      .limit(1000);
    if (error) throw error;

    const { error: removeError } = await supabase.storage.from('chat-media').remove([storagePath]);
    if (removeError) throw removeError;

    for (const message of linkedMessages || []) {
      let parsed: any = message.content;
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed);
        } catch {
          continue;
        }
      }
      if (parsed?.sticker_library_url !== url) continue;

      const content = { ...parsed };
      delete content.sticker_library_url;
      delete content.sticker_library_saved_at;
      const { error: updateError } = await supabase
        .from('messages')
        .update({ content: JSON.stringify(content) })
        .eq('id', message.id)
        .eq('organization_id', orgId);
      if (updateError) throw updateError;

      publishMessageChange({
        organizationId: orgId,
        conversationId: message.conversation_id,
        messageId: message.id,
      });
    }

    res.json({ deleted: true, id: stickerId });
  } catch (error: any) {
    console.error('[Conversations API] Error deleting sticker:', error);
    res.status(500).json({ error: 'No se pudo eliminar el sticker' });
  }
});

router.get('/:id/messages/updates', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const since = String(req.query.since || '');
    const shouldWait = req.query.wait !== '0';
    const waitMs = Math.min(Math.max(Number.parseInt(String(req.query.waitMs || '6000'), 10) || 6000, 1000), 6500);
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.on('close', onClose);
    res.setHeader('Cache-Control', 'no-store');

    const getSnapshot = async () => {
      const { data, error } = await supabase
        .from('messages')
        .select('id, status, created_at')
        .eq('conversation_id', req.params.id)
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      const baseVersion = data ? `${data.created_at}|${data.id}|${data.status || ''}` : '';
      const eventVersion = getMessageChangeVersion(orgId, req.params.id);
      const version = baseVersion || eventVersion
        ? `${baseVersion}${EVENT_VERSION_SEPARATOR}${eventVersion}`
        : '';
      return { version, baseVersion, eventVersion, latest: data || null };
    };

    try {
      const waiting = shouldWait
        ? waitForMessageChange(orgId, req.params.id, waitMs, controller.signal)
        : Promise.resolve<'timeout'>('timeout');
      let snapshot = await getSnapshot();
      const eventIndex = since.lastIndexOf(EVENT_VERSION_SEPARATOR);
      const sinceMessageVersion = eventIndex >= 0 ? since.slice(0, eventIndex) : since;
      const sinceEventVersion = eventIndex >= 0 ? Number(since.slice(eventIndex + EVENT_VERSION_SEPARATOR.length)) : snapshot.eventVersion;
      let changed = snapshot.baseVersion !== sinceMessageVersion || snapshot.eventVersion !== sinceEventVersion;

      if (!changed && shouldWait) {
        const reason = await waiting;
        if (reason === 'event') {
          snapshot = await getSnapshot();
          changed = true;
        }
      }

      if (controller.signal.aborted) return;
      res.json({ changed, version: snapshot.version, latest: snapshot.latest });
    } finally {
      controller.abort();
      res.off('close', onClose);
    }
  } catch (error) {
    if (!(req as any).aborted) {
      console.error('[Conversations] Message update check failed:', error);
      res.status(500).json({ error: 'Failed to check message updates' });
    }
  }
});

// GET /api/conversations/:id/messages
router.get('/:id/messages', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset = parseInt(req.query.offset as string) || 0;
    const eventVersion = getMessageChangeVersion(orgId, req.params.id);

    const { data: messages, error: messagesError } = await supabase
      .from('messages')
      .select('id, content, created_at, direction, type, status')
      .eq('conversation_id', req.params.id)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);
    if (messagesError) throw messagesError;

    // Return in chronological order
    const formattedMessages = (messages || []).reverse().map((msg: any) => ({
      _id: msg.id,
      direction: msg.direction,
      content: msg.content,
      createdAt: msg.created_at,
      type: msg.type,
      status: msg.status
    }));

    if (req.query.markRead !== 'false') {
      void (async () => {
        try {
          await supabase
            .from('messages')
            .update({ status: 'read' })
            .eq('conversation_id', req.params.id)
            .eq('organization_id', orgId)
            .eq('direction', 'inbound')
            .neq('status', 'read');
        } catch (e: any) {
          console.warn('[Conversations] Failed to mark messages as read:', e?.message);
        }
      })();
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Message-Event-Version', String(eventVersion));
    res.json(formattedMessages);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

// PUT /api/conversations/:id/tags — update tags for the conversation contact
router.put('/:id/tags', async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const rawTags = Array.isArray(req.body?.tags) ? req.body.tags : null;
    if (!rawTags) return res.status(400).json({ error: 'tags debe ser un arreglo' });

    const safeTags = Array.from(
      new Set(rawTags.map((t: any) => String(t ?? '').trim()).filter(Boolean))
    ).slice(0, 20);

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id, contact_id, contacts(custom_attributes)')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (convError || !conversation?.contact_id) {
      return res.status(404).json({ error: 'Conversación no encontrada' });
    }

    const currentAttributes = (conversation as any)?.contacts?.custom_attributes || {};
    const { data: updatedContact, error: updateError } = await supabase
      .from('contacts')
      .update({
        custom_attributes: { ...currentAttributes, tags: safeTags },
        last_active_at: new Date().toISOString(),
      })
      .eq('id', conversation.contact_id)
      .eq('organization_id', orgId)
      .select('id, custom_attributes')
      .single();

    if (updateError) {
      console.error('[Conversations] Error updating tags:', updateError);
      return res.status(500).json({ error: 'No se pudieron actualizar las etiquetas' });
    }

    res.json({
      success: true,
      tags: Array.isArray(updatedContact?.custom_attributes?.tags)
        ? updatedContact.custom_attributes.tags
        : safeTags,
    });
  } catch (error) {
    console.error('[Conversations] Error updating tags:', error);
    res.status(500).json({ error: 'Failed to update tags' });
  }
});

// PUT /api/conversations/:id/lead — mark/unmark contact as potential lead
router.put('/:id/lead', async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const isPotentialLead = !!req.body?.isPotentialLead;

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id, contact_id, contacts(custom_attributes)')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (convError || !conversation?.contact_id) {
      return res.status(404).json({ error: 'Conversación no encontrada' });
    }

    const currentAttributes = (conversation as any)?.contacts?.custom_attributes || {};
    const nextAttributes = { ...currentAttributes, is_potential_lead: isPotentialLead };
    if (!isPotentialLead) delete (nextAttributes as any).is_potential_lead;

    const { data: updatedContact, error: updateError } = await supabase
      .from('contacts')
      .update({
        custom_attributes: nextAttributes,
        last_active_at: new Date().toISOString(),
      })
      .eq('id', conversation.contact_id)
      .eq('organization_id', orgId)
      .select('id, custom_attributes')
      .single();

    if (updateError) {
      console.error('[Conversations] Error updating potential lead:', updateError);
      return res.status(500).json({ error: 'No se pudo actualizar el estado de cliente potencial' });
    }

    res.json({
      success: true,
      isPotentialLead: !!updatedContact?.custom_attributes?.is_potential_lead,
    });
  } catch (error) {
    console.error('[Conversations] Error updating potential lead:', error);
    res.status(500).json({ error: 'Failed to update potential lead' });
  }
});

// POST /api/conversations/:id/reactivate-bot — clears contact bot_state (handoff/capture)
// so the bot resumes responding to this conversation.
router.post('/:id/reactivate-bot', async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { data: conversation } = await supabase
      .from('conversations')
      .select('id, contact_id, contacts(custom_attributes)')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (!conversation?.contact_id) {
      return res.status(404).json({ error: 'Conversación no encontrada' });
    }

    const currentAttributes = (conversation as any)?.contacts?.custom_attributes || {};
    const { error } = await supabase
      .from('contacts')
      .update({
        bot_state: null,
        custom_attributes: { ...currentAttributes, flow_history: [], bot_status: null }
      })
      .eq('id', conversation.contact_id)
      .eq('organization_id', orgId);

    if (error) {
      return res.status(500).json({ error: 'No se pudo reactivar el bot' });
    }

    // Auditoría
    auditLogService.log({
      organizationId: orgId,
      userId: (req as any).user?.id,
      userEmail: (req as any).user?.email,
      action: 'REACTIVATE_BOT',
      resourceType: 'conversation',
      resourceId: id,
      details: 'Bot reactivado manualmente en la conversación',
      ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'localhost'
    });

    res.json({ success: true, message: 'Bot reactivado' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reactivate bot' });
  }
});

// POST /api/conversations/:id/dismiss-alert — marca agent_alert como dismissed
// para que las notificaciones de "cambio de ruta" se limpien en todos los agentes.
router.post('/:id/dismiss-alert', async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { data: conversation } = await supabase
      .from('conversations')
      .select('id, contact_id, contacts(custom_attributes, bot_state)')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (!conversation?.contact_id) {
      return res.status(404).json({ error: 'Conversación no encontrada' });
    }

    const currentAttributes = (conversation as any)?.contacts?.custom_attributes || {};
    const agentAlert = currentAttributes.agent_alert;
    const handoffAlert = currentAttributes.handoff_alert;
    // Handoffs antiguos no tienen handoff_alert: se consideran activos si el
    // contacto sigue en bot_state='handoff'.
    const isHandoffPending = (conversation as any)?.contacts?.bot_state === 'handoff';
    const dismissedAt = new Date().toISOString();
    const dismissedBy = (req as any).user?.id || null;

    const nextAttributes = { ...currentAttributes };
    let changed = false;

    if (agentAlert && !agentAlert.dismissed) {
      nextAttributes.agent_alert = {
        ...agentAlert,
        dismissed: true,
        dismissedAt,
        dismissedBy
      };
      changed = true;
    }

    // Alerta de "solicitud de asistente humano": se descarta para que no se
    // vuelva a notificar mientras el contacto siga en bot_state='handoff'.
    // Cuando el bot vuelva a entrar en handoff, flow-core crea un handoff_alert
    // nuevo y la alerta se reactiva.
    if ((handoffAlert && !handoffAlert.dismissed) || (!handoffAlert && isHandoffPending)) {
      nextAttributes.handoff_alert = {
        ...(handoffAlert || {}),
        dismissed: true,
        dismissedAt,
        dismissedBy
      };
      changed = true;
    }

    if (changed) {
      const { error } = await supabase
        .from('contacts')
        .update({ custom_attributes: nextAttributes })
        .eq('id', conversation.contact_id)
        .eq('organization_id', orgId);

      if (error) {
        return res.status(500).json({ error: 'No se pudo descartar la alerta' });
      }
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to dismiss alert' });
  }
});

// POST /api/conversations/:id/send  — send a message to a contact via WhatsApp
// Detecta automáticamente el proveedor: 'whatsapp_cloud' usa Cloud API, resto usa Baileys
router.post('/:id/send', async (req, res) => {
  try {
    const { id } = req.params;
    const { text, mediaUrl, mediaType, caption, location } = req.body;

    const latitude = Number(location?.latitude);
    const longitude = Number(location?.longitude);
    const hasLocation = !!location && Number.isFinite(latitude) && Number.isFinite(longitude);

    if (location && !hasLocation) {
      return res.status(400).json({ error: 'Ubicación inválida: se requieren latitude y longitude numéricos.' });
    }
    if (!text && !mediaUrl && !hasLocation) {
      return res.status(400).json({ error: 'El mensaje o el archivo no pueden estar vacíos' });
    }

    const normalizedMediaType = mediaType ? String(mediaType) : 'image';
    const allowedMediaTypes = ['image', 'video', 'audio', 'document', 'sticker'];
    if (mediaUrl && !allowedMediaTypes.includes(normalizedMediaType)) {
      return res.status(400).json({ error: 'Tipo de archivo no válido' });
    }
    const persistedMediaType = normalizedMediaType === 'sticker' ? 'image' : normalizedMediaType;

    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    // Get conversation with contact phone and JID
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('*, contacts(phone_number, custom_attributes)')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (convError || !conversation) {
      return res.status(404).json({ error: 'Conversación no encontrada' });
    }

    // Obtener el número real del contacto de la conversación.
    // Prioridad: phone_number > whatsapp_jid (de custom_attributes) > external_id de la conversación
    const storedPhone = conversation.contacts?.phone_number;
    const contactJid: string | undefined = (conversation.contacts as any)?.custom_attributes?.whatsapp_jid
      || (conversation as any).external_id;

    let correctedPhone = '';

    if (storedPhone) {
      const cleanPhone = storedPhone.replace(/\D/g, '');
      correctedPhone = cleanPhone;
      console.log(`[Conversations] Using stored phone: ${storedPhone} -> cleaned: ${cleanPhone}`);

      // Si el número tiene 9 dígitos y no empieza con código de país, asumimos que es de Perú
      if (cleanPhone.length === 9 && !cleanPhone.startsWith('51')) {
        correctedPhone = '51' + cleanPhone;
        console.log(`[Conversations] Converted 9-digit number to Peruvian format: ${correctedPhone}`);
      }
    } else if (contactJid) {
      // Extraer número del JID (ej: "51987654321@s.whatsapp.net" -> "51987654321")
      correctedPhone = contactJid.split('@')[0].split(':')[0].replace(/\D/g, '');
      console.log(`[Conversations] No phone_number, extracted from JID: ${contactJid} -> ${correctedPhone}`);
    }

    if (!correctedPhone) {
      return res.status(400).json({ 
        error: 'El contacto no tiene número de teléfono registrado. Puede que este contacto aún no haya enviado un mensaje.' 
      });
    }

    console.log(`[Conversations] Sending to: ${correctedPhone} via provider: ${conversation.platform_type || 'baileys'}`);

    let savedMessage: any;
    let sendResult: any = null;

    // ── ROUTER DE PROVEEDOR ──────────────────────────────────────────────────
    // La conexión Cloud API se identifica por platform_connection_id. Si falta
    // (p.ej. conversación antigua o creada antes de fijar el id), intentamos
    // resolver la conexión Cloud conectada de la organización.
    let cloudConnectionId = conversation.platform_connection_id || null;
    let cloudConn = cloudConnectionId ? whatsappCloudService.getConnection(cloudConnectionId) : undefined;

    if (!cloudConn) {
      try {
        let platformConn: any = null;
        if (cloudConnectionId) {
          const { data } = await supabase
            .from('platform_connections')
            .select('*')
            .eq('id', cloudConnectionId)
            .single();
          platformConn = data;
        } else {
          const { data } = await supabase
            .from('platform_connections')
            .select('*')
            .eq('organization_id', orgId)
            .eq('platform_type', 'whatsapp')
            .eq('status', 'connected')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          platformConn = data;
          if (platformConn?.id) {
            cloudConnectionId = platformConn.id;
            await supabase
              .from('conversations')
              .update({ platform_type: 'whatsapp', platform_connection_id: platformConn.id })
              .eq('id', id)
              .eq('organization_id', orgId);
          }
        }

        if (platformConn) {
          await whatsappCloudService.initializeConnection(platformConn);
          cloudConn = whatsappCloudService.getConnection(platformConn.id);
          cloudConnectionId = platformConn.id;
        }
      } catch (initErr) {
        console.error('[Conversations] Error initializing Cloud connection:', initErr);
      }
    }

    const isCloudConversation = (conversation.platform_type === 'whatsapp_cloud' || conversation.platform_type === 'whatsapp') && !!cloudConnectionId;
    if (isCloudConversation) {
      // ── Cloud API ──────────────────────────────────────────────────────────
      if (!cloudConn) {
        return res.status(503).json({ error: 'La conexión de WhatsApp Cloud API no está disponible. Verifica la conexión en Integraciones.' });
      }
      const adapter = whatsappCloudService.createServiceAdapter(cloudConn);

      if (hasLocation) {
        if (!adapter.sendLocationMessage) {
          return res.status(503).json({ error: 'La conexión no soporta el envío de ubicaciones.' });
        }
        sendResult = await adapter.sendLocationMessage(correctedPhone, {
          latitude,
          longitude,
          name: location.name || 'Ubicación compartida',
          address: location.address || '',
        });
      } else if (mediaUrl) {
        const isBase64 = typeof mediaUrl === 'string' && mediaUrl.startsWith('data:');
        if (isBase64 && adapter.sendMediaBuffer) {
          sendResult = await adapter.sendMediaBuffer(correctedPhone, mediaUrl, {
            type: normalizedMediaType,
            caption: text || caption || '',
            filename: req.body.filename,
          });
        } else {
          sendResult = await adapter.sendMediaMessage(correctedPhone, mediaUrl, {
            type: normalizedMediaType,
            caption: text || caption || '',
          });
        }
      } else {
        sendResult = await adapter.sendTextMessage(correctedPhone, text.trim());
      }
    } else {
      // ── Baileys ────────────────────────────────────────────────────────────
      const connections = (multiWhatsAppService as any).getOrganizationConnections(orgId);
      const activeConn = connections.find((c: any) => c.status === 'connected');

      if (!activeConn) {
        return res.status(503).json({ error: 'WhatsApp no está conectado para esta organización. Por favor conecta el dispositivo primero.' });
      }

      const adapter = (multiWhatsAppService as any).createWaServiceAdapter(activeConn);

      if (hasLocation) {
        sendResult = await adapter.sendLocationMessage(correctedPhone, {
          latitude,
          longitude,
          name: location.name || 'Ubicación compartida',
          address: location.address || '',
        }, { jid: contactJid });
      } else if (mediaUrl) {
        sendResult = await adapter.sendMediaMessage(correctedPhone, mediaUrl, {
          jid: contactJid,
          type: normalizedMediaType,
          caption: text || caption || '',
          filename: req.body.filename,
        });
      } else {
        sendResult = await adapter.sendTextMessage(correctedPhone, text.trim(), { jid: contactJid });
      }
    }
    // ────────────────────────────────────────────────────────────────────────

    // Save message to DB
    const isBase64Media = typeof mediaUrl === 'string' && mediaUrl.startsWith('data:');
    // Extraer el id del proveedor (p.ej. wamid de WhatsApp Cloud API) del resultado
    // del envío. Se persiste en messages.whatsapp_message_id para que el webhook
    // de status (delivered/read/failed) pueda hacer match y actualizar los checks.
    const msgId =
      (sendResult as any)?.messages?.[0]?.id ||
      (sendResult as any)?.id ||
      (sendResult as any)?.key?.id ||
      null;

    // El navegador envía el archivo como base64; guardarlo tal cual en la BD
    // infla cada fila varios MB. Se sube a chat-media y se persiste la URL
    // pública, que sirve tanto para el chat como para el historial.
    let storedMediaUrl = mediaUrl;
    if (mediaUrl && isBase64Media) {
      try {
        storedMediaUrl = await uploadDataUrlToChatMedia(mediaUrl, {
          organizationId: orgId,
          keyBase: msgId || `out-${Date.now()}`,
          filename: req.body.filename,
        });
      } catch (uploadError: any) {
        console.warn('[Conversations] No se pudo subir el adjunto a Storage:', uploadError?.message || uploadError);
      }
    }

    // Contenido normalizado de una ubicación compartida (mismo formato que el
    // que produce el webhook para ubicaciones entrantes).
    const locationContent = hasLocation
      ? {
          type: 'location',
          location: {
            latitude,
            longitude,
            name: location.name || 'Ubicación compartida',
            address: location.address || '',
            url: `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`,
          },
        }
      : null;

    const { data: msg } = await insertMessage({
      organization_id: orgId,
      conversation_id: id,
      contact_id: conversation.contact_id,
      direction: 'outbound',
      type: hasLocation ? 'location' : mediaUrl ? persistedMediaType : 'text',
      sender_type: 'agent',
      whatsapp_message_id: msgId,
      content: hasLocation
        ? JSON.stringify(locationContent)
        : mediaUrl
        ? JSON.stringify({
            url: storedMediaUrl,
            type: normalizedMediaType,
            filename: req.body.filename || 'adjunto',
            caption: (isBase64Media ? req.body.caption : text) || '',
          })
        : (text || '').trim(),
      status: 'sent'
    });

    savedMessage = msg;

    // Update conversation last_message_at
    await supabase
      .from('conversations')
      .update({ last_message_at: new Date().toISOString() })
      .eq('id', id)
      .eq('organization_id', orgId);

    publishMessageChange({ organizationId: orgId, conversationId: id, messageId: savedMessage?.id });

    // El agente respondió → marcar inbound como leídos (fire-and-forget)
    void (async () => {
      try {
        await supabase
          .from('messages')
          .update({ status: 'read' })
          .eq('conversation_id', id)
          .eq('organization_id', orgId)
          .eq('direction', 'inbound')
          .neq('status', 'read');
      } catch (e: any) {
        console.warn('[Conversations] Failed to mark messages as read on reply:', e?.message);
      }
    })();

    res.json({
      _id: savedMessage?.id,
      direction: 'outbound',
      content: hasLocation
        ? locationContent
        : mediaUrl
        ? { url: storedMediaUrl, type: normalizedMediaType, filename: req.body.filename, caption: text }
        : (text || '').trim(),
      createdAt: savedMessage?.created_at,
      type: hasLocation ? 'location' : mediaUrl ? persistedMediaType : 'text',
      status: 'sent'
    });
  } catch (error: any) {
    console.error('Error sending message:', error);
    res.status(500).json({ error: error.message || 'Error al enviar el mensaje' });
  }
});

// POST /api/conversations/start — Inicia una conversación nueva
// Con Cloud API: envía un template aprobado; Con Baileys: envía texto libre
router.post('/start', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { phoneNumber, text, templateName, languageCode, components, templatePreview, connectionId, provider } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({ error: 'El número de teléfono es obligatorio' });
    }

    // Normalizar número
    const cleanPhone = phoneNumber.replace(/\D/g, '');
    const normalizedPhone = (cleanPhone.length === 9 && !cleanPhone.startsWith('51'))
      ? '51' + cleanPhone
      : cleanPhone;

    let conversationPlatformType = 'whatsapp';
    let platformConnectionId: string | null = null;
    let messageContent = '';
    let wamid: string | null = null;

    if (provider === 'whatsapp_cloud' && connectionId) {
      // ── Iniciar con Cloud API (template obligatorio) ──────────────────────
      if (!templateName) {
        return res.status(400).json({ error: 'Se requiere un template para iniciar conversaciones con Cloud API' });
      }

      let cloudConn = whatsappCloudService.getConnection(connectionId);
      if (!cloudConn) {
        // La conexión vive en memoria; tras un reinicio hay que rehidratarla.
        try {
          const { data: platformConn } = await supabase
            .from('platform_connections')
            .select('*')
            .eq('id', connectionId)
            .single();
          if (platformConn) {
            await whatsappCloudService.initializeConnection(platformConn);
            cloudConn = whatsappCloudService.getConnection(connectionId);
          }
        } catch (initErr) {
          console.error('[Conversations/start] Error initializing Cloud connection:', initErr);
        }
      }
      if (!cloudConn) {
        return res.status(503).json({ error: 'Conexión Cloud API no encontrada' });
      }

      const adapter = whatsappCloudService.createServiceAdapter(cloudConn);
      const sendResult = await adapter.sendTemplateMessage!(normalizedPhone, templateName, languageCode || 'es', components || []);
      wamid = sendResult?.messages?.[0]?.id || null;

      conversationPlatformType = 'whatsapp_cloud';
      platformConnectionId = connectionId;
      messageContent = (templatePreview && String(templatePreview).trim())
        || `[Plantilla: ${templateName}]`;
    } else {
      // ── Iniciar con Baileys (texto libre) ─────────────────────────────────
      if (!text) {
        return res.status(400).json({ error: 'Se requiere un mensaje de texto para iniciar la conversación' });
      }

      const connections = (multiWhatsAppService as any).getOrganizationConnections(orgId);
      const activeConn = connections.find((c: any) => c.status === 'connected');

      if (!activeConn) {
        return res.status(503).json({ error: 'WhatsApp (Baileys) no está conectado' });
      }

      const adapter = (multiWhatsAppService as any).createWaServiceAdapter(activeConn);
      await adapter.sendTextMessage(normalizedPhone, text.trim());

      platformConnectionId = activeConn.id || null;
      messageContent = text.trim();
    }

    // El contacto se busca/crea recién después de que el envío fue exitoso: así
    // un template rechazado o una conexión caída no deja contactos fantasma.
    // Un upsert con profile_name fijo borraría el nombre real ya guardado.
    const { data: existingContact } = await supabase
      .from('contacts')
      .select('*')
      .eq('organization_id', orgId)
      .eq('phone_number', normalizedPhone)
      .maybeSingle();

    let contact = existingContact;
    if (contact) {
      await supabase
        .from('contacts')
        .update({ last_active_at: new Date().toISOString() })
        .eq('id', contact.id);
    } else {
      const { data: createdContact } = await supabase
        .from('contacts')
        .insert({
          organization_id: orgId,
          phone_number: normalizedPhone,
          profile_name: 'Sin nombre',
          last_active_at: new Date().toISOString(),
        })
        .select()
        .single();
      contact = createdContact;
    }

    if (!contact) {
      return res.status(500).json({ error: 'No se pudo crear el contacto' });
    }

    // Buscar conversación existente o crear una nueva
    // (.maybeSingle() fallaba con duplicados y creaba conversaciones nuevas)
    const { data: convRows } = await supabase
      .from('conversations')
      .select('*')
      .eq('organization_id', orgId)
      .eq('contact_id', contact.id)
      .eq('platform_type', conversationPlatformType)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1);
    let conversation = convRows && convRows.length > 0 ? convRows[0] : null;

    if (!conversation) {
      const { data: newConv } = await supabase
        .from('conversations')
        .insert({
          organization_id: orgId,
          contact_id: contact.id,
          platform_type: conversationPlatformType,
          platform_connection_id: platformConnectionId,
          status: 'open',
          last_message_at: new Date().toISOString(),
        })
        .select()
        .single();
      conversation = newConv;
    }

    // Guardar el mensaje enviado
    if (conversation) {
      const { error: messageError } = await insertMessage({
        organization_id: orgId,
        conversation_id: conversation.id,
        contact_id: contact.id,
        direction: 'outbound',
        type: 'text',
        sender_type: 'agent',
        whatsapp_message_id: wamid,
        content: messageContent,
        status: 'sent',
      });
      if (messageError) throw messageError;

      await supabase
        .from('conversations')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', conversation.id);
      publishMessageChange({ organizationId: orgId, conversationId: conversation.id });
    }

    res.json({
      success: true,
      conversation,
      contact,
    });
  } catch (error: any) {
    console.error('[Conversations/start] Error:', error);
    res.status(500).json({ error: error.message || 'Error al iniciar la conversación' });
  }
});

// DELETE /api/conversations/:id
router.delete('/:id', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { error } = await supabase
      .from('conversations')
      .delete()
      .eq('id', req.params.id)
      .eq('organization_id', orgId);

    if (error) throw error;
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting conversation:', error);
    res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

// GET /api/contacts - Get all contacts with platform info
router.get('/contacts', async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const limit = Math.min(parseInt(req.query.limit as string) || 100, 500);
    const offset = parseInt(req.query.offset as string) || 0;

    const { data: contacts, error } = await supabase
      .from('contacts')
      .select('*')
      .eq('organization_id', orgId)
      .order('last_active_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('Error fetching contacts:', error);
      return res.status(500).json({ error: 'Failed to fetch contacts' });
    }

    // Log para debug: ver qué datos están llegando
    if (contacts && contacts.length > 0) {
      console.log('[Contacts API] First contact:', contacts[0]);
    }

    // Las etiquetas viven en custom_attributes.tags (JSONB) porque la tabla
    // contacts no tiene columna propia. Se exponen también como `tags`.
    const normalizedContacts = (contacts || []).map((contact: any) => ({
      ...contact,
      tags: Array.isArray(contact.custom_attributes?.tags)
        ? contact.custom_attributes.tags.filter((tag: any) => typeof tag === 'string' && tag.trim())
        : [],
    }));

    res.json(normalizedContacts);
  } catch (error) {
    console.error('Error fetching contacts:', error);
    res.status(500).json({ error: 'Failed to fetch contacts' });
  }
});

export default router;


