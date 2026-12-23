# DeepCORO-SYNTAX result presentation contract

The dedicated renderer is selected only for `DeepCORO-SYNTAX` version `5.0.0`. It accepts the
deployed JSON output containing the modified SYNTAX score, left and right territory scores, severity
probabilities, and intermediate-to-high operating threshold.

Only finite, bounded scores and probabilities with the documented units and categories are rendered.
Model-authored diagnosis, recommendation markup, and threshold notes are not displayed. Malformed or
future payloads fall back to the generic renderer.

Version 6 has no dedicated renderer. Its stored summary is shown in the readable tables, where the
threshold sentence of 6.0.0 to 6.0.4 is replaced by the category sentence of 6.0.5, from the stored
band, and the `<strong>` tags are left out. The raw data stays as stored.
