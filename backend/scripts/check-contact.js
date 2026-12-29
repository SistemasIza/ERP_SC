require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const ORG = 'f1ef0b7a-e1e9-4be4-a994-1d7c0ad09148';

(async () => {
  const { data: contacts, error } = await sb.from('contacts')
    .select('id,phone_number,profile_name,bot_state,custom_attributes')
    .eq('organization_id', ORG)
    .limit(8);
  if (error) console.log('contacts error:', error.message);
  for (const c of contacts || []) {
    console.log('CONTACT', c.phone_number, '|', c.profile_name, '| state:', c.bot_state, '| updated:', c.updated_at);
    console.log('  attrs:', JSON.stringify(c.custom_attributes).slice(0, 300));
  }

  // Últimos mensajes de la conversación más reciente
  const { data: convs } = await sb.from('conversations')
    .select('id,contact_id,updated_at')
    .eq('organization_id', ORG)
    .order('updated_at', { ascending: false }).limit(3);
  for (const cv of convs || []) {
    console.log('CONV', cv.id, 'contact:', cv.contact_id, 'updated:', cv.updated_at);
    const { data: msgs } = await sb.from('messages')
      .select('direction,type,content,created_at')
      .eq('conversation_id', cv.id)
      .order('created_at', { ascending: false }).limit(6);
    for (const m of (msgs || []).reverse()) {
      console.log('  ', m.created_at, m.direction, m.type, JSON.stringify((m.content||'').slice(0,90)));
    }
  }
})();
