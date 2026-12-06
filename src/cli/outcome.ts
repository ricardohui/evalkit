export const EXIT_PASSED = 0;
export const EXIT_FAILED_CHECK = 1;
export const EXIT_USAGE_ERROR = 2;

export type CommandOutcome = { readonly output: string; readonly exitCode: 0 | 1 };
