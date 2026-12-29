import { normalizeConversationHistory, contextualizeKnowledgeQuery, CONVERSATION_INSTRUCTIONS } from '../../knowledge/conversation-context';
import { Router, Request, Response } from 'express';
import { supabase } from '../../core/config/supabase';
import { knowledgeService } from '../../knowledge/knowledge.service';
import { createProviderInstance } from '../../ai/providerFactory';

import { RAG_INSTRUCTIONS, RAG_HANDOFF_INSTRUCTIONS, RAG_NO_ANSWER } from '../../knowledge/rag-prompts';

const router = Router();

const getOrgId = (req: Request): string | null => {
  const orgId = (req as any).organizationId;
  return orgId || null;
};

// GET /api/knowledge/bases
router.get('/bases', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { data, error } = await supabase
      .from('knowledge_bases')
      .select('*, knowledge_documents(count)')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching knowledge bases:', error);
      return res.status(500).json({ error: 'Failed to fetch knowledge bases' });
    }

    const formatted = (data || []).map((kb: any) => ({
      id: kb.id,
      name: kb.name,
      description: kb.description || '',
      documentCount: kb.knowledge_documents?.[0]?.count || 0,
      chunkSize: kb.chunk_size ?? 500,
      chunkOverlap: kb.chunk_overlap ?? 50,
      createdAt: kb.created_at,
      updatedAt: kb.updated_at,
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Error fetching knowledge bases:', err);
    res.status(500).json({ error: 'Failed to fetch knowledge bases' });
  }
});

// POST /api/knowledge/bases
router.post('/bases', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { name, description } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'El nombre es requerido' });
    }

    const { data, error } = await supabase
      .from('knowledge_bases')
      .insert({
        organization_id: orgId,
        name: name.trim(),
        description: description || null,
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating knowledge base:', error);
      return res.status(500).json({ error: 'Failed to create knowledge base' });
    }

    res.status(201).json({
      id: data.id,
      name: data.name,
      description: data.description || '',
      documentCount: 0,
      chunkSize: data.chunk_size ?? 500,
      chunkOverlap: data.chunk_overlap ?? 50,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    });
  } catch (err) {
    console.error('Error creating knowledge base:', err);
    res.status(500).json({ error: 'Failed to create knowledge base' });
  }
});

// DELETE /api/knowledge/bases/:id
router.delete('/bases/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { id } = req.params;

    const { data: base, error: baseError } = await supabase
      .from('knowledge_bases')
      .select('id')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (baseError || !base) {
      return res.status(404).json({ error: 'Base de conocimiento no encontrada' });
    }

    const { error } = await supabase
      .from('knowledge_bases')
      .delete()
      .eq('id', id)
      .eq('organization_id', orgId);

    if (error) {
      console.error('Error deleting knowledge base:', error);
      return res.status(500).json({ error: 'Failed to delete knowledge base' });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting knowledge base:', err);
    res.status(500).json({ error: 'Failed to delete knowledge base' });
  }
});

// GET /api/knowledge/bases/:id/documents
router.get('/bases/:id/documents', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { id } = req.params;

    const { data: base, error: baseError } = await supabase
      .from('knowledge_bases')
      .select('id')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (baseError || !base) {
      return res.status(404).json({ error: 'Base de conocimiento no encontrada' });
    }

    const { data, error } = await supabase
      .from('knowledge_documents')
      .select('*')
      .eq('knowledge_base_id', id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching knowledge documents:', error);
      return res.status(500).json({ error: 'Failed to fetch documents' });
    }

    const formatted = (data || []).map((doc: any) => ({
      id: doc.id,
      title: doc.title,
      type: doc.type || 'text',
      status: doc.status || 'ready',
      chunkCount: doc.chunk_count || 0,
      errorMessage: doc.error_message || null,
      content: doc.content || '',
      url: doc.url || '',
      createdAt: doc.created_at,
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Error fetching knowledge documents:', err);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

// POST /api/knowledge/bases/:id/documents
router.post('/bases/:id/documents', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { id } = req.params;
    const { title, content, url, type } = req.body || {};

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'El título es requerido' });
    }

    const { data: base, error: baseError } = await supabase
      .from('knowledge_bases')
      .select('id')
      .eq('id', id)
      .eq('organization_id', orgId)
      .single();

    if (baseError || !base) {
      return res.status(404).json({ error: 'Base de conocimiento no encontrada' });
    }

    if (typeof content !== 'string' || !content.trim() || content.length > 500000) {
      return res.status(400).json({ error: 'Agrega el contenido de texto del documento (máximo 500000 caracteres). Las URL se guardan como referencia, no se descargan.' });
    }
    if (type && !['text', 'url', 'file'].includes(type)) return res.status(400).json({ error: 'Tipo de documento inválido' });
    const docType = type || 'text';
    const { data, error } = await supabase
      .from('knowledge_documents')
      .insert({
        knowledge_base_id: id,
        title: title.trim(),
        type: docType,
        content: content || null,
        url: url || null,
        status: 'processing',
        chunk_count: 0,
      })
      .select()
      .single();

    if (error) {
      console.error('Error adding document:', error);
      return res.status(500).json({ error: 'Failed to add document' });
    }

    // Indexar en background: chunking + embeddings (pgvector)
    knowledgeService.indexDocument(data.id).catch((err) => {
      console.error(`[Knowledge] Error indexing document ${data.id}:`, err);
    });

    res.status(201).json({
      id: data.id,
      title: data.title,
      type: data.type || 'text',
      status: data.status || 'ready',
      chunkCount: data.chunk_count || 0,
      content: data.content || '',
      url: data.url || '',
      createdAt: data.created_at,
    });
  } catch (err) {
    console.error('Error adding document:', err);
    res.status(500).json({ error: 'Failed to add document' });
  }
});

