// Shaped like the records AgentCore writes to the aws/spans log group.
let sequence = 0;

export const aSpan = (operation: string, attributes: Record<string, unknown> = {}, extra: object = {}) => {
  sequence += 1;
  return {
    traceId: 't1',
    spanId: `s${sequence}`,
    name: operation,
    startTimeUnixNano: 1_796_358_175_000_000_000 + sequence * 1_000_000,
    durationNano: 5_000_000,
    attributes: { 'session.id': 'SESSION', 'gen_ai.operation.name': operation, ...attributes },
    status: { code: 'UNSET' },
    ...extra,
  };
};

export const aModelCall = (inputTokens = 10, outputTokens = 2) =>
  aSpan('chat', {
    'gen_ai.request.model': 'nova-micro',
    'gen_ai.usage.input_tokens': inputTokens,
    'gen_ai.usage.output_tokens': outputTokens,
  });

export const aToolRun = (tool: string, args: object, result?: string, extra: object = {}) =>
  aSpan(
    'execute_tool',
    {
      'gen_ai.tool.name': tool,
      'gen_ai.tool.call.arguments': JSON.stringify(args),
      ...(result === undefined ? {} : { 'gen_ai.tool.call.result': result }),
    },
    extra,
  );

export const aTurn = () => aSpan('invoke_agent');
