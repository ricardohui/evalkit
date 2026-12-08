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
