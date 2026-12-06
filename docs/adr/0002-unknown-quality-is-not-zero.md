# Unknown quality is not zero

Status: accepted

A Score is one of: a value, Not Applicable, or Scorer Error. A Case Outcome is passed, failed or errored. A naive harness turns missing data and failed judges into numbers (0, 0.5, 1 or 3), which lets a broken pipeline report plausible quality. Keeping the three states apart makes every aggregate and comparison handle them explicitly, and means Pass Rates are not directly comparable with the book's code. Errored cases count in the Pass Rate denominator, so errors can never raise it.
