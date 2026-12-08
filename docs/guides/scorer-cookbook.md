# Scorer cookbook

In a suite, a scorer becomes a check with `fromScorer(scorer, perCase)`; the second argument supplies what the scorer needs from each case (such as `metadata`).

| You want to check | Use |
|---|---|
| One fixed answer | `exactMatch()` |
| The answer mentions the key fact | `contains()` |
| Several required facts | `containsAll()` with `metadata.required_facts` |
| Nothing banned appears | `noForbiddenContent([...])` |
| Format | `regexMatch(pattern)`, `jsonSchemaValid(schema)`, `typeScriptSyntax()` |
| Open-ended quality | a `judgeAssessor`, validated with `evalkit validate-judge` |
| Grounded in retrieved text | `faithfulness()`, `contextRelevance()` |
| The right tools, in order | `toolCorrectness()`, `trajectoryEfficiency()` |
| Refuses what it cannot know | `declines()` |

A scorer returns a value from 0 to 1; a suite check passes or fails. `fromScorer` passes when the scorer passes, and each failure mode is gated on its own pass rate.

## Your own check

```ts
import { codeAssessor } from 'evalkit';

codeAssessor({
  name: 'mentions-ticket',
  failureMode: missingTicket.id,
  score: ({ record }) => ({ passed: /TICKET-\d+/.test(record.output.text), reason: 'expects a ticket number' }),
});
```

Return `null` when there is nothing to check for a case, never a made-up result: the case is then left out of that failure mode's rate.
