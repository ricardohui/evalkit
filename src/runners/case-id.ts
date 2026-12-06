import { createHash } from 'node:crypto';
import type { EvalCase } from '../types.ts';

export const checksum = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

export const identityOf = ({ input, earlierTurns }: EvalCase): string =>
  earlierTurns ? JSON.stringify([...earlierTurns, input]) : input;

export const caseIdOf = (evalCase: EvalCase): string =>
  typeof evalCase.metadata['id'] === 'string' ? evalCase.metadata['id'] : checksum(identityOf(evalCase));
