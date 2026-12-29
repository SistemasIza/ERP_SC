/**
 * Provider Factory
 * Instancia el provider LLM correcto a partir de la config guardada en
 * ai_provider_configs. Usado por el flow engine (nodo llm) y por el
 * endpoint de prueba de /api/ai/providers.
 */

import { LLMProviderInterface } from './providers/base-provider.interface';
import { LLMConfig } from './types/ai.types';
import { OpenAIProvider } from './providers/openai.provider';
import { AnthropicProvider } from './providers/anthropic.provider';
import { DeepSeekProvider } from './providers/deepseek.provider';
import { GeminiProvider } from './providers/gemini.provider';

export function createProviderInstance(provider: string, config: LLMConfig): LLMProviderInterface {
  switch (provider) {
    case 'openai':
      return new OpenAIProvider(config);
    case 'anthropic':
      return new AnthropicProvider(config);
    case 'deepseek':
      return new DeepSeekProvider(config);
    case 'gemini':
      return new GeminiProvider(config);
    // 'llama' y 'custom' se tratan como APIs compatibles con OpenAI
    // (Groq, Together, Ollama, etc.) usando baseUrl.
    case 'llama':
    case 'custom':
      return new OpenAIProvider(config);
    default:
      throw new Error(`Proveedor LLM no soportado: ${provider}`);
  }
}
