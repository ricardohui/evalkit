import type { RunRecord } from '../types.ts';

export function judgeModelsOf(scorers: RunRecord['scorers']): string[] {
  const found = new Set<string>();
  const visit = (config: unknown) => {
    if (Array.isArray(config)) return config.forEach(visit);
    if (typeof config !== 'object' || config === null) return;
    const { model, rubric, judges, children, config: nested } = config as Record<string, unknown>;
    if (typeof model === 'string' && rubric !== undefined) found.add(model);
    [judges, children, nested].forEach(visit);
  };
  scorers.forEach((scorer) => visit(scorer.config));
  return [...found].sort();
}

export function driftWarnings(current: readonly string[], previous: readonly string[], source: string): string[] {
  if (previous.length === 0) return [];
  return current
    .filter((model) => !previous.includes(model))
    .map((model) => `judge model ${model} differs from ${previous.join(', ')} used in ${source}; recalibrate`);
}
