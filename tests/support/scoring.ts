import type { Judged, Scorer } from '../../src/scorers/base.ts';

export const scoring = (scorer: Scorer, output: string, judged: Partial<Judged> = {}) =>
  scorer.score({ input: 'q', output, expected: undefined, metadata: {}, ...judged });
