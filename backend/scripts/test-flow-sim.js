// Simula handleIncomingMessage con el flujo real y un waService mock que loguea envíos.
require('dotenv').config();
process.env.SUPABASE_URL = process.env.SUPABASE_URL;
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const { handleIncomingMessage } = require('../src/modules/bots/engine/flow-core');

const ORG = 'f1ef0b7a-e1e9-4be4-a994-1d7c0ad09148';
const CONTACT = '9bb4957e-1815-4c77-939c-40a7b011fb21';
const CONV = 'd0ad696e-7f05-421f-97f7-1c762dc19509';

const mockWa = {
  sendTextMessage: async (to, body, opts) => { console.log('>>> SEND TEXT to', to, ':', String(body).slice(0,120)); return { key: { id: 'mock1' } }; },
  sendButtonMessage: async (to, body, buttons, opts) => { console.log('>>> SEND BUTTONS to', to, ':', String(body).slice(0,120), JSON.stringify(buttons)); return { key:{id:'mock2'}, buttonMapping: {} }; },
  sendMediaMessage: async () => ({ key: { id: 'mock3' } }),
};

(async () => {
  const msg = { type: 'text', text: { body: process.argv[2] || 'hola, quiero saber precios' }, id: 'sim-' + Date.now() };
  await handleIncomingMessage(msg, '51958077827', {
    organizationId: ORG, conversationId: CONV, contactId: CONTACT,
    whatsappConnectionId: undefined, senderJid: '51958077827@s.whatsapp.net',
  }, mockWa);
  console.log('=== DONE ===');
  process.exit(0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
