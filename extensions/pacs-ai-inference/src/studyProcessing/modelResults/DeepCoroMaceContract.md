# DeepCORO-MACE result contract

The dedicated renderer is selected for `DeepCORO_MACE` or the deployed display identity
`DeepCORO-MACE`, versions `1.0.x` and `1.1.x`, and the payload shape represented by
`deepCoroMaceContract.ts`.

The contract requires the one-year horizon, all four primary endpoints, all five exploratory
endpoints, bounded score and threshold values, threshold flags, and recommendation metadata.
Unknown fields are discarded. Model-authored labels, warnings, diagnosis text, threshold notes,
and recommendation HTML are never rendered; the UI uses fixed localized copy instead, the same
sentences as the model's report.

## Risk group

The card leads with the combined score and its group (`deepCoroMaceRisk.ts`):

`1 - (1 - urgentRevascularization) * (1 - nonFatalMyocardialInfarction) * (1 - completeCoronaryOcclusion)`,
from the stored probabilities, rounded to 3 decimals. Low: below 0.22. Intermediate: 0.22 to below
0.52. High: 0.52 or more. Shown with two decimals, or three where two would read as another group.

- 1.1.x stores it as `predictions.riskScore`. Its value and group must be those of the stored
  probabilities; a result where they differ keeps the generic renderer.
- 1.0.x has no `riskScore`: the same rule gives it. Old and new results get the same card.

Under it, the four experimental subscores (the three outcomes and composite MACE) with their
validation AUROC and number of exams with the event. The five exploratory endpoints and the 0.5
flags are checked but not shown; they stay in the raw data.

An identity, version, or payload mismatch retains the generic renderer so future output remains
inspectable without being interpreted by an incompatible template.
