# Remove dataset mode

Status: accepted. Supersedes the "both ways are kept" part of [0004](0004-suites-are-pass-fail-per-failure-mode.md).

`evalkit run <dataset.json>` scored cases with scorers that yield 0 to 1 and averaged them. That hid which kind of mistake got through, gave pass rates without intervals, and trusted judges that nobody had validated. Suites fixed each of those, and every feature that only dataset mode had was rebuilt on suites first: the judge cache, comparing runs, registered prompts, the experiments log and dashboard, versioned datasets, presets, and production monitoring (per failure mode).

So dataset mode was removed in 0.2.0: the dataset run, scorer flags, golden files, calibration, annotation batches, migration checks, the dataset reports and CI helpers, and `dataset generate`. What stays: the dataset registry (suites load cases from it with `fromDataset`; `add-failure` grows it from a suite result), `validate` and `compare` for dataset files, and the generic scorers, which suites use through `fromScorer`. The config schema is strict, so a config that still names a removed setting fails to load and says which.

Old reports and golden files are not read any more; a result is a suite result.
