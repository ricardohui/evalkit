import { percent } from '../percent.ts';
import type { SuiteExperiment } from '../experiments/suite-log.ts';
import { escaped, table, trend } from './parts.ts';

const targetOf = ({ label, model, prompt }: SuiteExperiment['target']) =>
  [label, model, prompt && `prompt ${prompt}`].filter(Boolean).join(' ');

function modeSection(modeId: string, runs: readonly SuiteExperiment[]): string {
  const rows = runs.flatMap((run) => {
    const mode = run.modes.find((each) => each.id === modeId);
    return mode ? [{ run, mode }] : [];
  });
  const rates = rows.flatMap(({ mode }) => (mode.rate === null ? [] : [mode.rate]));
  return `<h3>${escaped(modeId)}</h3>
${rates.length ? trend(rates) : ''}
${table(['Run', 'Description', 'Target', 'Pass rate', 'Cost'], rows.map(({ run, mode }) => [
    run.at,
    run.description,
    targetOf(run.target),
    mode.rate === null ? 'n/a' : `${percent(mode.rate)} (${mode.passed}/${mode.scored})`,
    `$${run.costUsd.toFixed(4)}`,
  ]))}`;
}

export function suiteSection(experiments: readonly SuiteExperiment[]): string {
  const suiteIds = [...new Set(experiments.map((each) => each.suiteId))].sort();
  return suiteIds.map((suiteId) => {
    const runs = experiments.filter((each) => each.suiteId === suiteId).sort((a, b) => a.at.localeCompare(b.at));
    const modeIds = [...new Set(runs.flatMap((run) => run.modes.map((mode) => mode.id)))];
    return `<h2>${escaped(suiteId)}</h2>${modeIds.map((modeId) => modeSection(modeId, runs)).join('\n')}`;
  }).join('\n');
}
