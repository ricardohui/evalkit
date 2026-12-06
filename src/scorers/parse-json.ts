import { failure, success, type Result } from '../result.ts';

export function parseJson(text: string): Result<unknown, string> {
  try {
    return success(JSON.parse(text));
  } catch (error) {
    return failure(`not valid JSON: ${(error as Error).message}`);
  }
}
