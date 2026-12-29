/**
 * Knowledge Retrieval Service
 * Main service for RAG (Retrieval Augmented Generation) system
 */

import { 
  KnowledgeBase, 
  KnowledgeDocument, 
  KnowledgeChunk, 
  WhatsAppKBMapping,
  CreateKnowledgeBaseInput,
  CreateDocumentInput,
  SearchResult,
  RAGQueryOptions,
  RAGResponse 
} from './types/knowledge.types';
import { supabase } from '../core/config/supabase';
import { OpenAI } from 'openai';

export class KnowledgeService {
  private openai: OpenAI | null;
  private indexing = new Map<string, Promise<void>>();

  constructor() {
    this.openai = process.env.OPENAI_API_KEY ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 30000,
      maxRetries: 0,
    }) : null;
  }

  /**
   * Create a new knowledge base
   */
  async createKnowledgeBase(input: CreateKnowledgeBaseInput): Promise<KnowledgeBase> {
    const { data, error } = await supabase
      .from('knowledge_bases')
      .insert({
        organization_id: input.tenantId,
        name: input.name,
        description: input.description,
        chunk_size: input.chunkSize || 500,
        chunk_overlap: input.chunkOverlap ?? 50,
      })
      .select()
      .single();

    if (error) throw new Error(`Error creating knowledge base: ${error.message}`);
    return this.mapKnowledgeBase(data);
  }

  /**
   * Get knowledge bases for a tenant
   */
  async getTenantKnowledgeBases(tenantId: string): Promise<KnowledgeBase[]> {
    const { data, error } = await supabase
      .from('knowledge_bases')
      .select('*')
      .eq('organization_id', tenantId)
      .order('created_at', { ascending: false });

    if (error) throw new Error(`Error fetching knowledge bases: ${error.message}`);
    return (data || []).map(this.mapKnowledgeBase);
  }

  /**
   * Get a knowledge base by ID
   */
  async getKnowledgeBase(id: string): Promise<KnowledgeBase | null> {
    const { data, error } = await supabase
      .from('knowledge_bases')
      .select('*')
      .eq('id', id)
      .single();

    if (error) return null;
    return this.mapKnowledgeBase(data);
  }

  /**
   * Add a document to a knowledge base
   */
  async addDocument(input: CreateDocumentInput): Promise<KnowledgeDocument> {
    // Create document record
    const { data: document, error: docError } = await supabase
      .from('knowledge_documents')
      .insert({
        knowledge_base_id: input.knowledgeBaseId,
        title: input.title,
        content: input.content,
        type: input.contentType || 'text',
        url: input.sourceUrl,
        status: 'processing',
      })
      .select()
      .single();

    if (docError) throw new Error(`Error creating document: ${docError.message}`);

    // Process document asynchronously (chunking and embedding)
    this.indexDocument(document.id)
      .catch(error => console.error('Error processing document:', error));

    return this.mapKnowledgeDocument(document);
  }

  /**
   * Process document: chunk and generate embeddings
   */
  private async processDocument(documentId: string, knowledgeBaseId: string, content: string) {
    try {
      // Get knowledge base settings
      const kb = await this.getKnowledgeBase(knowledgeBaseId);
      if (!kb) throw new Error('Knowledge base not found');

      // Chunk the content
      const chunks = this.chunkText(content, kb.chunkSize, kb.chunkOverlap);

      const embedder = await this.getPinnedEmbedder(kb, true);
      const { error: processingError } = await supabase.from('knowledge_documents')
        .update({ status: 'processing', error_message: null, chunk_count: 0 }).eq('id', documentId);
      if (processingError) throw processingError;

      // Reindexar de forma idempotente: limpiar chunks previos
      const { error: deleteError } = await supabase.from('knowledge_chunks').delete().eq('document_id', documentId);
      if (deleteError) throw deleteError;

      // Embeddings secuenciales por lotes + retry en 429 para no
      // saturar el rate limit del proveedor (Gemini free tier, etc.)
      const BATCH = 10;
      let batchRows: any[] = [];
      for (let index = 0; index < chunks.length; index++) {
        const chunkText = chunks[index];
        const embedding = await this.withEmbeddingRetry(() => embedder.embed(chunkText));

        batchRows.push({
          document_id: documentId,
          knowledge_base_id: knowledgeBaseId,
          chunk_index: index,
          content: chunkText,
          embedding,
          metadata: { embedding_provider: embedder.provider, embedding_model: embedder.model },
        });

        if (batchRows.length >= BATCH || index === chunks.length - 1) {
          const { error } = await supabase.from('knowledge_chunks').insert(batchRows);
          if (error) throw error;
          batchRows = [];
        }

        // Pequeña pausa entre requests para respetar RPM del proveedor
        if (index < chunks.length - 1) {
          await new Promise(r => setTimeout(r, 150));
        }
      }

      // Update document status
      const { error: readyError } = await supabase
        .from('knowledge_documents')
        .update({
          status: 'ready',
          error_message: null,
          chunk_count: chunks.length,
          updated_at: new Date().toISOString()
        })
        .eq('id', documentId);
      if (readyError) throw readyError;

    } catch (error) {
      console.error('Error processing document:', error);
      
      // Update document status to failed
      await supabase
        .from('knowledge_documents')
        .update({ 
          status: 'error',
          error_message: error instanceof Error ? error.message : 'Unknown error',
          updated_at: new Date().toISOString()
        })
        .eq('id', documentId);
    }
  }

  /**
   * Indexa un documento existente: carga su contenido y ejecuta
   * chunking + embeddings. Usado por la ruta POST /documents para
   * procesar documentos creados directamente en knowledge_documents.
   */
  async indexDocument(documentId: string): Promise<void> {
    const active = this.indexing.get(documentId);
    if (active) return active;
    const task = this.loadAndIndexDocument(documentId);
    this.indexing.set(documentId, task);
    try { await task; } finally { this.indexing.delete(documentId); }
  }

  private async loadAndIndexDocument(documentId: string): Promise<void> {
    const { data: doc, error } = await supabase
      .from('knowledge_documents')
      .select('id, knowledge_base_id, content')
      .eq('id', documentId)
      .single();

    if (error || !doc) throw new Error(`Document not found: ${documentId}`);
    if (!doc.content) {
      await supabase
        .from('knowledge_documents')
        .update({ status: 'error', error_message: 'Documento sin contenido de texto', updated_at: new Date().toISOString() })
        .eq('id', documentId);
      return;
    }

    await this.processDocument(documentId, doc.knowledge_base_id, doc.content);
  }

  /**
   * Split text into chunks
   */
  private chunkText(text: string, chunkSize: number, overlap: number): string[] {
    if (!Number.isInteger(chunkSize) || chunkSize < 1 || !Number.isFinite(overlap)) {
      throw new Error('Configuración de fragmentos inválida');
    }
    if (!text.trim()) throw new Error('Documento sin contenido de texto');
    const chunks: string[] = [];
    const safeOverlap = Math.min(Math.max(overlap, 0), Math.max(chunkSize - 1, 0));
    let start = 0;

    while (start < text.length) {
      const end = Math.min(start + chunkSize, text.length);
      chunks.push(text.slice(start, end));
      if (end === text.length) break;
      start = end - safeOverlap;
    }

    return chunks;
  }

  private async getPinnedEmbedder(kb: KnowledgeBase, indexing = false): Promise<{
    provider: string; model: string; embed: (text: string) => Promise<number[]>;
  }> {
    const { data: configs, error } = await supabase.from('ai_provider_configs').select('*')
      .eq('organization_id', kb.tenantId).eq('is_active', true);
    if (error) throw new Error('No se pudieron cargar los proveedores de embeddings');
    let provider = kb.embeddingProvider;
    let model = kb.embeddingModel;
    if (!provider) {
      if (!indexing) throw new Error('Reindexa los documentos para configurar el modelo de embeddings de esta base');
      provider = configs?.some(c => c.provider === 'openai') ? 'openai'
        : configs?.some(c => c.provider === 'gemini') ? 'gemini'
        : this.openai ? 'openai' : undefined;
      if (!provider) throw new Error('Configura OpenAI o Gemini para generar embeddings. El LLM de respuesta puede ser otro proveedor.');
      model = provider === 'openai' ? 'text-embedding-3-small' : 'gemini-embedding-001';
      const { error: pinError } = await supabase.from('knowledge_bases')
        .update({ embedding_provider: provider, embedding_model: model })
        .eq('id', kb.id).is('embedding_provider', null);
      if (pinError) throw new Error('No se pudo fijar el modelo de embeddings. Aplica la migración 016.');
      const pinned = await this.getKnowledgeBase(kb.id);
      if (!pinned?.embeddingProvider) throw new Error('No se pudo leer el modelo de embeddings');
      return this.getPinnedEmbedder(pinned, indexing);
    }
    const config = configs?.find(c => c.provider === provider);
    const client = config?.api_key ? new OpenAI({
      apiKey: config.api_key,
      baseURL: config.base_url || (provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta/openai/' : undefined),
      timeout: 30000, maxRetries: 0,
    }) : provider === 'openai' ? this.openai : null;
    if (!client) throw new Error('El proveedor de embeddings de esta base no está disponible: ' + provider);
    return { provider, model, embed: async (text: string) => {
      const response = await client.embeddings.create({ model, input: text, dimensions: 1536 });
      const vector = response.data?.[0]?.embedding;
      if (!Array.isArray(vector) || vector.length !== 1536 || vector.some(v => !Number.isFinite(v))) {
        throw new Error('El proveedor devolvió un embedding inválido (se requieren 1536 dimensiones)');
      }
      return vector;
    }};
  }

  /**
   * Reintenta una llamada de embedding con backoff exponencial cuando
   * el proveedor responde 429 / quota / rate limit.
   */
  private async withEmbeddingRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
    let lastError: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        const msg = error instanceof Error ? error.message : String(error);
        const retryable = /429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(msg);
        if (!retryable || i === attempts - 1) throw error;
        const waitMs = 2000 * Math.pow(2, i) + Math.floor(Math.random() * 500);
        console.warn(`[Knowledge] Embedding rate limited, retry ${i + 1}/${attempts - 1} en ${waitMs}ms`);
        await new Promise(r => setTimeout(r, waitMs));
      }
    }
    throw lastError;
  }

  /**
   * Search for relevant chunks using vector similarity
   */
  async search(options: RAGQueryOptions): Promise<SearchResult[]> {
    const { knowledgeBaseId, query, topK = 5, minSimilarity = 0.7 } = options;

    if (!options.organizationId) throw new Error('Organization ID requerido');
    if (typeof query !== 'string' || !query.trim() || query.length > 12000) throw new Error('Consulta inválida');
    if (!Number.isInteger(topK) || topK < 1 || topK > 20 || !Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1) {
      throw new Error('Parámetros de búsqueda inválidos');
    }
    const kb = await this.getKnowledgeBase(knowledgeBaseId);
    if (!kb || kb.tenantId !== options.organizationId) throw new Error('Base de conocimiento no encontrada');
    const embedder = await this.getPinnedEmbedder(kb);
    const queryEmbedding = await this.withEmbeddingRetry(() => embedder.embed(query.trim()));

    // Search using pgvector similarity
    const { data, error } = await supabase.rpc('match_knowledge_chunks', {
      organization_id: options.organizationId,
      embedding_provider: embedder.provider,
      embedding_model: embedder.model,
      query_embedding: queryEmbedding,
      knowledge_base_id: knowledgeBaseId,
      match_threshold: minSimilarity,
      match_count: topK
    });

    if (error) {
      console.error('Error searching:', error);
      throw new Error('No se pudo buscar en la base de conocimiento. Verifica la migración 016.');
    }

    // Fetch document details for each chunk — batched to avoid N+1
    const results: SearchResult[] = [];
    if (data && data.length > 0) {
      const documentIds = [...new Set(data.map((m: any) => m.document_id))];
      const { data: documents, error: documentsError } = await supabase
        .from('knowledge_documents')
        .select('*')
        .in('id', documentIds).eq('knowledge_base_id', knowledgeBaseId).eq('status', 'ready');
      if (documentsError) throw new Error('No se pudieron cargar las fuentes de la consulta');

      const docMap = new Map((documents || []).map((d: any) => [d.id, d]));

      for (const match of data) {
        const document = docMap.get(match.document_id);
        if (document) {
          results.push({
            chunk: this.mapKnowledgeChunk(match),
            document: this.mapKnowledgeDocument(document),
            similarity: match.similarity,
          });
        }
      }
    }

    return results;
  }

  /**
   * RAG query: search and generate context
   */
  async ragQuery(options: RAGQueryOptions): Promise<RAGResponse> {
    const startTime = Date.now();
    
    // Search for relevant chunks
    const results = await this.search(options);
    
    // Build context from results
    const context = results
      .map(r => `[Source: ${r.document.title}]\n${r.chunk.content}`)
      .join('\n\n');

    const latency = Date.now() - startTime;

    // Log query for analytics
    await supabase.from('rag_query_history').insert({
      organization_id: options.organizationId,
      conversation_id: options.conversationId,
      knowledge_base_id: options.knowledgeBaseId,
      query: options.query,
      retrieved_chunks: results.length,
      response_generated: false,
      latency_ms: latency,
      metadata: options.metadata || {},
    });

    return {
      query: options.query,
      context,
      sources: results,
      knowledgeBaseId: options.knowledgeBaseId,
    };
  }

  /**
   * Map WhatsApp connection to knowledge base
   */
  async mapWhatsAppToKB(
    tenantId: string,
    whatsappConnectionId: string,
    knowledgeBaseId: string,
    isDefault: boolean = false,
    priority: number = 0
  ): Promise<WhatsAppKBMapping> {
    const { data, error } = await supabase
      .from('whatsapp_kb_mappings')
      .insert({
        organization_id: tenantId,
        whatsapp_connection_id: whatsappConnectionId,
        knowledge_base_id: knowledgeBaseId,
        is_default: isDefault,
        priority: priority,
      })
      .select()
      .single();

    if (error) throw new Error(`Error mapping WhatsApp to KB: ${error.message}`);
    return this.mapWhatsAppKBMapping(data);
  }

  /**
   * Get knowledge base for WhatsApp connection
   */
  async getKBForWhatsAppConnection(whatsappConnectionId: string): Promise<KnowledgeBase | null> {
    const { data, error } = await supabase
      .from('whatsapp_kb_mappings')
      .select('*, knowledge_bases(*)')
      .eq('whatsapp_connection_id', whatsappConnectionId)
      .order('priority', { ascending: false })
      .limit(1)
      .single();

    if (error || !data) return null;
    return this.mapKnowledgeBase(data.knowledge_bases);
  }

  /**
   * Get default knowledge base for tenant
   */
  async getDefaultKB(tenantId: string): Promise<KnowledgeBase | null> {
    const { data, error } = await supabase
      .from('whatsapp_kb_mappings')
      .select('*, knowledge_bases(*)')
      .eq('organization_id', tenantId)
      .eq('is_default', true)
      .limit(1)
      .single();

    if (error || !data) return null;
    return this.mapKnowledgeBase(data.knowledge_bases);
  }

  // Mapping helpers
  private mapKnowledgeBase(data: any): KnowledgeBase {
    return {
      id: data.id,
      tenantId: data.organization_id ?? data.tenant_id,
      name: data.name,
      description: data.description,
      embeddingModel: data.embedding_model,
      embeddingProvider: data.embedding_provider,
      chunkSize: data.chunk_size ?? 500,
      chunkOverlap: data.chunk_overlap ?? 50,
      isActive: data.is_active,
      metadata: data.metadata,
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
    };
  }

  private mapKnowledgeDocument(data: any): KnowledgeDocument {
    return {
      id: data.id,
      knowledgeBaseId: data.knowledge_base_id,
      title: data.title,
      content: data.content,
      contentType: data.type,
      sourceUrl: data.url,
      fileName: data.file_name,
      fileSize: data.file_size,
      metadata: data.metadata,
      status: data.status,
      errorMessage: data.error_message,
      chunkCount: data.chunk_count,
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
    };
  }

  private mapKnowledgeChunk(data: any): KnowledgeChunk {
    return {
      id: data.id,
      documentId: data.document_id,
      knowledgeBaseId: data.knowledge_base_id ?? data.kb_id,
      chunkIndex: data.chunk_index,
      content: data.content,
      embedding: data.embedding,
      metadata: data.metadata,
      createdAt: new Date(data.created_at),
    };
  }

  private mapWhatsAppKBMapping(data: any): WhatsAppKBMapping {
    return {
      id: data.id,
      tenantId: data.tenant_id,
      whatsappConnectionId: data.whatsapp_connection_id,
      knowledgeBaseId: data.knowledge_base_id,
      isDefault: data.is_default,
      priority: data.priority,
      createdAt: new Date(data.created_at),
    };
  }
}

export const knowledgeService = new KnowledgeService();
