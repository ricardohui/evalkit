import type { Trajectory } from './subjects/trajectory.ts';
import type { Score } from './scorers/base.ts';

export type EvalCase = {
  readonly input: string;
  readonly earlierTurns?: readonly string[];
  readonly expected?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly tags: readonly string[];
};

export type Dataset = {
  readonly name: string;
  readonly version?: string;
  readonly cases: readonly EvalCase[];
};

export type Usage = {
  readonly model?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd?: number;
  readonly settingsNotApplied?: readonly string[];
};

export type NamedScore = { readonly scorer: string } & Score;

export type CaseResult = {
  readonly caseId: string;
  readonly evalCase: EvalCase;
  readonly usage?: Usage;
  readonly trajectory?: Trajectory;
  readonly latencyMs: number;
  readonly skippedExpensive?: boolean;
  readonly missingTools?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  readonly skillLoaded?: boolean;
  readonly scores: readonly NamedScore[];
} & (
  | { readonly outcome: 'passed' | 'failed'; readonly output: string }
  | { readonly outcome: 'errored'; readonly output?: string; readonly error: string }
);

export type ScorerSummary = {
  readonly name: string;
  readonly average: number | null;
  readonly applicable: number;
  readonly notApplicable: number;
  readonly errors: number;
};

export type Report = {
  readonly datasetName: string;
  readonly results: readonly CaseResult[];
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly errored: number;
  readonly passRate: number;
  readonly unreliable: boolean;
  readonly scorers: readonly ScorerSummary[];
  readonly tags: readonly TagSummary[];
  readonly categories: readonly TagSummary[];
  readonly diagnosis?: Diagnosis;
  readonly spend: {
    readonly byModel: Readonly<Record<string, CostTotal>>;
    readonly byScorer: Readonly<Record<string, CostTotal>>;
  };
  readonly budgetUsd?: number;
  readonly skippedForBudget: number;
  readonly stale: readonly { readonly input: string; readonly missingTools: readonly string[] }[];
  readonly skippedExpensive: number;
  readonly cache?: { readonly hits: number; readonly misses: number };
  readonly overRequestBudget: readonly string[];
  readonly averageLatencyMs: number;
  readonly cost: { readonly subject: CostTotal; readonly judge: CostTotal };
  readonly settingsNotApplied: readonly string[];
  readonly repeats?: readonly CaseRepeats[];
};

export type CaseRepeats = {
  readonly caseId: string;
  readonly input: string;
  readonly passed: number;
  readonly runs: number;
};

export type Diagnosis = {
  readonly retrieval: number;
  readonly generation: number;
  readonly both: number;
  readonly none: number;
};

export type CostTotal = {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly callsWithUnknownCost: number;
};

export type TagSummary = {
  readonly tag: string;
  readonly total: number;
  readonly passed: number;
  readonly passRate: number;
};

export type RunRecord = {
  readonly startedAt: string;
  readonly datasetChecksum: string;
  readonly datasetVersion?: string;
  readonly promptVersion?: string;
  readonly subject: string;
  readonly passThreshold: number;
  readonly scorers: readonly {
    readonly name: string;
    readonly required: boolean;
    readonly config: Readonly<Record<string, unknown>>;
  }[];
};

export type RecordedReport = Report & { readonly run: RunRecord };
