import { supabase } from '../config/supabase';

// Las columnas sender_type/flow_id en `messages` se agregan con la migración
// add_message_origin_columns_to_messages.sql. Mientras la migración no se haya
// ejecutado, los inserts fallarían con "column does not exist" y el mensaje se
// perdería del historial. Este helper reintenta sin esas columnas cuando eso
// ocurre y cachea el resultado para no pagar el reintento en cada mensaje.
let originColumnsAvailable: boolean | null = null;

const isMissingColumnError = (error: any) =>
  !!error && (error.code === '42703' || /column .* does not exist|schema cache/i.test(error.message || ''));

export const insertMessage = async (payload: any) => {
  const run = (body: any) =>
    supabase.from('messages').insert(body).select().single();

  if (originColumnsAvailable === false) {
    const { sender_type, flow_id, ...rest } = payload || {};
    return run(rest);
  }

  const result = await run(payload);
  if (result.error && isMissingColumnError(result.error) && payload && typeof payload === 'object') {
    const { sender_type, flow_id, ...rest } = payload;
    originColumnsAvailable = false;
    console.warn('[Messages] Columnas sender_type/flow_id no existen. Ejecuta la migración add_message_origin_columns_to_messages.sql. Reintentando insert sin ellas.');
    return run(rest);
  }
  if (!result.error) originColumnsAvailable = true;
  return result;
};
