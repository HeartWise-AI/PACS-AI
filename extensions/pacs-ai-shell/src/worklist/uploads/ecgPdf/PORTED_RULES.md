# ECG PDF rules: DeepECG `ecg_pdf.py` → browser

Source: pacs-ai-backend `inference-models/DeepECG-CLIP-DINOv3/utils/ecg_pdf.py`
(and DINOv3 README: vector PDFs only, standard 3×4 + lead-II rhythm strip).

OHIF does **not** bundle pdf.js; this package uses a small PDF reader +
content-stream walker (classic xref, cross-reference streams, object streams)
instead of adding a dependency. FlateDecode uses the browser/Node
`DecompressionStream`.

## Ported (structural)

| Rule | Notes |
| --- | --- |
| `%PDF-` within first 1024 bytes | |
| Max file size 20 MB | `MAX_PDF_BYTES` |
| Page count 1…20 | `MAX_PDF_PAGES` |
| Refuse encrypted PDFs | See below |
| Exactly one page with pink/red mm grid **and** dark polylines (≥20 pts) | Other pages ignored if neither |
| ≥60 red grid segments (`GRID_MIN_LINES`) | `_is_grid` colour rule |
| Grid on a regular 1 mm / 5 mm lattice | |
| Printed scale: exactly one `mm/s` and one `mm/mV` | |
| Four 1 mV calibration pulses matching gain | Two-level pulses only |
| Lead labels = standard 3×4 + rhythm `II` | |
| Per-lead coverage without gaps > 0.020 s | Also rhythm 0–10 s |
| No backwards time / overlapping pieces | |
| Operation / content / text budgets | Same order of magnitude as Python |
| Forms nested ≤8; only Form/Image XObjects | |
| Font string decoding for labels/scale | `/Encoding` base + `/Differences` (`uniXXXX` / `uXXXX[XX]` / AGL names); `/ToUnicode` CMaps (bfchar/bfrange). Mirrors `_Font` / `_glyph_char` / `_parse_to_unicode`. |

## Intentionally not ported

| Rule | Why |
| --- | --- |
| Einthoven / Goldberger / limb / rhythm-vs-II RMS ≤ 0.05 mV | Needs dense resampling (`resample_poly`) and full mV series QC; the model re-checks on the server. Structural layout + coverage already gate uploads. |
| Empty-password decrypt of owner-only encryption | Browser has no PDF crypto stack; any `/Encrypt` trailer is refused (same user outcome as “could not be opened”). |
| Full Adobe Glyph List / CID / Type0 composite fonts beyond ToUnicode | Enough for cart label fonts (Differences + ToUnicode). Unmapped simple-encoding bytes fall back to latin1/cp1252 like Python. |
| `extract_png_from_pdf` / training redraw | Server-side only. |

## PDF structure support (cart exports)

| Feature | Notes |
| --- | --- |
| Classic `xref` tables | |
| Cross-reference streams (`/Type /XRef`) | `/W`, `/Index`, `/Prev` chains (incremental updates), hybrid `/XRefStm` |
| PNG predictors on xref streams | `/DecodeParms /Predictor` 10–15 (and TIFF 2) after FlateDecode |
| Object streams (`/ObjStm`) | FlateDecode; streams themselves stay outside ObjStm |
| Page `/Rotate` | Walker uses display space; anonymizer rebuilds at display MediaBox size (`/Rotate` 0) so portrait+90° carts are not clipped |
| Inherited page attrs | `/MediaBox`, `/CropBox`, `/Rotate`, `/Resources` from parent `/Pages` |
| Cubic Bézier (`c`/`v`/`y`) | Sampled into polylines for validation and anonymize rebuild |

## Anonymization

When anonymize is on, the accepted page is **rebuilt** from stroked paths plus
allowlisted text (lead labels + scale). Info dictionary is emptied; XMP/Metadata
is omitted. Image XObjects → refuse (`anonymizeUnsafe`) rather than risk burned-in PHI.
Path-drawn “text” (outlines) is a residual limitation: rare on ECG exports.

Allowlisted text: lead labels; whole runs that are only `mm/s` / `mm/mV` scale
(with values); unit fragments (`mm/s`, `mm/mV`). Bare numbers are not kept.
Mixed PHI+scale runs are dropped. If scale is missing after filtering, the
accepted speed/gain line is re-emitted. Redrawn text reuses the walker’s
effective font size (Tf × Tm/CTM); if Helvetica would overrun the page, size is
shrunk and/or x shifted left.

Residual anonymize limits (documented, not fully mitigated): path-drawn
letterforms; content revealed by ignoring clipping / Form BBox; text that was
skewed/rotated in user space is redrawn axis-aligned in display space (cart
ECG labels are horizontal after `/Rotate`).
