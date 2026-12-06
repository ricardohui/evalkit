// Public library API. Changing or removing an export is a breaking change.
export type { CaseResult, CostTotal, Dataset, EvalCase, NamedScore, RecordedReport, Report, ScorerSummary, TagSummary, Usage } from './types.ts';
export { failure, success, type Result } from './result.ts';

export { loadDataset, parseCase, saveDataset, type DatasetSource } from './datasets/loader.ts';
export { datasetStats, filterByTag, sample } from './datasets/operations.ts';
export { validateDataset } from './datasets/validation.ts';
export { diffDatasets } from './datasets/diff.ts';
export { datasetRegistry } from './datasets/registry.ts';
export { generateCases } from './datasets/synthetic.ts';

export { binaryScore, scorer, type Judged, type Score, type Scorer } from './scorers/base.ts';
export { contains, containsAll, exactMatch, levenshteinSimilarity, regexMatch } from './scorers/deterministic.ts';
export { containsAny, lengthRange, noForbiddenContent } from './scorers/constraints.ts';
export { jsonMatch, jsonSchemaValid } from './scorers/structural.ts';
export { jsonSyntax, typeScriptSyntax } from './scorers/code.ts';
export { consensusJudge, DEFAULT_RUBRIC, lengthNormalised, llmJudge, type Rubric } from './scorers/llm-judge.ts';
export { calibrate } from './scorers/calibration.ts';
export { multiTurnCoherence, taskCompletion, toolCorrectness, trajectoryEfficiency } from './scorers/agent.ts';
export { answerCompleteness, contextRecall, contextRelevance, declines, faithfulness } from './scorers/retrieval.ts';

export { caseOf, codeAssessor, defineSuite, failureMode, judgeAssessor, type Assessor, type Check, type EvalRecord, type FailureMode, type Suite, type SuiteCase, type Threshold, type Verdict } from './suite/define.ts';
export { type UserSpec } from './simulator/simulated-user.ts';
export { targets, type Target } from './suite/targets.ts';
export { checks, fromScorer, type PerCase } from './suite/checks.ts';

export { evaluate, type Evaluation } from './runners/base.ts';
export { textReport } from './reporters/console.ts';
export { saveReport } from './reporters/json.ts';
export { markdownReport } from './reporters/markdown.ts';
export { loadBaseline } from './ci/baseline.ts';
export { compareWithBaseline, type Comparison } from './ci/regression.ts';
export { gate } from './ci/gate.ts';
export { varianceOf } from './ci/variance.ts';
export { compareSubjects } from './ci/subject-comparison.ts';
export { bestExperiment, experimentLog, type Experiment } from './experiments/log.ts';
export { migrationCheck } from './experiments/migration.ts';
export { promptRegistry } from './prompts/registry.ts';

export type { Conversation, Subject, SubjectFailure, SubjectResponse } from './subjects/subject.ts';
export { promptSubject } from './subjects/prompt.ts';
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
