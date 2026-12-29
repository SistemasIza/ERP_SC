-- 008_ai_provider_deepseek_gemini.sql
-- Amplía el CHECK de provider en ai_provider_configs para admitir
-- deepseek y gemini (además de los valores existentes).

ALTER TABLE public.ai_provider_configs
  DROP CONSTRAINT IF EXISTS ai_provider_configs_provider_check;

ALTER TABLE public.ai_provider_configs
  ADD CONSTRAINT ai_provider_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'llama', 'deepseek', 'gemini', 'custom'));
