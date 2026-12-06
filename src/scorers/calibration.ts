import { failure, success, type Result } from '../result.ts';

export type CalibrationCase = { readonly caseId: string; readonly humanScore: number; readonly judgeScore: number };

export type CalibrationReport = {
  readonly total: number;
  readonly agreement: number;
  readonly meanAbsoluteError: number;
  readonly correlation: number | null;
  readonly bias: number;
  readonly disagreements: readonly string[];
  readonly missedTargets: readonly ('agreement' | 'correlation' | 'bias' | 'meanAbsoluteError')[];
};

const TARGETS = { agreement: 0.8, correlation: 0.7, bias: 0.3, meanAbsoluteError: 0.8 };
const AGREEING_DIFFERENCE = 1;

const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function calibrate(cases: readonly CalibrationCase[]): Result<CalibrationReport, string> {
  if (cases.length === 0) return failure('calibration needs at least one case');
  const differences = cases.map(({ humanScore, judgeScore }) => judgeScore - humanScore);
  const disagreements = cases
    .filter(({ humanScore, judgeScore }) => Math.abs(judgeScore - humanScore) > AGREEING_DIFFERENCE)
    .map(({ caseId }) => caseId);
  const agreement = (cases.length - disagreements.length) / cases.length;
  const meanAbsoluteError = average(differences.map(Math.abs));
  const bias = average(differences);
  const correlation = pearson(cases.map((each) => each.humanScore), cases.map((each) => each.judgeScore));
  const missedTargets: CalibrationReport['missedTargets'][number][] = [];
  if (agreement <= TARGETS.agreement) missedTargets.push('agreement');
  if (correlation === null || correlation <= TARGETS.correlation) missedTargets.push('correlation');
  if (Math.abs(bias) > TARGETS.bias) missedTargets.push('bias');
  if (meanAbsoluteError >= TARGETS.meanAbsoluteError) missedTargets.push('meanAbsoluteError');
  return success({ total: cases.length, agreement, meanAbsoluteError, correlation, bias, disagreements, missedTargets });
}

function pearson(first: readonly number[], second: readonly number[]): number | null {
  const firstMean = average(first);
  const secondMean = average(second);
  let covariance = 0;
  let firstVariance = 0;
  let secondVariance = 0;
  for (const [index, value] of first.entries()) {
    const a = value - firstMean;
    const b = second[index]! - secondMean;
    covariance += a * b;
    firstVariance += a * a;
    secondVariance += b * b;
  }
  const scale = Math.sqrt(firstVariance * secondVariance);
  return scale === 0 ? null : covariance / scale;
}
