import type { Trajectory } from '../subjects/trajectory.ts';
import type { Usage } from '../types.ts';

export type Score = { readonly modelCalls?: readonly Usage[] } & (
  | { readonly kind: 'scored'; readonly value: number; readonly passed: boolean; readonly reason: string }
  | { readonly kind: 'not-applicable'; readonly reason: string }
  | { readonly kind: 'error'; readonly reason: string }
);

export type Judged = {
  readonly input: string;
  readonly output: string;
  readonly expected: string | undefined;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly trajectory?: Trajectory;
  readonly contexts?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  readonly skillLoaded?: boolean;
};

export type Scorer = {
  readonly name: string;
  readonly required: boolean;
  readonly config: Readonly<Record<string, unknown>>;
  score(judged: Judged): Promise<Score>;
};

export const binaryScore = (passed: boolean, reason: string): Score => ({
  kind: 'scored',
  value: passed ? 1 : 0,
  passed,
  reason,
});

export const scorer = (
  name: string,
  judge: (judged: Judged) => Score | Promise<Score>,
  config: Readonly<Record<string, unknown>> = {},
): Scorer => ({
  name,
  required: false,
  config,
  score: async (judged) => judge(judged),
});
