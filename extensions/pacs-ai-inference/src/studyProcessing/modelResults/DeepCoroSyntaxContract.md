# DeepCORO-SYNTAX result presentation contract

The class the model screened for leads every display; the number follows and never contradicts it. A
result that is malformed, contradictory or of an unknown version never shows a class or a number: only
why it is not shown, and the raw data in a closed section. `readDeepCoroSyntaxCall(result, version)`
decides, for the result card, the drawer, the list of AI Predictions and its CSV export.

| Stored result | Shown |
|---|---|
| 6.2.x | The class, then the scaled score and its two sides. `syntax.modelSum` is named in the closed "Method" only, with two decimals; the model's cut-offs are never shown beside the score. |
| 6.2.x without a call, or with one that its score, category, screen, sum or sides contradict | "call not given". |
| 5.x to 6.0.7, `intermediateToHigh.positive` with a category under 23 | "SYNTAX score 23 or more (flagged by the model, to verify)", then "at least 23 (model's estimate 22.9)". In the result drawer this card replaces the model's own page, which says "22.9 (Low)", and keeps its limits, in its words, and its two sides. |
| Any other result of 5.x to 6.0.7 that agrees with itself | As before (below), with the model's own page in the drawer. |
| Any of these with a field missing, out of range or, before 6.2.0, contradicted | "could not be read". |
| Any other version, or none; 6.1.0 was never deployed | "version not supported by this viewer". The drawer does not show the model's page either: this viewer must know a new version before it is deployed. |

What a result must hold to be read, and to agree with itself, is the same as in study-service
(`report_elements/checks.py` in cardio-agent). Change the two together.

When the stored result of a version before 6.2.0 cannot be loaded, the drawer shows the error, not the
page.

## Results before 6.2.0

The dedicated renderer is selected only for `DeepCORO-SYNTAX` version `5.0.0`. It accepts the
deployed JSON output containing the modified SYNTAX score, left and right territory scores, severity
probabilities, and intermediate-to-high operating threshold.

Only finite, bounded scores and probabilities with the documented units and categories are rendered.
Model-authored diagnosis, recommendation markup, and threshold notes are not displayed. A payload
that lacks another field falls back to the generic renderer.

Versions 6.0.x have no dedicated renderer. Its stored summary is shown in the readable tables, where the
threshold sentence of 6.0.0 to 6.0.4 is replaced by the category sentence of 6.0.5, from the stored
band, and the `<strong>` tags are left out. The raw data stays as stored.
