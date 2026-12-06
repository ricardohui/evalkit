# Annotated dataset case

```json
{
  "input": "Where is order A100?",          // required: what the subject receives
  "expected": "shipped",                     // the reference answer, if there is one
  "tags": ["status", "critical"],            // used for filtering and breakdowns
  "metadata": {
    "id": "status-001",                      // keeps identity if you reword the input
    "category": "status",                    // per-category results
    "required_facts": ["shipped"],           // contains_all
    "expected_tools": ["lookup_order"],      // agent scorers
    "expected_args": [{ "orderId": "A100" }],
    "max_iterations": 4,
    "retrieved_contexts": ["..."],           // if your subject returns none
    "ground_truth_contexts": ["..."],        // context_recall
    "relevance_threshold": 0.7,
    "unanswerable": false                    // declines
  }
}
```

The comments are for reading; JSON files cannot contain them. Ready-to-use files are in `templates/`.
