require('dotenv').config();
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const { handleIncomingMessage } = require('../src/modules/bots/engine/flow-core');
const { whatsappCloudService } = require('../src/modules/integrations/platform/whatsappCloudService');
const { supabase } = require('../src/core/config/supabase');

const ORG = 'f1ef0b7a-e1e9-4be4-a994-1d7c0ad09148';
const CONTACT = '9bb4957e-1815-4c77-939c-40a7b011fb21';
const CONV = 'd0ad696e-7f05-421f-97f7-1c762dc19509';
const CONN_ID = 'cbf3730f-9100-4911-90ef-badafe80f7b8';

(async () => {
  const { data: conn } = await supabase.from('platform_connections').select('*').eq('id', CONN_ID).single();
  await whatsappCloudService.initializeConnection(conn);
  const cloudConn = whatsappCloudService['connections'].get(CONN_ID);
  const waService = whatsappCloudService.createServiceAdapter(cloudConn);

  const msg = { type: 'text', text: { body: process.argv[2] || 'hola' }, id: 'sim-real-' + Date.now() };
  await handleIncomingMessage(msg, '51958077827', {
    organizationId: ORG, conversationId: CONV, contactId: CONTACT,
    whatsappConnectionId: CONN_ID,
  }, waService);
  console.log('=== DONE ===');
  process.exit(0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
