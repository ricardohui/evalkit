import { consensusJudge, llmJudge } from '../scorers/llm-judge.ts';
import type { JudgeBackend } from '../scorers/ask-judge.ts';
import type { Scorer } from '../scorers/base.ts';
import { usesModel } from '../scorers/cached.ts';
import { failure, success, type Result } from '../result.ts';
import { mean } from '../runners/summary.ts';
import type { Report } from '../types.ts';
import type { Preset } from './run-arguments.ts';

const WEAKEST_LISTED = 5;

type Selection = {
  readonly scorers: readonly Scorer[];
  readonly notes: readonly string[];
  readonly leftOut?: readonly string[];
};

export async function applyPreset(
  preset: Preset | undefined,
  scorers: readonly Scorer[],
  { backend, releaseModels }: { backend: JudgeBackend; releaseModels: readonly string[] },
): Promise<Result<Selection, string>> {
  if (preset === undefined) return success({ scorers, notes: [] });
  const withoutJudge = scorers.filter((scorer) => scorer.name !== 'judge');
  if (preset === 'pre-merge') {
    const kept = scorers.filter((scorer) => !usesModel(scorer));
    const left = scorers.filter(usesModel).map((scorer) => scorer.name);
    if (kept.length === 0) return failure('pre-merge needs at least one deterministic scorer');
    return success({ scorers: kept, leftOut: left, notes: left.length ? [`pre-merge runs deterministic scorers only; left out: ${left.join(', ')}`] : [] });
  }
  if (preset === 'nightly') {
    const judged = scorers.some((scorer) => scorer.name === 'judge');
    return success({ scorers: judged ? scorers : [...scorers, llmJudge(backend)], notes: [] });
  }
  const chosen = scorers.find((scorer) => scorer.name === 'judge');
  if (chosen && 'judges' in chosen.config) return success({ scorers, notes: [] });
  if (releaseModels.length < 2) {
    return failure('release needs a consensus judge: set releaseJudgeModels (two or more) in the config');
  }
  const consensus = consensusJudge(releaseModels.map((model) => llmJudge({ runner: backend.runner, model })));
  return success({ scorers: [...withoutJudge, consensus], notes: [] });
}

export function weakestPasses(report: Report): string[] {
  const scoreOf = (result: Report['results'][number]) =>
    mean(result.scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []))) ?? 0;
  const weakest = report.results
    .filter((result) => result.outcome === 'passed')
    .sort((a, b) => scoreOf(a) - scoreOf(b))
    .slice(0, WEAKEST_LISTED);
  return ['review these passing cases by hand (lowest scores):', ...weakest.map((result) => `  ${scoreOf(result).toFixed(2)} ${result.evalCase.input}`)];
}
