import type { Result } from '../result.ts';

export type ModelSetting = 'temperature' | 'maxOutputTokens';

export type ModelRequest = {
  readonly model: string;
  readonly prompt: string;
  readonly systemPrompt?: string;
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly signal?: AbortSignal;
};

export type ModelReply = {
  readonly text: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
  readonly costUsd?: number;
  readonly latencyMs: number;
  readonly settingsNotApplied: readonly ModelSetting[];
};

export type ModelFailure = {
  readonly kind: 'timeout' | 'throttled' | 'unavailable' | 'rejected' | 'unreadable-reply';
  readonly detail: string;
};

export type ModelRunner = {
  readonly id: string;
  complete(request: ModelRequest): Promise<Result<ModelReply, ModelFailure>>;
};
