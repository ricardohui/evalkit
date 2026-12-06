# Judge splits are by case

Status: accepted

Labelled outputs are divided into train, dev and test by Eval Case, not one by one. Trials of one case resemble each other, so splitting them apart would let a few-shot example or a wording choice leak into the test split and overstate the judge. The cost is that Pass and Fail can only be balanced approximately.
