/**
 * Gemini Provider (Google)
 * Gemini expone un endpoint compatible con OpenAI en
 * https://generativelanguage.googleapis.com/v1beta/openai/
 */

import { OpenAIProvider } from './openai.provider';
import { LLMConfig, LLMRequest } from '../types/ai.types';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';

export class GeminiProvider extends OpenAIProvider {
  constructor(config: LLMConfig) {
    super({ ...config, baseUrl: config.baseUrl || GEMINI_BASE_URL });
  }

  getProviderName(): string {
    return 'gemini';
  }

  estimateCost(request: LLMRequest): number {
    // Precios Gemini API (USD por 1M tokens, aprox. capa gratuita/paga):
    const pricing: Record<string, { input: number; output: number }> = {
      'gemini-3.8-flash': { input: 0.00075, output: 0.003 },
      'gemini-3.6-flash': { input: 0.00075, output: 0.003 },
      'gemini-3.5-flash-lite': { input: 0.00025, output: 0.0015 },
      'gemini-3.1-flash-lite': { input: 0.00025, output: 0.0015 },
      'gemini-3-flash-preview': { input: 0.0005, output: 0.003 },
      'gemini-4-hydrogen': { input: 0.001, output: 0.004 },
      'gemini-2.5-flash-lite': { input: 0.0001, output: 0.0004 },
    };
    const p = pricing[request.model] || pricing['gemini-3.8-flash'];
    const promptChars = request.messages.reduce((sum, msg) => sum + msg.content.length, 0);
    const estimatedPromptTokens = Math.ceil(promptChars / 4);
    const estimatedOutputTokens = request.maxTokens || 1000;
    return (estimatedPromptTokens / 1_000_000) * p.input + (estimatedOutputTokens / 1_000_000) * p.output;
  }
}
