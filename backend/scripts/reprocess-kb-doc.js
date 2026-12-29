// Script one-off: re-procesa un documento de knowledge base (chunking + embeddings).
// Uso: node scripts/reprocess-kb-doc.js <documentId>
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { createClient } = require('@supabase/supabase-js');

const log = (...a) => console.error('[reprocess]', ...a);
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const chunkText = (text, size = 500, overlap = 50) => {
  const chunks = [];
  const safeOverlap = Math.min(Math.max(overlap, 0), Math.max(size - 1, 0));
  let s = 0;
  while (s < text.length) {
    const e = Math.min(s + size, text.length);
    chunks.push(text.slice(s, e));
    if (e === text.length) break;
    s = e - safeOverlap;
  }
  return chunks;
};

const embed = async (text, key, baseUrl) => {
  const base = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai/').replace(/\/$/, '');
  const res = await fetch(base + '/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
    body: JSON.stringify({ model: 'gemini-embedding-001', input: text, dimensions: 1536 }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error('embed ' + res.status + ': ' + JSON.stringify(j).slice(0, 200));
  return j.data[0].embedding;
};

(async () => {
  const docId = process.argv[2];
  if (!docId) { log('Uso: node reprocess-kb-doc.js <documentId>'); process.exit(1); }

  log('query doc...');
  const { data: doc, error: docErr } = await sb
    .from('knowledge_documents').select('*').eq('id', docId).single();
  if (docErr || !doc) { log('doc no encontrado', docErr); process.exit(1); }

  const kb = await sb.from('knowledge_bases')
    .select('chunk_size,chunk_overlap,organization_id').eq('id', doc.knowledge_base_id).single();
  log('kb ok, org:', kb.data?.organization_id);

  let embedFn;
  if (process.env.OPENAI_API_KEY) {
    const OpenAI = require('openai');
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    embedFn = async (t) => (await client.embeddings.create({ model: 'text-embedding-3-small', input: t })).data[0].embedding;
  } else {
    const { data: cfgs } = await sb.from('ai_provider_configs')
      .select('*').eq('organization_id', kb.data.organization_id).eq('is_active', true);
    const g = (cfgs || []).find(c => c.provider === 'gemini');
    const o = (cfgs || []).find(c => c.provider === 'openai');
    if (o) {
      const OpenAI = require('openai');
      const client = new OpenAI({ apiKey: o.api_key });
      embedFn = async (t) => (await client.embeddings.create({ model: 'text-embedding-3-small', input: t })).data[0].embedding;
    } else if (g) {
      embedFn = (t) => embed(t, g.api_key, g.base_url);
    } else {
      log('Sin proveedor de embeddings'); process.exit(1);
    }
  }
  log('embed provider listo');

  const size = kb.data?.chunk_size || 500;
  const ov = kb.data?.chunk_overlap || 50;
  log('content length:', (doc.content || '').length, 'size:', size, 'overlap:', ov);
  const chunks = chunkText(doc.content || '', size, ov);
  log('Chunks a generar:', chunks.length);

  log('borrando chunks previos...');
  await sb.from('knowledge_chunks').delete().eq('document_id', doc.id);

  const rows = [];
  for (let i = 0; i < chunks.length; i++) {
    const emb = await embedFn(chunks[i]);
    rows.push({
      document_id: doc.id,
      knowledge_base_id: doc.knowledge_base_id,
      chunk_index: i,
      content: chunks[i],
      embedding: emb,
      metadata: {},
    });
    if ((i + 1) % 10 === 0) log('  embed ok:', i + 1, '/', chunks.length, 'heap:', Math.round(process.memoryUsage().heapUsed / 1e6) + 'MB');
    // flush cada 10 rows
    if (rows.length >= 10 || i === chunks.length - 1) {
      const batch = rows.splice(0, rows.length);
      const { error } = await sb.from('knowledge_chunks').insert(batch);
      if (error) { log('Error insert batch', error.message); process.exit(1); }
      log('  insert ok, heap:', Math.round(process.memoryUsage().heapUsed / 1e6) + 'MB');
    }
  }

  await sb.from('knowledge_documents').update({
    status: 'ready', chunk_count: chunks.length, updated_at: new Date().toISOString(),
  }).eq('id', doc.id);

  const c = await sb.from('knowledge_chunks').select('id', { count: 'exact', head: true }).eq('document_id', doc.id);
  log('LISTO. Total chunks:', c.count);
  process.exit(0);
})().catch(e => { log('FATAL', e); process.exit(1); });