// Reindexación explícita de documentos existentes, limitada a su organización.
router.post('/documents/:id/reindex', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });
    const { data: doc } = await supabase.from('knowledge_documents').select('id, knowledge_base_id, content')
      .eq('id', req.params.id).maybeSingle();
    const { data: base } = await supabase.from('knowledge_bases').select('id')
      .eq('id', doc?.knowledge_base_id).eq('organization_id', orgId).maybeSingle();
    if (!doc || !base) return res.status(404).json({ error: 'Documento no encontrado' });
    if (!doc.content?.trim()) return res.status(400).json({ error: 'El documento no tiene texto. Vuelve a agregarlo con su contenido.' });
    const { error } = await supabase.from('knowledge_documents').update({ status: 'processing', error_message: null }).eq('id', doc.id);
    if (error) throw error;
    void knowledgeService.indexDocument(doc.id).catch(err => console.error('[Knowledge] Reindex failed:', err));
    return res.status(202).json({ status: 'processing' });
  } catch (err) {
    return res.status(500).json({ error: 'No se pudo reindexar el documento' });
  }
});

// DELETE /api/knowledge/documents/:id
router.delete('/documents/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { id } = req.params;

    // Verificar que el documento pertenezca a una base de la organización
    const { data: doc, error: docError } = await supabase
      .from('knowledge_documents')
      .select('knowledge_base_id')
      .eq('id', id)
      .single();

    if (docError || !doc) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }

    const { data: base } = await supabase
      .from('knowledge_bases')
      .select('id')
      .eq('id', doc.knowledge_base_id)
      .eq('organization_id', orgId)
      .single();

    if (!base) {
      return res.status(403).json({ error: 'No autorizado' });
    }

    const { error } = await supabase
      .from('knowledge_documents')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Error deleting document:', error);
      return res.status(500).json({ error: 'Failed to delete document' });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting document:', err);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});

// POST /api/knowledge/rag
router.post('/rag', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { knowledgeBaseId, query } = req.body || {};
    if (!knowledgeBaseId || typeof query !== 'string' || !query.trim() || query.length > 12000) {
      return res.status(400).json({ error: 'knowledgeBaseId y query son requeridos' });
    }

    const { data: base, error: baseError } = await supabase
      .from('knowledge_bases')
      .select('id')
      .eq('id', knowledgeBaseId)
      .eq('organization_id', orgId)
      .single();

    if (baseError || !base) {
      return res.status(404).json({ error: 'Base de conocimiento no encontrada' });
    }

    // Búsqueda semántica real: embeddings + pgvector (match_documents)
    const response = await knowledgeService.ragQuery({
      knowledgeBaseId,
      organizationId: orgId,
      query: query.trim(),
      topK: 5,
      minSimilarity: 0.5,
      metadata: { tenantId: orgId },
    });

    const sources = response.sources.map((s: any) => ({
      title: s.document?.title || 'Documento',
      content: s.chunk?.content || '',
      similarity: s.similarity,
    }));

    res.json({
      context: sources.length > 0
        ? 'Información relevante encontrada en la base de conocimiento:\n'
          + sources.map((s: any) => `[${s.title}] (similitud ${(s.similarity * 100).toFixed(0)}%)\n${s.content}`).join('\n\n')
        : 'No se encontró información relevante en la base de conocimiento para esa consulta.',
      sources,
      query,
      knowledgeBaseId,
    });
  } catch (err) {
    console.error('Error in RAG query:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to run RAG query' });
  }
});

