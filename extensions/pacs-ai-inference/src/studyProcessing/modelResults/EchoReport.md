# Structured echo report (PanEcho, EchoAlign)

The PanEcho (1.1.x / 1.2.x / 1.3.x) and EchoAlign (0.1.x) drawers show one structured echo report:

1. Sections in standard echo order: left ventricle, right ventricle, atria, valves (aortic, mitral,
   tricuspid, pulmonic), aorta, pericardium / other. Empty sections are omitted.
2. In each section the measured values from the study's DICOM SR (`echo-sr-measurements`) come first,
   tagged **Measured**, then the model's outputs, tagged **AI estimate**, with ± the mean absolute
   error against the MHI SR when known, and the probability (and released threshold) of classifications.
   Positive AI outputs are highlighted. When the measured value is normal but the AI flags the finding,
   the section carries a discordance note.
3. The aortic valve is one subsection: its first line is the measured AS grade (echo-sr `asGrading`),
   then the measured AV values, then the AI aortic stenosis screening (PanEcho 1.1.3+ MHI-calibrated
   label and caveat, P(severe AS), P(any AS), the AV Vmax AI estimate and its uncorrected value;
   EchoAlign P(severe), P(any), Vmax and the released ≥ moderate classifier).
4. **Conclusion / Résultats pertinents**: only positive findings, one line per item `Structure — text`,
   by structure in echo order, measured abnormalities first, then AI findings at the model's released or
   calibrated threshold. When the SR has a value for the finding, the measured grading wins (AI-negative:
   "discordant"; measured normal + AI positive: no conclusion line, a section note instead). No positive
   finding: one sentence that names only the sources it rests on (`conclusionSources`), see below.
   The percentage of a PanEcho line is the probability of the class its text names: "Moderate or severe LV
   dilation" without the mild class. A mild line of a PanEcho 1.3.3 result also names the worse class when its
   probability is 20 % or more (`alsoNamed` of the rule): "(AI estimate, 36 %; moderately or severely
   reduced: 35 %)". Reports stored by 1.3.0 and 1.3.1 hold the sum of every positive class, which the drawer does
   not show (`__fixtures__/enginePercentages.ts`). The percentage of a graded EchoAlign line
   sums the grades it names, as in the Python engine (`percentages` of the rule): "P(moderate or severe)" for
   a moderate or a severe grade, "P(mild, moderate or severe)" for a mild one. The named grade comes from the
   expected grade and may be less probable than a worse one. Whether a line appears depends
   on the class or grade the model called, not on that percentage.
   The aortic stenosis line gives P(any AS), named as such: PanEcho has one class for mild and moderate.

## EchoAlign aortic stenosis screening

The block has the rows of the model's own report page (`_as_block` of `html_parser.py`), in its order and words:
the grade (always, highlighted only when `flagged`; "normal" reads "None" / « Aucune »), P(severe), P(any), the released
classifier with its call ("2 % (Flagged, threshold 2 %)" / « 2 % (Signalé, seuil 2 %) ») and the velocity. The call is
the stored one, never worked out from the two rounded percentages. `asScreeningBlock.test.tsx` compares it with the
page. Every 0.1.x result is read from its stored outputs. When one lacks a field:

- no grade, no classifier (or no probability of it), or no velocity: no such row, as on the page;
- no call: the threshold alone, "2 % (threshold 2 %)", where the page says "Not flagged";
- no threshold: the call alone, "2 % (Flagged)";
- no probabilities and no velocity: the block stays for the grade alone. A moderate or severe grade that is only in the
  summary, the text or the key heads counts as an AI output that could not be read: never "no abnormality".

## Conclusion without a finding

"Measured" counts when at least one measured value was compared with a cut-off, "AI" when the model ran
and at least one AI rule was evaluated.

| Sources | English | French |
|---|---|---|
| measured + AI | No significant abnormality detected (measured + AI) | Aucune anomalie significative détectée (mesures + IA) |
| AI only | No significant abnormality detected (AI only) | Aucune anomalie significative détectée (IA seule) |
| measured only | No significant abnormality detected (measured) | Aucune anomalie significative détectée (mesures) |
| none | Not assessed: this report could not interpret any result | Non évalué : ce rapport n'a pu interpréter aucun résultat |

