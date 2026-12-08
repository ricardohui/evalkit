// Public library API. Changing or removing an export is a breaking change.
export type { Dataset, EvalCase, Usage } from './types.ts';
export { failure, success, type Result } from './result.ts';

export { loadDataset, parseCase, saveDataset, type DatasetSource } from './datasets/loader.ts';
export { datasetStats, filterByTag, sample } from './datasets/operations.ts';
export { validateDataset } from './datasets/validation.ts';
export { diffDatasets } from './datasets/diff.ts';
export { datasetRegistry } from './datasets/registry.ts';

export { binaryScore, scorer, type Judged, type Score, type Scorer } from './scorers/base.ts';
export { contains, containsAll, exactMatch, levenshteinSimilarity, regexMatch } from './scorers/deterministic.ts';
export { containsAny, lengthRange, noForbiddenContent } from './scorers/constraints.ts';
export { jsonMatch, jsonSchemaValid } from './scorers/structural.ts';
export { jsonSyntax, typeScriptSyntax } from './scorers/code.ts';
export { multiTurnCoherence, taskCompletion, toolCorrectness, trajectoryEfficiency } from './scorers/agent.ts';
export { answerCompleteness, contextRecall, contextRelevance, declines, faithfulness } from './scorers/retrieval.ts';

export { caseOf, codeAssessor, defineSuite, failureMode, judgeAssessor, type Assessor, type Check, type EvalRecord, type FailureMode, type Suite, type SuiteCase, type Threshold, type Verdict } from './suite/define.ts';
export { type UserSpec } from './simulator/simulated-user.ts';
export { targets, type Target } from './suite/targets.ts';
export { fromDataset } from './suite/from-dataset.ts';
export { checks, fromScorer, type PerCase } from './suite/checks.ts';

export { promptRegistry } from './prompts/registry.ts';

export type { Conversation, Subject, SubjectFailure, SubjectResponse } from './subjects/subject.ts';
export { agentCoreSubject, type AgentCoreSettings } from './subjects/agentcore.ts';
export { InfrastructureError, recordTrajectory, trajectorySchema, toolCallsOf, type ToolCall, type Trajectory } from './subjects/trajectory.ts';

export type { ModelFailure, ModelReply, ModelRequest, ModelRunner, ModelSetting } from './model-runners/model-runner.ts';
export { bedrockRunner, type BedrockOptions } from './model-runners/bedrock.ts';
export { claudeHeadless } from './model-runners/claude-headless.ts';
export { retrying } from './model-runners/retrying.ts';
export { modelRunnerContract, type ContractCheck } from './model-runners/contract.ts';

export { guardrailPipeline, lengthGuardrail, piiGuardrail, profanityGuardrail, redactPii, topicGuardrail, type Guardrail, type GuardrailResult } from './production/guardrails.ts';
export { monitor, sampled, type MonitorOptions, type ProductionSample } from './production/monitor.ts';
export { shadowDecision } from './production/shadow.ts';
export { fileProductionStore } from './production/store.ts';
