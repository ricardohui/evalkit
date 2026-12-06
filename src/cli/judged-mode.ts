import { failure, success, type Result } from '../result.ts';
import type { Assessor, FailureMode, Suite } from '../suite/define.ts';

export type JudgeAssessor = Extract<Assessor, { kind: 'judge' }>;

export function judgedMode(suite: Suite, id: string): Result<{ mode: FailureMode; assessor: JudgeAssessor }, string> {
  const assessor = suite.assessors.find((each): each is JudgeAssessor => each.kind === 'judge' && each.failureMode === id);
  const mode = suite.failureModes.find((each) => each.id === id);
  return assessor && mode ? success({ mode, assessor }) : failure(`no judge assesses the failure mode ${id}`);
}
