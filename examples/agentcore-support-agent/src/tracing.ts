// ADOT traces the model calls by itself. It cannot see what happens inside the agent,
// so turns and tool runs are traced here with the OpenTelemetry GenAI names.
import { SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';

const tracer = () => trace.getTracer('support-agent');

export function tracedTurn<Returned>(run: () => Promise<Returned>): Promise<Returned> {
  return tracer().startActiveSpan('invoke_agent support-agent', async (span) => {
    span.setAttribute('gen_ai.operation.name', 'invoke_agent');
    try {
      return await run();
    } finally {
      span.end();
    }
  });
}

export type ToolOutcome = { ok: true; result: string; documents?: string[] } | { ok: false; message: string };

export function tracedTool(name: string, input: unknown, run: () => ToolOutcome): ToolOutcome {
  return tracer().startActiveSpan(`execute_tool ${name}`, (span) => {
    const attributes: Attributes = {
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.tool.name': name,
      'gen_ai.tool.call.arguments': JSON.stringify(input ?? {}),
    };
    const outcome = run();
    if (outcome.ok) {
      attributes['gen_ai.tool.call.result'] = outcome.result;
      if (outcome.documents) attributes['gen_ai.retrieval.documents'] = JSON.stringify(outcome.documents);
    } else {
      span.setStatus({ code: SpanStatusCode.ERROR, message: outcome.message });
    }
    span.setAttributes(attributes);
    span.end();
    return outcome;
  });
}
