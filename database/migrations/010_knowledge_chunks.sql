-- ============================================================
-- MIGRACIÓN 010: Knowledge - chunks, embeddings (pgvector) y RPCs
-- Requerida para que el módulo RAG / knowledge_retrieval funcione.
-- Ejecutar en Supabase SQL Editor.
-- ============================================================

-- Extensión pgvector (ya disponible en Supabase)
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Chunks de documentos con embedding vectorial (1536 dims =
--    text-embedding-3-small de OpenAI y gemini-embedding-001 con dimensions=1536)
CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  document_id uuid NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  knowledge_base_id uuid NOT NULL REFERENCES public.knowledge_bases(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL DEFAULT 0,
  content text NOT NULL,
  embedding vector(1536),
  metadata jsonb DEFAULT '{}',
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_kb_id
  ON public.knowledge_chunks(knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document_id
  ON public.knowledge_chunks(document_id);

-- Índice aproximado para búsqueda por similitud (coseno). Se construye
-- solo cuando haya suficientes filas; es opcional pero recomendado.
-- CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding
--   ON public.knowledge_chunks USING hnsw (embedding vector_cosine_ops);

-- 2. RPC de búsqueda por similitud coseno (usado por knowledge.service.search)
CREATE OR REPLACE FUNCTION public.match_documents(
  query_embedding vector(1536),
  knowledge_base_id uuid,
  match_threshold float DEFAULT 0.7,
  match_count int DEFAULT 5
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  kb_id uuid,
  chunk_index integer,
  content text,
  metadata jsonb,
  created_at timestamptz,
  similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    kc.id,
    kc.document_id,
    kc.knowledge_base_id AS kb_id,
    kc.chunk_index,
    kc.content,
    kc.metadata,
    kc.created_at,
    (1 - (kc.embedding <=> query_embedding))::float AS similarity
  FROM public.knowledge_chunks kc
  WHERE kc.knowledge_base_id = $2
    AND kc.embedding IS NOT NULL
    AND (1 - (kc.embedding <=> query_embedding)) >= match_threshold
  ORDER BY kc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 3. Historial de consultas RAG (analytics; knowledge.service.ragQuery)
CREATE TABLE IF NOT EXISTS public.rag_query_history (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id text,
  organization_id uuid,
  conversation_id uuid,
  knowledge_base_id uuid,
  query text,
  retrieved_chunks integer DEFAULT 0,
  response_generated boolean DEFAULT false,
  latency_ms integer,
  metadata jsonb DEFAULT '{}',
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rag_query_history_org
  ON public.rag_query_history(organization_id);

-- 4. Mapeo WhatsApp connection -> knowledge base
--    (usado por getKBForWhatsAppConnection / getDefaultKB)
CREATE TABLE IF NOT EXISTS public.whatsapp_kb_mappings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id uuid,
  organization_id uuid,
  whatsapp_connection_id uuid,
  knowledge_base_id uuid NOT NULL REFERENCES public.knowledge_bases(id) ON DELETE CASCADE,
  is_default boolean DEFAULT false,
  priority integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_kb_mappings_conn
  ON public.whatsapp_kb_mappings(whatsapp_connection_id);
CREATE INDEX IF NOT EXISTS idx_wa_kb_mappings_tenant
  ON public.whatsapp_kb_mappings(tenant_id);

-- 5. Columna de error en documentos (knowledge.service la escribe)
ALTER TABLE public.knowledge_documents
  ADD COLUMN IF NOT EXISTS error_message text;

-- 6. RLS: las tablas heredan el esquema; si RLS está activo en el proyecto,
--    estas tablas deben ser accesibles solo vía service_role (backend).
--    Por defecto Supabase las crea sin RLS; el backend usa service role.

-- ============================================================
-- FIN DE MIGRACIÓN 010
-- ============================================================
