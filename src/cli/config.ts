import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';

export const PROVIDERS = ['claude', 'bedrock'] as const;
export type Provider = (typeof PROVIDERS)[number];

const configSchema = z.strictObject({
  resultsDir: z.string().default('results'),
  goldenDir: z.string().default('golden'),
  passThreshold: z.number().min(0).max(1).default(0.7),
  regressionTolerance: z.number().min(0).max(1).default(0.05),
  maxConcurrency: z.number().int().positive().default(5),
  judgeModel: z.string().min(1).optional(),
  judgeProvider: z.enum(PROVIDERS).default('claude'),
  bedrock: z.strictObject({ region: z.string().optional(), endpoint: z.url().optional() }).default({}),
  maxRetries: z.number().int().min(0).default(2),
  timeoutMs: z.number().int().positive().default(120_000),
  prices: z
    .record(z.string(), z.strictObject({ inputPerMillion: z.number().min(0), outputPerMillion: z.number().min(0) }))
    .default({}),
  budgetUsd: z.number().positive().optional(),
  requestBudgetUsd: z.number().positive().optional(),
  registryDir: z.string().default('datasets'),
  promptDir: z.string().default('prompts'),
  releaseJudgeModels: z.array(z.string().min(1)).default([]),
  productionDir: z.string().default('production'),
  retentionDays: z.number().int().positive().default(30),
  alerting: z
    .strictObject({ minimumSamples: z.number().int().positive().default(20), passRateThreshold: z.number().min(0).max(1).default(0.8) })
    .default({ minimumSamples: 20, passRateThreshold: 0.8 }),
  agent: z.strictObject({ maxBudgetUsdPerRun: z.number().positive().default(0.1) }).default({ maxBudgetUsdPerRun: 0.1 }),
  experimentsFile: z.string().default('experiments.json'),
  cache: z.boolean().default(true),
  cacheDir: z.string().default('.eval-cache'),
  scenarios: z.record(z.string(), z.string()).default({}),
  dimensions: z.record(z.string(), z.string()).default({}),
});

export type Config = z.infer<typeof configSchema>;

export const CONFIG_FILE = 'evalkit.config.json';

export async function loadConfig(requestedPath?: string): Promise<Result<Config, string>> {
  const path = requestedPath ?? CONFIG_FILE;
  let text = '{}';
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const isAbsentDefault = requestedPath === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (!isAbsentDefault) return failure(`cannot read ${path}: ${String(error)}`);
  }
  try {
    const parsed = configSchema.safeParse(JSON.parse(text));
    return parsed.success ? success(parsed.data) : failure(`${path}: ${z.prettifyError(parsed.error)}`);
  } catch (error) {
    return failure(`${path} is not valid JSON: ${(error as Error).message}`);
  }
}
