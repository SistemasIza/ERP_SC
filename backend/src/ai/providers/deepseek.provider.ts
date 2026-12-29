/**
 * DeepSeek Provider
 * DeepSeek expone una API compatible con OpenAI (chat/completions).
 * Docs: https://api-docs.deepseek.com/
 */

import { OpenAIProvider } from './openai.provider';
import { LLMConfig, LLMRequest } from '../types/ai.types';

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

export class DeepSeekProvider extends OpenAIProvider {
  constructor(config: LLMConfig) {
    super({ ...config, baseUrl: config.baseUrl || DEEPSEEK_BASE_URL });
  }

  getProviderName(): string {
    return 'deepseek';
  }

  estimateCost(request: LLMRequest): number {
    // Precios DeepSeek (USD por 1M tokens, aprox.):
    // deepseek-chat ~ $0.27 input / $1.10 output (miss) — cache hit es más barato.
    const pricing: Record<string, { input: number; output: number }> = {
      'deepseek-chat': { input: 0.00027, output: 0.0011 },
      'deepseek-reasoner': { input: 0.00055, output: 0.00219 },
    };
    const p = pricing[request.model] || pricing['deepseek-chat'];
    const promptChars = request.messages.reduce((sum, msg) => sum + msg.content.length, 0);
    const estimatedPromptTokens = Math.ceil(promptChars / 4);
    const estimatedOutputTokens = request.maxTokens || 1000;
    return (estimatedPromptTokens / 1_000_000) * p.input + (estimatedOutputTokens / 1_000_000) * p.output;
  }
}
