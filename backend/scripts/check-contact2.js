require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

(async () => {
  const { data: c } = await sb.from('contacts')
    .select('id,phone_number,profile_name,bot_state,custom_attributes')
    .eq('id', 'bccea7ed-b172-411e-8d86-f0e817f89a77').single();
  console.log('CONTACT:', JSON.stringify(c, null, 1));

  const { data: msgs } = await sb.from('messages')
    .select('direction,type,content,created_at')
    .eq('conversation_id', '23ca8cfb-15a0-400a-966e-6c9841df2829')
    .order('created_at', { ascending: false }).limit(10);
  console.log('--- últimos mensajes ---');
  for (const m of (msgs || []).reverse()) {
    console.log(m.created_at, m.direction, m.type, JSON.stringify((m.content || '').slice(0, 100)));
  }
})();
