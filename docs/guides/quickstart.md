# Quickstart

1. Install and build (see the README), so that `evalkit` is on your path.
2. Write cases in `dataset.json`: `[{ "input": "capital of France?", "expected": "Paris", "tags": ["geo"] }]`.
3. `evalkit validate dataset.json`
4. Write your subject, `agent.ts`: `export default async (input: string) => myAgent(input);`
5. `evalkit run dataset.json --subject ./agent.ts --scorer contains`
6. Happy with the result? Save it: add `--golden golden/baseline.json --save-golden`.
7. From then on run with `--golden golden/baseline.json`; exit code 1 means a regression.

Add judges (`--scorer judge`) once the cheap checks are in place. Judges call a model and cost money.

Worked examples with real agents: `examples/skill-eval/` and `examples/agentcore-support-agent/`.