// POST /api/knowledge/simulate
// Simula el pipeline completo del bot (RAG + LLM) sin WhatsApp.
// Body: { knowledgeBaseId, query, provider?, model?, systemPrompt?,
//         userPrompt?, temperature?, maxTokens?, topK?, minSimilarity?, autoHandoff? }
router.post('/simulate', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const {
      knowledgeBaseId, query, provider, model, systemPrompt, userPrompt,
      temperature, maxTokens, topK, minSimilarity, autoHandoff, history: rawHistory,
    } = req.body || {};

    if (!knowledgeBaseId || typeof query !== 'string' || !query.trim() || query.length > 12000) {
      return res.status(400).json({ error: 'knowledgeBaseId y query son requeridos' });
    }

    const { data: base, error: baseError } = await supabase.from('knowledge_bases')
      .select('id').eq('id', knowledgeBaseId).eq('organization_id', orgId).maybeSingle();
    if (baseError || !base) return res.status(404).json({ error: 'Base de conocimiento no encontrada' });
    if ((topK !== undefined && (!Number.isInteger(topK) || topK < 1 || topK > 20)) ||
        (minSimilarity !== undefined && (typeof minSimilarity !== 'number' || !Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1)) ||
        (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) ||
        (maxTokens !== undefined && (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 16000))) {
      return res.status(400).json({ error: 'Parámetros de generación o búsqueda inválidos' });
    }
    if (rawHistory !== undefined && (!Array.isArray(rawHistory) || rawHistory.length > 40 || rawHistory.some((turn: any) =>
      !turn || !['user', 'assistant'].includes(turn.role) || typeof turn.content !== 'string' || turn.content.length > 12000))) {
      return res.status(400).json({ error: 'Historial de conversación inválido' });
    }
    const history = normalizeConversationHistory(rawHistory);
    // 2. LLM: resolver provider configurado (el pedido o el primero activo)
    const { data: configs } = await supabase
      .from('ai_provider_configs')
      .select('*')
      .eq('organization_id', orgId)
      .eq('is_active', true);

    const wanted = provider || '';
    let llmCfg = wanted
      ? (configs || []).find((c: any) => c.provider === wanted)
      : null;
    if (!wanted) llmCfg = (configs || [])[0];

    const retrievalQuery = llmCfg?.api_key
      ? await contextualizeKnowledgeQuery(query.trim(), history, llmCfg, model)
      : query.trim();
    // Interpretar referencias antes de buscar los documentos.

    const ragResponse = await knowledgeService.ragQuery({
      knowledgeBaseId,
      organizationId: orgId,
      query: retrievalQuery,
      topK: topK ?? 3,
      minSimilarity: minSimilarity ?? 0.65,
      metadata: { tenantId: orgId },
    });

    const sources = ragResponse.sources.map((s: any) => ({
      title: s.document?.title || 'Documento',
      content: s.chunk?.content || '',
      similarity: s.similarity,
    }));

    if (!llmCfg?.api_key) {
      return res.json({
        answer: null,
        escalated: false,
        noProvider: true,
        context: ragResponse.context,
        sources,
        query,
        knowledgeBaseId,
      });
    }

    const interpolate = (tpl: string, vars: Record<string, string>) =>
      (tpl || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => vars[k] ?? m);

    const vars: Record<string, string> = {
      message: query.trim(),
      user_input: query.trim(),
      rag_context: ragResponse.context,
    };

    let sysPrompt = interpolate(
      systemPrompt || 'Eres un asistente útil. Responde usando solo el contexto proporcionado.',
      vars
    );
    let usrPrompt = interpolate(userPrompt || '{{message}}', vars);

    if (!usrPrompt.includes(ragResponse.context) && ragResponse.context) {
      usrPrompt += `\n\nContexto de la base de conocimiento:\n${ragResponse.context}`;
    }

    sysPrompt += '\n\n' + CONVERSATION_INSTRUCTIONS + '\n\n' + RAG_INSTRUCTIONS;
    usrPrompt += '\n\nConsulta interpretada para la búsqueda: ' + retrievalQuery;
    if (autoHandoff) sysPrompt += '\n' + RAG_HANDOFF_INSTRUCTIONS;
    if (sources.length === 0) {
      return res.json({ answer: autoHandoff ? null : RAG_NO_ANSWER, escalated: !!autoHandoff,
        noProvider: false, context: '', sources, query, knowledgeBaseId });
    }

    const llm = createProviderInstance(llmCfg.provider, {
      provider: llmCfg.provider,
      apiKey: llmCfg.api_key,
      defaultModel: llmCfg.default_model,
      baseUrl: llmCfg.base_url || undefined,
      maxRetries: 2,
      timeout: 30000,
    });

    const completion = await llm.generateCompletion({
      provider: llmCfg.provider,
      model: model || llmCfg.default_model,
      messages: [
        { role: 'system', content: sysPrompt },
        ...history,
        { role: 'user', content: usrPrompt },
      ],
      temperature: temperature ?? 0.2,
      maxTokens: maxTokens || 400,
    });

    const reply = (completion.content || '').trim();
    if (!reply) throw new Error('El proveedor devolvió una respuesta vacía');
    const escalated = !!(autoHandoff && /^DERIVAR\b/i.test(reply));

    res.json({
      answer: escalated ? null : reply,
      escalated,
      noProvider: false,
      retrievalQuery,
      provider: llmCfg.provider,
      model: model || llmCfg.default_model,
      context: ragResponse.context,
      sources,
      query,
      knowledgeBaseId,
    });
  } catch (err: any) {
    console.error('Error in simulate:', err);
    res.status(500).json({ error: err?.message || 'Failed to simulate' });
  }
});

export default router;
