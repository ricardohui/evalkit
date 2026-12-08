// The building blocks a *.eval.ts file imports.
import type { Trajectory } from '../subjects/trajectory.ts';
import type { Files } from '../subjects/files.ts';
import type { Provider } from '../cli/config.ts';
import type { UserSpec } from '../simulator/simulated-user.ts';
import type { Talked } from '../simulator/conversation.ts';
import type { Target } from './targets.ts';

export type FailureMode = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly severity?: 'low' | 'medium' | 'high';
  // What failing and passing look like. A judge Assessor needs both.
  readonly fail?: string;
  readonly pass?: string;
};

export type SuiteCase = {
  readonly id: string;
  readonly input: {
    // With a simulatedUser, this is the user's opening message.
    readonly userMessage: string;
    readonly earlierTurns?: readonly string[];
    readonly simulatedUser?: UserSpec;
  };
  readonly reference?: string;
  readonly tags?: Readonly<Record<string, string>>;
  readonly dimensions?: Readonly<Record<string, string>>;
  readonly origin?: 'handwritten' | 'synthetic' | 'production' | 'promoted';
};

export type EvalRecord = {
  readonly output: { readonly text: string };
  readonly trajectory?: Trajectory;
  readonly contexts?: readonly string[];
  // For a coding agent: the folder it started from, and what it then created or changed.
  readonly startingFiles: Files;
  readonly files?: Files;
  readonly skillLoaded?: boolean;
  // Present for a case with a simulated user.
  readonly conversation?: { readonly turns: number; readonly endedBy: Talked['endedBy'] };
};

export type Verdict = { readonly passed: boolean; readonly reason: string };

export type CheckContext = { readonly record: EvalRecord; readonly case: SuiteCase };

// null means there was nothing to check for this case.
export type Check = (context: CheckContext) => Verdict | null | Promise<Verdict | null>;

// What a validation must show before the judge may gate, and how long it lasts.
export type JudgeBar = {
  readonly minTpr?: number;
  readonly minTnr?: number;
  readonly revalidateAfterDays?: number;
};

export type Assessor = { readonly name: string; readonly failureMode: string } & (
  | { readonly kind: 'code'; readonly score: Check }
  | {
      readonly kind: 'judge';
      readonly model: string;
      readonly provider: Provider;
      readonly appliesTo?: (evalCase: SuiteCase) => boolean;
    } & JudgeBar
);

export type Threshold = { readonly minPassRate: number; readonly minTrials?: number };

export type Suite = {
  readonly id: string;
  readonly target: Target;
  // The model that plays the user in cases that have a simulatedUser.
  readonly simulator?: { readonly model: string; readonly provider: Provider };
  readonly cases: readonly SuiteCase[];
  // The registered dataset version the cases came from, as name@label; see fromDataset.
  readonly dataset?: string;
  readonly failureModes: readonly FailureMode[];
  readonly assessors: readonly Assessor[];
  readonly thresholds?: Readonly<Record<string, Threshold>>;
};

export const failureMode = (mode: FailureMode): FailureMode => mode;

export const caseOf = (evalCase: SuiteCase): SuiteCase => evalCase;

export const codeAssessor = (assessor: { name: string; failureMode: string; score: Check }): Assessor => ({
  ...assessor,
  kind: 'code',
});

export const judgeAssessor = (assessor: {
  name: string;
  failureMode: string;
  model: string;
  provider?: Provider;
  appliesTo?: (evalCase: SuiteCase) => boolean;
} & JudgeBar): Assessor => ({ provider: 'claude', ...assessor, kind: 'judge' });

export const defineSuite = (suite: Suite): Suite => suite;
