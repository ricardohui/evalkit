# Suites judge pass or fail, per failure mode

Status: accepted

Dataset runs work differently: scorers yield values, a case averages them and passes above a threshold, and judges may use weighted scales. Suites do not. An Assessor answers Pass or Fail for one Failure Mode, and modes are reported and gated separately, because an average hides which kind of mistake got through. Both ways are kept: they share subjects, model runners and checks, but not aggregation, so their pass rates are not comparable.
