# Scorer cookbook

| You want to check | Use |
|---|---|
| One fixed answer | `exact_match` |
| The answer mentions the key fact | `contains` |
| Several required facts | `contains_all` with `metadata.required_facts` |
| Nothing banned appears | `!forbidden:word,word` |
| Format | `regex:<pattern>`, `json_schema:<file>`, `typescript_syntax` |
| Open-ended quality | `judge` or `judge:rubric.json` |
| Grounded in retrieved text | `faithfulness`, `context_relevance` |
| The right tools, in order | `tool_correctness`, `tool_order` |
| Refuses what it cannot know | `declines` |

A leading `!` makes a scorer required: its failure fails the case whatever the average.

## Your own scorer

```ts
import { binaryScore, scorer } from 'evalkit';

export const mentionsTicket = scorer('mentions_ticket', ({ output }) =>
  binaryScore(/TICKET-\d+/.test(output), 'expects a ticket number'));
```

Use it with `evaluate({ dataset, subject, scorers: [mentionsTicket], passThreshold: 0.7 })`. The CLI only knows the built-in names.
Return `{ kind: 'not-applicable', reason }` when there is nothing to check, never a made-up number.
