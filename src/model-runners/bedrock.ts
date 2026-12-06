import { BedrockRuntimeClient, ConverseCommand, type ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { failure, success } from '../result.ts';
import type { ModelFailure, ModelRequest, ModelRunner, ModelSetting } from './model-runner.ts';

export type BedrockOptions = {
  readonly region?: string;
  readonly endpoint?: string;
  readonly timeoutMs: number;
};

const THROTTLED = new Set(['ThrottlingException', 'TooManyRequestsException']);
const UNAVAILABLE = new Set([
  'ServiceUnavailableException',
  'InternalServerException',
  'ModelNotReadyException',
  'ModelErrorException',
  'TimeoutError',
]);

export function bedrockRunner({ region, endpoint, timeoutMs }: BedrockOptions): ModelRunner {
  // Retries belong to the retrying() wrapper, shared by every model runner.
  const client = new BedrockRuntimeClient({
    maxAttempts: 1,
    // The SDK defaults to HTTP/2, which Converse does not need and many proxies refuse.
    requestHandler: new NodeHttpHandler(),
    ...(region ? { region } : {}),
    ...(endpoint ? { endpoint } : {}),
  });

  const converse = (request: ModelRequest, temperature: number | undefined, abortSignal: AbortSignal) =>
    client.send(
      new ConverseCommand({
        modelId: request.model,
        messages: [{ role: 'user', content: [{ text: request.prompt }] }],
        ...(request.systemPrompt === undefined ? {} : { system: [{ text: request.systemPrompt }] }),
        inferenceConfig: {
          ...(temperature === undefined ? {} : { temperature }),
          ...(request.maxOutputTokens === undefined ? {} : { maxTokens: request.maxOutputTokens }),
        },
      }),
      { abortSignal },
    );

  return {
    id: 'bedrock',
    async complete(request) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
      const startedAt = performance.now();
      const notApplied: ModelSetting[] = [];
      try {
        let reply: ConverseCommandOutput;
        try {
          reply = await converse(request, request.temperature, signal);
        } catch (error) {
          if (!refusesTemperature(error) || request.temperature === undefined) throw error;
          notApplied.push('temperature');
          reply = await converse(request, undefined, signal);
        }
        return read(reply, performance.now() - startedAt, notApplied);
      } catch (error) {
        if (signal.aborted) return failure({ kind: 'timeout', detail: `no reply within ${timeoutMs} ms` });
        return failure(translate(error as Error));
      }
    },
  };
}

// Newer Claude models reject sampling parameters instead of ignoring them.
const refusesTemperature = (error: unknown) =>
  (error as Error).name === 'ValidationException' && /temperature/i.test((error as Error).message);

function read(reply: ConverseCommandOutput, latencyMs: number, settingsNotApplied: ModelSetting[]) {
  const text = (reply.output?.message?.content ?? []).flatMap((block) => block.text ?? []).join('');
  if (text === '') {
    return failure<ModelFailure>({ kind: 'unreadable-reply', detail: `no text in the reply (stop reason: ${reply.stopReason})` });
  }
  const { inputTokens = 0, outputTokens = 0, cacheReadInputTokens = 0, cacheWriteInputTokens = 0 } = reply.usage ?? {};
  return success({
    text,
    usage: { inputTokens: inputTokens + cacheReadInputTokens + cacheWriteInputTokens, outputTokens },
    latencyMs,
    settingsNotApplied,
  });
}

function translate(error: Error & { $fault?: string }): ModelFailure {
  const { name, message, $fault } = error;
  const detail = `${name}: ${message}`;
  if (THROTTLED.has(name)) return { kind: 'throttled', detail };
  // Only replies from the service carry $fault; anything else never reached it.
  if (UNAVAILABLE.has(name) || ($fault === undefined && 'code' in error)) return { kind: 'unavailable', detail };
  return { kind: 'rejected', detail };
}
