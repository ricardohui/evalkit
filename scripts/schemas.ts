import { mkdirSync, writeFileSync } from 'node:fs';
import { publishedSchemas } from '../src/suite/review/schemas.ts';

mkdirSync('schemas', { recursive: true });
for (const [name, schema] of Object.entries(publishedSchemas())) {
  writeFileSync(`schemas/${name}`, `${JSON.stringify(schema, null, 2)}\n`);
}
