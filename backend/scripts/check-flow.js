require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

(async () => {
  const { data: f } = await sb.from('flows')
    .select('name,is_active,nodes,edges,updated_at')
    .eq('id', '21a70062-f0cf-4568-b379-4c8deadc8aab').single();
  console.log('===', f.name, '| active:', f.is_active, '| updated:', f.updated_at);
  for (const n of f.nodes) console.log('NODE', n.id, '|', n.type, '|', JSON.stringify(n.data).slice(0, 300));
  console.log('EDGES:', (f.edges || []).map(e => e.source + '->' + e.target).join(', '));

  const { data: contacts } = await sb.from('contacts')
    .select('phone_number,bot_state,custom_attributes,updated_at')
    .order('updated_at', { ascending: false }).limit(5);
  for (const c of contacts || []) {
    console.log('CONTACT', c.phone_number, '| state:', c.bot_state, '| attrs:', JSON.stringify(c.custom_attributes).slice(0, 250));
  }
})();
