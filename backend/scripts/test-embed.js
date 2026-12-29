require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
(async () => {
  console.log('stage: query doc');
  const { data: doc } = await sb.from('knowledge_documents').select('*').eq('id', '2aca81f3-bd6a-4921-acba-ad901ca3b105').single();
  console.log('doc keys:', Object.keys(doc).join(','));
  for (const k of Object.keys(doc)) {
    const v = doc[k];
    console.log(' ', k, typeof v, typeof v === 'string' ? v.length : '');
  }
  const { data: cfg } = await sb.from('ai_provider_configs').select('api_key,base_url').eq('provider','gemini').eq('is_active',true).single();
  console.log('stage: embed test');
  const base = (cfg.base_url || 'https://generativelanguage.googleapis.com/v1beta/openai/').replace(/\/$/, '');
  const res = await fetch(base + '/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.api_key },
    body: JSON.stringify({ model: 'gemini-embedding-001', input: 'test chunk', dimensions: 1536 }),
  });
  const j = await res.json();
  console.log('embed dims:', j.data?.[0]?.embedding?.length, 'status', res.status);
  process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
