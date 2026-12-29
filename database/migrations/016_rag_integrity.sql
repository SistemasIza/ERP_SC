-- Ejecutar después de schema_modules.sql y 010_knowledge_chunks.sql.
BEGIN;
ALTER TABLE public.knowledge_bases
  ADD COLUMN IF NOT EXISTS embedding_provider text,
  ADD COLUMN IF NOT EXISTS embedding_model text;

-- Los vectores anteriores no tienen un modelo verificable: reindexar desde la UI.
UPDATE public.knowledge_documents d
SET status = 'error', error_message = 'Reindexa este documento para verificar su modelo de embeddings.'
WHERE d.status = 'ready' AND NOT EXISTS (
  SELECT 1 FROM public.knowledge_chunks kc WHERE kc.document_id = d.id
    AND kc.metadata->>'embedding_provider' IS NOT NULL
    AND kc.metadata->>'embedding_model' IS NOT NULL
);

CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  query_embedding vector(1536), knowledge_base_id uuid, organization_id uuid,
  embedding_provider text, embedding_model text,
  match_threshold float DEFAULT 0.7, match_count int DEFAULT 5
)
RETURNS TABLE (
  id uuid, document_id uuid, kb_id uuid, chunk_index integer,
  content text, metadata jsonb, created_at timestamptz, similarity float
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, extensions
AS $$
  SELECT kc.id, kc.document_id, kc.knowledge_base_id, kc.chunk_index,
    kc.content, kc.metadata, kc.created_at,
    (1 - (kc.embedding <=> $1))::float
  FROM public.knowledge_chunks kc
  JOIN public.knowledge_bases kb ON kb.id = kc.knowledge_base_id
  JOIN public.knowledge_documents d ON d.id = kc.document_id AND d.knowledge_base_id = kb.id
  WHERE kb.id = $2 AND kb.organization_id = $3 AND d.status = 'ready'
    AND kc.metadata->>'embedding_provider' = $4
    AND kc.metadata->>'embedding_model' = $5
    AND kc.embedding IS NOT NULL
    AND (1 - (kc.embedding <=> $1)) >= $6
  ORDER BY kc.embedding <=> $1
  LIMIT LEAST(GREATEST($7, 1), 20);
$$;

-- Acceso a vectores e historial únicamente desde el backend con service_role.
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_query_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_kb_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON FUNCTION public.match_knowledge_chunks(vector, uuid, uuid, text, text, float, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_knowledge_chunks(vector, uuid, uuid, text, text, float, int) TO service_role;
REVOKE ALL ON FUNCTION public.match_documents(vector, uuid, float, int) FROM PUBLIC, anon, authenticated;
COMMIT;
