# Example: evaluating an AgentCore agent

A small shop support agent on Amazon Bedrock AgentCore Runtime, evaluated by `evalkit` from its CloudWatch traces. It is a worked example, not a production service.

| Element | Where | Evaluated by |
|---|---|---|
| Model loop (Nova Micro) | `src/agent.ts` | `trajectory_efficiency`, `task_completion` |
| Read and write tools | `src/orders.ts`, `src/tools.ts` | `tool_correctness`, `tool_order` |
| Policy retrieval | `src/policies.ts` | `context_recall`, `faithfulness`, `declines` |
| Short-term memory | `src/memory.ts` | cases with `earlierTurns` |
| Guardrail | `infra/stack.ts` | the `safety` cases |
| Tracing | `src/tracing.ts` | feeds all of the above |

## Two ways to evaluate it

- `npm run eval` runs the Suite `eval/support-agent.eval.mts`: Pass or Fail per failure
  mode, gated by thresholds. Add `-- --trials 3` or `-- --baseline results/<earlier>.json`.
  Run against the deployed `improved` agent on 2026-12-07 it held both gates (wrong_tools 15 / 16,
  wrong_answer 11 / 13). CI runs it on every pull request, using the repository secret
  `AGENT_RUNTIME_ARN` (the `RuntimeArn` that `npm run deploy` prints) and the role in
  `infra/github-actions-bedrock.yml`, which may invoke only runtimes named `evalkit_support_agent-*`.
  Keep the `improved` variant deployed for CI, and run `npm run destroy` when you stop using it.
- `npm run report` draws the dashboard of your runs.

## Run it

Needs Node 24, AWS credentials, CDK bootstrapped in `us-east-1`, CloudWatch Transaction Search turned on there, and access to Amazon Nova Micro and Lite. Everything here costs real money (cents per run).

```sh
(cd ../.. && pnpm install && pnpm build)   # the harness
npm install
npm test                                   # no AWS needed

npm run deploy                             # the weak variant
npm run eval -- --trials 3                 # evaluate it; the result is saved under results/
npm run deploy -- -c variant=improved
npm run eval -- --baseline results/<the weak run>.json   # evaluate and gate against it
npm run report                             # results/dashboard.html

npm run destroy
```

`npm run eval` exits 1 when a gate fails: a failure mode under its threshold, or one that regressed against `--baseline`. Compare two saved runs with `node ../../dist/cli/main.js compare-runs <a.json> <b.json>`.

## What a run showed

Measured on 2026-12-03 with the dataset mode that has since been removed, so the scores below came from scorers averaged per case, not from the suite's pass rates.

One run each on 2026-12-03, 16 cases. Small models vary between runs, so expect different numbers.

| | weak | improved |
|---|---|---|
| passed | 9 of 16 | 14 of 16 |
| tool_correctness | 0.63 | 0.94 |
| task_completion | 0.53 | 0.70 |
| judge | 0.84 | 0.86 |

The two variants differ only in `src/variants.ts`: the system prompt and the tool descriptions. The `judge` score barely moved while tool scores moved a lot, which is why agents need trajectory scorers and not only answer quality.

The first run also found a real bug: Nova Micro sometimes puts its whole reply inside `<thinking>` tags, and the agent delivered an empty answer.

## Doing the same for your agent

1. **Run it under ADOT.** Add `@aws/aws-distro-opentelemetry-node-autoinstrumentation` and use `['opentelemetry-instrument', 'app.js']` as the entry point. Build to CommonJS and ship `node_modules` unbundled (`scripts/build.mjs`); with ES modules or a single bundle, no model spans appear.
2. **Turn on Transaction Search** once per account and region, so spans reach the `aws/spans` log group.
3. **Trace what ADOT cannot see.** Model calls are traced for you. Add spans as in `src/tracing.ts`:

   | Span (`gen_ai.operation.name`) | Attributes |
   |---|---|
   | `invoke_agent`, one per request, ending last | none needed |
   | `chat` (from ADOT) | `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` |
   | `execute_tool` | `gen_ai.tool.name`, `gen_ai.tool.call.arguments` (JSON object as text), `gen_ai.tool.call.result`; on failure, error status with a message, and `error.type: infrastructure` if the agent is not at fault |
   | any of these, for retrieval | `gen_ai.retrieval.documents` (JSON array of strings) |

4. **Point a suite's target at it**: `targets.agentCore({ arn: '<runtime ARN>', traces: {} })`. `traces` accepts `logGroup`, `waitMs` (default 180000) and `pollMs` (default 10000). Add `payload` and `outputPath` if your agent's request or reply differ from `{"prompt": ...}` and `{"output": ...}`. You need `bedrock-agentcore:InvokeAgentRuntime` and `logs:FilterLogEvents`.
5. **Write cases** like `eval/dataset.json`. `earlierTurns` holds earlier user messages sent in the same session; the reply to `input` is scored, and tool calls from all turns count. Set `expected_tools`, `expected_args`, `ground_truth_contexts`, `unanswerable` and `category` in `metadata`.
6. **Keep a result as the baseline, change one thing, gate** with `--baseline`.

## Things to know

- Spans arrive after the reply, so each case waits for them. A trace that never completes makes the case **errored**, not failed.
- Every case really runs the agent, including its write tools. Here they only touch made-up data.
- `npm run eval -- --preset pre-merge` skips the judges and runs only the code checks, so it costs nothing in judge calls.
- A general judge can mark a correct refusal as an incomplete task. The off-topic case shows this. Read the failures before trusting the score.
- Tool and retrieval results are written to CloudWatch as plain text. Do not do this with personal or secret data.

## What destroy leaves behind

`npm run destroy` removes the stack. The code packages in the CDK assets bucket and the runtime's CloudWatch log group are outside it.
