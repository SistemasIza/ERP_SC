jest.mock('../../core/config/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('openai', () => ({ OpenAI: jest.fn() }));

import { supabase } from '../../core/config/supabase';
import { OpenAI } from 'openai';
import { KnowledgeService } from '../knowledge.service';

const kb = { id: 'kb', organization_id: 'org', embedding_provider: 'gemini', embedding_model: 'gemini-embedding-001', chunk_size: 500, chunk_overlap: 50 };
const vector = Array(1536).fill(0.1);
const embedding = jest.fn();
const tables: Record<string, any> = {};
const builders: Record<string, any> = {};
function builder(table: string): any {
  const result: any = {};
  let operation = '';
  for (const method of ['select', 'eq', 'in', 'is', 'insert', 'update', 'delete']) result[method] = jest.fn(() => {
    if (['insert', 'update', 'delete'].includes(method)) operation = method;
    return result;
  });
  result.single = jest.fn(async () => tables[table]);
  result.then = (resolve: any, reject: any) => Promise.resolve(table === 'knowledge_chunks' && operation === 'delete' ? { error: null } : tables[table]).then(resolve, reject);
  builders[table] = result;
  return result;
}

describe('RAG retrieval and indexing', () => {
  let service: KnowledgeService;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    (OpenAI as unknown as jest.Mock).mockImplementation(() => ({ embeddings: { create: embedding } }));
    embedding.mockResolvedValue({ data: [{ embedding: vector }] });
    tables.knowledge_bases = { data: kb, error: null };
    tables.ai_provider_configs = { data: [
      { provider: 'openai', api_key: 'test-openai' },
      { provider: 'gemini', api_key: 'test-gemini' },
    ], error: null };
    tables.knowledge_documents = { data: { id: 'doc', knowledge_base_id: 'kb', content: 'Horario: lunes a viernes.' }, error: null };
    tables.knowledge_chunks = { data: null, error: null };
    (supabase.from as jest.Mock).mockImplementation(builder);
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: [], error: null });
    service = new KnowledgeService();
  });
  afterEach(() => jest.restoreAllMocks());

  it('rejects cross-organization retrieval before contacting a model', async () => {
    await expect(service.search({ organizationId: 'other', knowledgeBaseId: 'kb', query: 'horario' })).rejects.toThrow('no encontrada');
    expect(embedding).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('uses the pinned Gemini model even when OpenAI is available, and preserves a zero threshold', async () => {
    await service.search({ organizationId: 'org', knowledgeBaseId: 'kb', query: 'horario', minSimilarity: 0 });
    expect(embedding).toHaveBeenCalledWith({ model: 'gemini-embedding-001', input: 'horario', dimensions: 1536 });
    expect(supabase.rpc).toHaveBeenCalledWith('match_knowledge_chunks', expect.objectContaining({
      organization_id: 'org', knowledge_base_id: 'kb', embedding_provider: 'gemini', match_threshold: 0,
    }));
  });

  it('does not silently switch models when the pinned provider is missing', async () => {
    tables.ai_provider_configs.data = [{ provider: 'openai', api_key: 'test' }];
    await expect(service.search({ organizationId: 'org', knowledgeBaseId: 'kb', query: 'horario' })).rejects.toThrow('no está disponible');
    expect(embedding).not.toHaveBeenCalled();
  });

  it('propagates vector-search failures rather than reporting no sources', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({ error: { message: 'missing function' } });
    await expect(service.search({ organizationId: 'org', knowledgeBaseId: 'kb', query: 'horario' })).rejects.toThrow('migración 016');
  });

  it('rejects malformed embeddings before vector search', async () => {
    embedding.mockResolvedValue({ data: [{ embedding: [1, 2] }] });
    await expect(service.search({ organizationId: 'org', knowledgeBaseId: 'kb', query: 'horario' })).rejects.toThrow('1536');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('does not mark a partially indexed document ready when a batch fails', async () => {
    tables.knowledge_chunks.error = { message: 'write failed' };
    await service.indexDocument('doc');
    expect(builders.knowledge_documents.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
    expect(builders.knowledge_documents.update).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }));
  });

  it('stores the embedding profile on indexed chunks and completes the document', async () => {
    await service.indexDocument('doc');
    expect(builders.knowledge_chunks.insert).toHaveBeenCalledWith([expect.objectContaining({
      content: 'Horario: lunes a viernes.',
      metadata: { embedding_provider: 'gemini', embedding_model: 'gemini-embedding-001' },
    })]);
    expect(builders.knowledge_documents.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready', chunk_count: 1, error_message: null }));
  });

  it.each([0, -5, NaN])('rejects invalid chunk size %s without looping', size => {
    expect(() => (service as any).chunkText('contenido', size, 50)).toThrow();
  });
});
