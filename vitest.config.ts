import { configDefaults, defineConfig } from 'vitest/config';

// Acceptance tests start several real processes each.
export default defineConfig({
  test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, 'examples/agentcore-support-agent/**'] },
});