`echoReport/storedReport.ts` completes the report the viewer builds with what the stored result says:

- PanEcho 1.3.1+ / EchoAlign 0.1.11+: a source counts when the viewer read it (the study's SR values may be
  there only for the viewer) or `structuredReport.conclusionSources` says so. `reportNotAssessed` gives
  "Not assessed" and the findings the AI flagged, never "no abnormality".
  A skipped EchoAlign study shows it too.
- Earlier results keep the sentence they always had, "(measured + AI)", unless app-config.js sets
  `echoReport: { rewordEarlierResults: true }` (off by default; needs the clinical owner's approval). When on,
  "measured" counts only when the study's SR values, or without them the rows of the stored report, have a
  value with a cut-off. The flow and the phase of a row are read from its label.
- In every result, a stored finding never becomes "no abnormality": a measured one stays unless the viewer
  lists the same finding as measured, and an AI one stays when the conclusion would otherwise be empty or an AI
  output cannot be read, unless a normal measured value of the same concept outranks it (section note).
- SR values that the drawer cannot read give "Not assessed: some measured values could not be read", or beside a
  finding "Incomplete report: ...", with any release of the model.
- The rows and sentences are always those of the current thresholds file, whose version the drawer carries, also
  for results stored with an earlier one. The viewer does not read `earlierWording`, which is for the HTML pages.

The sentence "No significant abnormality" is never shown, whatever the release, when a part of the result that
could change it was not read. The conclusion then lists the findings it has and says why it may be incomplete:

| What is missing | English | French |
|---|---|---|
| an AI output that is there but has no known answer | Some AI results could not be read: this conclusion may be incomplete. | Certains résultats de l'IA n'ont pas pu être lus : cette conclusion peut être incomplète. |
| `allHeads` of EchoAlign (only the key heads are left), or a damaged `predictions`, `binaryProbabilities` or `asScreening` | the same | the same |
| a stored finding, or the stored report | Some stored findings could not be read: this conclusion may be incomplete. | Certains résultats enregistrés n'ont pas pu être lus : cette conclusion peut être incomplète. |
| the sex, for a value normal for a man and abnormal for a woman | Sex not available: sex-specific limits not applied (LVIDd 5.5 cm). | Sexe non disponible : limites selon le sexe non appliquées (DTDVG 5,5 cm). |

Fields the viewer does not know are ignored.

Words: `echoReport/echoReportFr.ts` has the French of the class names and the SR terms that the engine leaves in
English, and the English of the class names that are no words ("none trace", "grade i"). A class reads as on the models'
own report pages (`_CLASSES`, `_CLASSES_OF`, `_NO_FINDING` of `html_parser.py` in pacs-ai-backend); what the pages say
is in `__fixtures__/reportPageWords.json`. An SR term it does not have is shown as the echo machine wrote it.


## PanEcho 1.3.3 / EchoAlign 0.1.13 and later

The viewer makes the report again from the model outputs and the stored measured rows (`readResult.ts` reads them,
`assembleReport.ts` applies the rules of `echo_report.py`) and `currentReport.ts` shows the stored one only when the two
are equal: rows, flags, numbers, units, both languages, notes, findings and sentence. If not, or if an output or a row
cannot be read, the drawer says "Not assessed: this report could not interpret any result" and lists what the AI flagged.

- The thresholds version has to be one of `READABLE_THRESHOLDS` (2026-12-25.11, .12 and .13), the keys of `CONFIG_OF`: each
  has the ranges that its reports were made with. Add a version there only after its report was read against these files.
- To follow a change of the engine: copy its thresholds file, port the change, make `__fixtures__/engineResults1*.json.br`
  again with `__fixtures__/engineResults.py` (its header says how) and run `engineResults.test.ts`.
- Since 2026-12-25.13 (PanEcho 1.3.4, EchoAlign 0.1.14):
  - the last item of a conclusion can be `abnormalNotRetained`: a highlighted row or a note has no line that represents it
    (`conclusionGrades`), or an AI LVEF is above 72 %. It is shown below the findings as a note, not as one of them;
  - `uncertainValues`: measured values that are negative or 0 although nothing says whether they can be. They are shown and
    named ("negative or zero value not verified: ..."), and the exam is not called normal;
  - an AI estimate above `plausibleRanges.aiMax` is not read, and is named in `impossibleValues`;
  - an item of these two lists without a range of its own has the `code`, `site` and `flowDirection` that decided it. The
    viewer checks it with them. The direction of a flow is read from `flowDirection` and the name only: a word of a flow in
    the method, mode, phase or view says nothing of the sign.
- The rows of a report up to PanEcho 1.3.2 / EchoAlign 0.1.12 have no code, flow, method or mode of their own. What their label
  says of these never clears a value: a 0 that only a regurgitation could have is not verified, and the exam is not called
  normal. `plausibleRanges.earlierUnits` has the limits of the units that only these rows have. Up to 0.1.10 the drawer does
  not show these rows without the SR: with such a value it says that the measured values were not read. So it does for a
  graded value out of its range, by its name alone or with what its label says, and for a computed row that is not a LAVI or
  an LVEDV index in mL/m² from 1 to 1500, whatever thresholds version the report gives. Without a unit, a row has the limit of
  `plausibleRanges.withoutUnit`, and a negative one with no known name is not verified.
- A value in s or m counts as 0 only below 0.0005: 0.04 s is a time, although it is printed as 0.0.
- A result with an output that the model does not have (in any of its lists of outputs, or a key of the EchoAlign summary
  that repeats no output), or a report to which nothing contributed, is not read, nor one that shows an impossible or
  uncertain value without naming it. Nobody knows of which model the outputs beside a foreign one are: none of the AI findings
  of such a result is shown, in an earlier release either. What `reportNotAssessed` lists as flagged is not repeated when
  the result has no output, or one of another model.
- A report of 2026-12-25.11 or .12 that shows a value that one of these rules leaves out or does not explain is compared with
  the rules of its time, then made again with those of today and their version, as `stored_report.py` does.
- An empty conclusion is not a normal exam: "No significant abnormality" is shown only when every output and row was
  read and none is abnormal, highlighted or impossible. The one other case is the sentence of a study that the AI did
  not run on and whose measured values the model graded itself. Else the sentence is "Abnormal AI estimate(s) shown in
  the sections but not listed here ..." or "Not assessed: ...".
- A row shows its `detail` ("PanEcho class: ...", "cut-off not indexed to body size", "do not read it as a
  measurement"). Its `displayFr` is shown only for a class without a French word here. It is highlighted when `flagged`, with or without a conclusion line.
  `band` and `vmaxBand` can be null.
- What the comparison cannot see: the `code` of a measured row (not shown), and normal measured rows that are missing.
- When the report has no measured value and the study has SR values, the drawer adds them with the measured cut-offs
  below. A normal one never changes a sentence into "no abnormality"; an impossible or unreadable one is left out and
  makes a normal exam "Not assessed". A report that has measured values keeps them, and the sex it was graded with.
- The engine uses the male cut-offs when it does not know the sex, and its sentence can be "No significant abnormality".
  When the open study is of a woman and a value that is normal for a man is abnormal for her, that sentence is not
  shown. A highlighted line of the conclusion (`sexFinding`) takes its place, also for a report stored as "male": "Male
  cut-offs were used but this patient is a woman: LVIDd 5.5 cm is above the female cut-off — not listed in the report".
  In every other case the sentence and its footnote are kept. A notice (`sexCutOffs`) then says whose cut-offs were used:
  when the sex is not known here either and matters ("Male cut-offs used: for a woman, LVIDd 5.5 cm would be graded
  otherwise."), when only the severity changes, or when the report was graded with the other sex.
- A measurement that is only shown and has a sign it cannot have (`plausibleRanges.sign`: -50 cm, or 0 for a size) is
  left out and named, and the exam is "Not assessed" or "Incomplete report". The engine does so since thresholds
  2026-12-25.12, and since .13 by the code, unit and name of the measurement; in an earlier report the viewer does.
- A measurement without a Finding Site has the site "Unspecified". The engine does not read an empty one.
- PanEcho 1.4.0 without a report is the result of the worklist (outputs of 1.0.0) and goes the earlier way.

For every release, the drawer waits for the list of results of the study and for its SR result before it shows a
conclusion. A list or an SR result that could not be loaded or read counts as measured values that were not read.

Earlier results open as before, except that these no longer read "No significant abnormality":

- an output that contradicts its probabilities or its threshold, or that no patient can have;
- a stored report that says it is incomplete or not normal, or has an abnormal or impossible measured row without a
  finding;
- SR values that are impossible, in another unit, or not loaded;
- an aortic stenosis screening that is abnormal without a call (EchoAlign grade moderate or severe, PanEcho before 1.1.3
  above the threshold of P(any AS)): "Abnormal AI estimate(s) shown in the sections but not listed here ...".

- an AI finding that a normal measured value overrules: it keeps its note, and the sentence is "Abnormal AI estimate(s)
  shown in the sections but not listed here ...", as the engine writes since thresholds 2026-12-25.3.

A version that the viewer does not know reads "Not assessed: this version is not known to the viewer". That result, one
whose fields cannot be parsed and one whose template fails never show the stored JSON, not even folded: it has the classes
("Normal") and numbers of the model. The measured values of the study are still shown (not after a failed template).

A study counts as "not run" only when the result gives one known reason and has no output. A reason that the viewer does
not know is never repeated.

## Source of truth

`echoReport/echo_report_thresholds.json` (schema `echo-report-thresholds/1`, version **2026-12-25.13**) is a
verbatim copy of `pacs-ai-backend/inference-models/PanEcho/data/echo_report_thresholds.json`; the same file is
used by the PanEcho / EchoAlign HTML reports and CardioAgent's chat summary. `echoReport/echoReport.ts` is a
port of the rules of `echo_report.py` that all the releases share; `echoReport.parity.test.ts` checks it
against the Python output (`__fixtures__/parityCases.json`, synthetic data). Change the thresholds in every copy and bump the version.

SR routing: each SR measurement goes to a section by its Finding Site (`srRouting`); measurement-name
overrides win (TAPSE recorded under Tricuspid Valve → right ventricle; mitral E, A, E/A, deceleration time
and E/e' → left ventricle diastolic function); Patient / Unspecified sites are not shown.

Sex-specific cut-offs use the DICOM PatientSex of the open study (from the loaded display sets), else the sex
stored in the result (`structuredReport.sex`). When both are unknown, a value above the male cut-off is abnormal
for both and is graded with the male cut-offs (footnote); a value between the two cut-offs is not graded.

## Measured cut-offs

| Structure | Rule | Value | Cut-offs (mild / moderate / severe) | Wording | Reference |
|---|---|---|---|---|---|
| lv | lvSize | lvidd | > male 5.8, 6.3, 6.8; female 5.2, 5.6, 6.1 | Mild LV dilation / Moderate LV dilation / Severe LV dilation | ase2015 |
| lv | lvSizeVolume | lvedvi | > male 74; female 61 | LV dilation (end-diastolic volume index) | ase2015 |
| lv | lvh | lvWall | > male 1.0, 1.3, 1.6; female 0.9, 1.2, 1.5 | Mild LV hypertrophy (wall thickness) / Moderate LV hypertrophy (wall thickness) / Severe LV hypertrophy (wall thickness) | ase2015 |
| lv | lvef | lvef | < 50, 40, 30 | Mildly reduced LVEF / Moderately reduced LVEF / Severely reduced LVEF | ase2015 |
| lv | gls | gls | < 16 | Reduced global longitudinal strain | ase2015strain |
| lv | wma | wmsi | > 1.0 | Regional wall motion abnormality | ase2015 |
| lv | fillingPressure | eOverEPrime | > 14 | Elevated E/e' (> 14): raised LV filling pressure likely | ase2016 |
| lv | lvotObstruction | lvotPeakGradient | ≥ 30, 50 | LVOT gradient ≥ 30 mmHg (obstruction) / LVOT gradient ≥ 50 mmHg (significant obstruction) | acc2020hcm |
| rv | rvTapse | tapse | < 1.7 | RV systolic dysfunction (TAPSE < 1.7 cm) | ase2015 |
| rv | rvSPrime | rvSPrime | < 9.5 | RV systolic dysfunction (S' < 9.5 cm/s) | ase2015 |
| rv | rvSize | rvBasal | > 4.1 | RV dilation (basal diameter > 4.1 cm) | ase2015 |
| la | laSize | lavi | > 34, 41, 48 | Mild LA enlargement / Moderate LA enlargement / Severe LA enlargement | ase2015 |
| ra | raSize | raArea | > 18 | RA enlargement (area > 18 cm²) | rudski2010 |
| ra | ivc | ivc | > 2.1 | Dilated IVC (> 2.1 cm): raised RA pressure possible | rudski2010 |
| av | aorticStenosis | echo-sr asGrading | Vmax ≥ 2.6 / 3.0 / 4.0 m/s or MG ≥ 20 / 40 mmHg; AVA < 1.0 cm² discordant | Mild aortic stenosis / Moderate aortic stenosis / Severe aortic stenosis | ase2017as |
| av | aorticRegurgitationPht | avPht | < 200 | Short AR pressure half-time (< 200 ms): severe aortic regurgitation possible | ase2017regurg |
| mv | mitralGradient | mvMeanGradient | ≥ 5, 10 | Elevated mitral mean gradient (≥ 5 mmHg): mitral stenosis possible / High mitral mean gradient (≥ 10 mmHg): severe mitral stenosis possible | ase2009stenosis |
| tv | trGradient | trPeakGradient | > 35, 50 | Elevated TR gradient (> 35 mmHg): pulmonary hypertension possible / High TR gradient (> 50 mmHg): pulmonary hypertension likely | rudski2010 |
| pv | pulmonicGradient | pvPeakGradient | ≥ 36, 64 | Pulmonic valve gradient ≥ 36 mmHg (moderate stenosis range) / Pulmonic valve gradient ≥ 64 mmHg (severe stenosis range) | ase2009stenosis |
| aorta | aorticRoot | aorticRoot | ≥ 4.0, 4.5, 5.0 | Dilated aortic root (≥ 4.0 cm) / Dilated aortic root (≥ 4.5 cm) / Aortic root aneurysm (≥ 5.0 cm) | esc2024aorta |
| aorta | ascendingAorta | ascendingAorta | ≥ 4.0, 4.5, 5.0 | Dilated ascending aorta (≥ 4.0 cm) / Dilated ascending aorta (≥ 4.5 cm) / Ascending aortic aneurysm (≥ 5.0 cm) | esc2024aorta |

Values are compared as displayed (rounded to the metric's digits). LAVI is the SR's index, else LA volume / BSA.

## References

- **ase2015**: Lang RM et al. Recommendations for cardiac chamber quantification by echocardiography in adults: an update from the ASE and the EACVI. J Am Soc Echocardiogr 2015;28:1-39.
- **ase2016**: Nagueh SF et al. Recommendations for the evaluation of left ventricular diastolic function by echocardiography: an update from the ASE and the EACVI. J Am Soc Echocardiogr 2016;29:277-314.
- **ase2017as**: Baumgartner H et al. Recommendations on the echocardiographic assessment of aortic valve stenosis: a focused update from the EACVI and the ASE. J Am Soc Echocardiogr 2017;30:372-392.
- **ase2017regurg**: Zoghbi WA et al. Recommendations for noninvasive evaluation of native valvular regurgitation: a report from the ASE. J Am Soc Echocardiogr 2017;30:303-371.
- **ase2009stenosis**: Baumgartner H et al. Echocardiographic assessment of valve stenosis: EAE/ASE recommendations for clinical practice. J Am Soc Echocardiogr 2009;22:1-23.
- **rudski2010**: Rudski LG et al. Guidelines for the echocardiographic assessment of the right heart in adults: a report from the ASE. J Am Soc Echocardiogr 2010;23:685-713.
- **acc2020valve**: Otto CM et al. 2020 ACC/AHA guideline for the management of patients with valvular heart disease. Circulation 2021;143:e72-e227.
- **acc2020hcm**: Ommen SR et al. 2020 AHA/ACC guideline for the diagnosis and treatment of patients with hypertrophic cardiomyopathy. Circulation 2020;142:e558-e631.
- **esc2022ph**: Humbert M et al. 2022 ESC/ERS guidelines for the diagnosis and treatment of pulmonary hypertension. Eur Heart J 2022;43:3618-3731.
- **esc2024aorta**: Mazzolai L et al. 2024 ESC guidelines for the management of peripheral arterial and aortic diseases. Eur Heart J 2024;45:3538-3700.
- **ase2015strain**: Voigt JU et al. Definitions for a common standard for 2D speckle tracking echocardiography: consensus document of the EACVI/ASE/Industry Task Force. J Am Soc Echocardiogr 2015;28:183-193.
