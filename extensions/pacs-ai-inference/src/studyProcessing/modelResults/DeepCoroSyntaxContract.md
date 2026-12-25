# DeepCORO-SYNTAX result presentation contract

The class the model screened for leads every display; the number follows and never contradicts it.

| Stored result | Shown |
|---|---|
| 6.2.x | The class, then the scaled score and its two sides. `syntax.modelSum` is named in the closed "Method" only; the model's cut-offs are never shown beside the score. A score that does not agree with its call is not read: the generic view shows it. |
| Before 6.2.0, `intermediateToHigh.positive` with a number or a category under 23 | "SYNTAX score 23 or more (flagged by the model, to verify)", then "at least 23 (model's sum 22.9)". In the result drawer this card replaces the model's own page, which says "22.9 (Low)". |
| Any other result before 6.2.0 | As before (below). |

The list of AI Predictions follows the same rule. The CSV export keeps the stored number; for the
second row it leaves the category out. 6.1.0 was never deployed and has no reader of its own.

## Results before 6.2.0

The dedicated renderer is selected only for `DeepCORO-SYNTAX` version `5.0.0`. It accepts the
deployed JSON output containing the modified SYNTAX score, left and right territory scores, severity
probabilities, and intermediate-to-high operating threshold.

Only finite, bounded scores and probabilities with the documented units and categories are rendered.
Model-authored diagnosis, recommendation markup, and threshold notes are not displayed. Malformed or
future payloads fall back to the generic renderer.

Versions 6.0.x have no dedicated renderer. Its stored summary is shown in the readable tables, where the
threshold sentence of 6.0.0 to 6.0.4 is replaced by the category sentence of 6.0.5, from the stored
band, and the `<strong>` tags are left out. The raw data stays as stored.
