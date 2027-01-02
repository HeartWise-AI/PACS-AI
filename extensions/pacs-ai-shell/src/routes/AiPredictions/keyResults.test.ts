import { compareKeyResults, keyResultModel, summarizeKeyResult } from './keyResults';
import { translate as t, translateFrench as tFrench } from './testSupport';
import {
  clipCases,
  storedClip,
  storedJepa,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/coronaryReadingFixtures';
import {
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620 as samples,
  storedDeepCoroSyntaxV620NearZero as nearZero,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxFixtures';

describe('key results', () => {
  const both = (model: string, result: unknown) => [
    summarizeKeyResult(model, result, t, null, 'en-US'),
    summarizeKeyResult(model, result, tFrench, null, 'fr'),
  ];
  const jepa = (result: unknown) => both('DeepCORO-JEPA', result);
  const clip = (segments: Record<string, [number, string]>) =>
    both('DeepCoro_CLIP_generic', storedClip(segments));
  const NOT_ASSESSED = ['Not assessed', 'Non évalué'];
  const SEE_REPORT = ['Not assessed, see the report', 'Non évalué, voir le rapport'];

  test('a result of another procedure phase is never given as the reading of the exam', () => {
    const stored = storedJepa('normal') as Record<string, unknown>;
    const plain = jepa(stored);
    expect(jepa({ ...stored, diagnosticSelection: { runPhase: 'post_pci' } })).toEqual([
      `Post-PCI, less reliable · ${plain[0]}`,
      `Post-ICP, moins fiable · ${plain[1]}`,
    ]);
    expect(jepa({ ...stored, runPhase: 'post_pci' })[0]).toContain('Post-PCI, less reliable');
    expect(jepa({ ...stored, diagnosticSelection: { runPhase: 'diagnostic' } })).toEqual(plain);
  });

  test.each([
    ['normal', 'No significant stenosis', 'Aucune sténose significative'],
    ['unflagged 50% mid LAD', 'LAD: mid LAD moderate ~50%', 'IVA : IVA moyenne modérée ~50 %'],
    [
      'unflagged 68% prox LAD, fr3',
      'LAD: prox LAD intermediate ~70%',
      'IVA : IVA proximale intermédiaire ~70 %',
    ],
    [
      'abnormal FFR, no lesion',
      'Predicted physiology (LAD): predicted FFR 0.76 and iFR 0.82 abnormal (prox and mid LAD; probability abnormal ~70% and ~90%)',
      'Physiologie prédite (IVA) : FFR prédite 0,76 et iFR prédite 0,82 anormales (IVA proximale et moyenne ; probabilité anormale ~70 % et ~90 %)',
    ],
    [
      'abnormal FFR, LAD 40%',
      'Predicted physiology (LAD): predicted FFR 0.76 and iFR 0.82 abnormal (prox and mid LAD; probability abnormal ~70% and ~90%) · LAD: prox LAD mild to moderate ~40%',
      'Physiologie prédite (IVA) : FFR prédite 0,76 et iFR prédite 0,82 anormales (IVA proximale et moyenne ; probabilité anormale ~70 % et ~90 %) · IVA : IVA proximale légère à modérée ~40 %',
    ],
    [
      'abnormal FFR, LAD 40%, fr3',
      'LAD: severe by predicted FFR 0.76 and iFR 0.82 (prox and mid LAD; probability abnormal ~70% and ~90%); prox LAD moderate ~40%',
      "IVA : sévère selon la FFR prédite 0,76 et l'iFR prédite 0,82 (IVA proximale et moyenne ; probabilité anormale ~70 % et ~90 %) ; IVA proximale modérée ~40 %",
    ],
    // The LAD line of fr1 does not say it; the stored call does.
    [
      'abnormal FFR, LAD 40%, fr1',
      'Predicted physiology (LAD): abnormal · LAD: prox LAD moderate ~40%',
      'Physiologie prédite (IVA) : anormale · IVA : IVA proximale modérée ~40 %',
    ],
    [
      'severe and flagged',
      'LAD: mid LAD severe ~80%, then dist LAD mild ~25%; D2 moderate ~65% · LCx: OM1 moderate ~65%',
      'IVA : IVA moyenne sévère ~80 %, puis IVA distale légère ~25 % ; D2 modérée ~65 % · Cx : OM1 modérée ~65 %',
    ],
    [
      'left main 47%, not flagged',
      'Left main: left main severe ~50% · RCA: mid RCA critical ~95%',
      'Tronc commun : tronc commun sévère ~50 % · CD : CD moyenne critique ~95 %',
    ],
    [
      'calcified, thrombus',
      'LAD: prox LAD severe ~80% (calcified, thrombus)',
      'IVA : IVA proximale sévère ~80 % (calcifiée, thrombus)',
    ],
    // The page tags them in its table; its lines only sum up a mild segment.
    [
      'thrombus and CTO flags on mild segments',
      'Thrombus flag: prox LAD; CTO flag: dist RCA · LAD, RCA: mild disease, no significant stenosis',
      'Thrombus signalé : IVA proximale ; CTO signalée : CD distale · IVA, CD : atteinte légère, sans sténose significative',
    ],
    ['CTO', 'RCA: dist RCA occluded (CTO)', 'CD : CD distale occluse (CTO)'],
    [
      'right side not imaged',
      'LAD: prox LAD severe ~80% · Not imaged: RCA',
      'IVA : IVA proximale sévère ~80 % · Non imagé : CD',
    ],
    // A vessel with a reading is never also "not imaged".
    [
      'part of the LAD not assessed',
      'LAD: prox LAD severe ~80%',
      'IVA : IVA proximale sévère ~80 %',
    ],
    ['nothing imaged', ...NOT_ASSESSED],
  ])('DeepCORO-JEPA, %s: the lines its page shows', (name, en, fr) => {
    expect(jepa(storedJepa(name))).toEqual([en, fr]);
  });

  test.each<[string, (predictions: any) => void]>([
    ['unknown rules', p => (p.final_reading.rules = 'fr10')],
    ['rules never deployed', p => (p.final_reading.rules = 'fr5')],
    ['rules that are not a name', p => (p.final_reading.rules = null)],
    ['a number for the rules', p => (p.final_reading.rules = 8)],
    ['a reading that is a text', p => (p.final_reading = 'fr8')],
    ['a missing segment', p => delete p.segments.prox_lad],
    ['a damaged segment', p => (p.segments.prox_lad = 'corrupt')],
    ['no %', p => (p.segments.mid_lad.display_pct = null)],
    ['a % below 0', p => (p.segments.mid_lad.display_pct = -5)],
    ['a % above 100', p => (p.segments.mid_lad.display_pct = 101)],
    ['an unknown state', p => (p.segments.mid_lad.display_state = 'maybe')],
    [
      'severe at 20%',
      p => Object.assign(p.segments.mid_lad, { display_state: 'severe', display_pct: 20 }),
    ],
    ['flagged, but not in its state', p => (p.segments.mid_lad.significant = true)],
    ['occluded, against its category', p => (p.segments.prox_lad.occluded = true)],
    ['a CTO tag without an occlusion', p => (p.segments.prox_lad.occlusion_tag = 'CTO')],
    ['a category of another %', p => (p.segments.prox_lad.display_category = 'severe')],
    ['a word of another %', p => (p.segments.prox_lad.display_severity = 'severe')],
    [
      'severe and thrombus on a segment that was not assessed',
      p =>
        Object.assign(p.segments.prox_lad, {
          assessed: false,
          display_pct: 85,
          display_state: 'severe',
          significant: true,
          thrombus: true,
        }),
    ],
    [
      'a thrombus flag alone on a segment that was not assessed',
      p =>
        (p.segments.prox_lad = {
          ...storedJepa('nothing imaged').predictions.segments.D1,
          thrombus: true,
        }),
    ],
    ['a dominance that is neither left nor right', p => (p.coronary_dominance = { call: 'both' })],
    ['a physiology that is assessed or not in words', p => (p.lad_physiology.assessed = 'no')],
    ['an FFR call that is not yes or no', p => (p.lad_physiology.ffr_abnormal = 'true')],
  ])('DeepCORO-JEPA is not assessed: %s', (_name, damage) => {
    const result = storedJepa('normal');
    damage(result.predictions);
    expect(jepa(result)).toEqual(NOT_ASSESSED);
  });

  test.each<[string, string, (predictions: any) => void]>([
    [
      'another word and %',
      'calcified, thrombus',
      p => {
        Object.assign(p.final_reading.lines[1], {
          en: 'prox LAD mild ~10%',
          fr: 'IVA proximale légère ~10 %',
        });
      },
    ],
    [
      'no thrombus nor calcification',
      'calcified, thrombus',
      p => {
        Object.assign(p.final_reading.lines[1], {
          en: 'prox LAD severe ~80%',
          fr: 'IVA proximale sévère ~80 %',
        });
      },
    ],
    [
      'no CTO',
      'CTO',
      p => {
        Object.assign(p.final_reading.lines[3], {
          en: 'dist RCA occluded',
          fr: 'CD distale occluse',
        });
      },
    ],
    [
      'another text in French only',
      'mild everywhere',
      p => {
        p.final_reading.lines[1].fr = 'pas de maladie significative';
      },
    ],
    [
      'no disease where there is mild disease',
      'mild everywhere',
      p => {
        for (const line of p.final_reading.lines.slice(1, 4)) {
          Object.assign(line, { en: 'no significant disease', fr: 'pas de maladie significative' });
        }
      },
    ],
    [
      'a lesion that no segment has',
      'normal',
      p => {
        Object.assign(p.final_reading.lines[1], {
          en: 'mid LAD severe ~80%',
          fr: 'IVA moyenne sévère ~80 %',
          band: 'red',
        });
      },
    ],
    [
      'no abnormal FFR in the French line, fr3',
      'abnormal FFR, no lesion, fr3',
      p => {
        p.final_reading.lines[1].fr = 'pas de maladie significative';
      },
    ],
    [
      'a physiology that is not abnormal',
      'abnormal FFR, no lesion',
      p => {
        p.final_reading.physiology.text = {
          en: 'predicted FFR 0.91 and iFR 0.95 not abnormal',
          fr: 'FFR prédite 0,91 et iFR prédite 0,95 non anormales',
        };
      },
    ],
    ['no physiology', 'abnormal FFR, no lesion', p => delete p.final_reading.physiology],
    [
      'a severe segment that its line does not have',
      'normal',
      p => {
        Object.assign(p.segments.mid_lad, {
          display_state: 'severe',
          display_pct: 80,
          display_category: 'severe',
          significant: true,
        });
      },
    ],
    [
      'an abnormal FFR that the reading does not have',
      'normal',
      p => {
        p.lad_physiology.ffr_abnormal = true;
      },
    ],
    ['a missing line', 'normal', p => p.final_reading.lines.splice(1, 1)],
  ])(
    'DeepCORO-JEPA, stored lines that are not those of its segments: %s',
    (_name, name, damage) => {
      const result = storedJepa(name);
      damage(result.predictions);
      expect(jepa(result)).toEqual(SEE_REPORT);
    }
  );

  // Stored by the container itself: from 2.2.11 it writes the state severe from 45%.
  test.each(['fr7', 'fr8'])('the left main is severe from 45%%, flagged or not: %s', rules => {
    for (const flag of ['flagged', 'not flagged']) {
      for (const pct of [45, 47, 49]) {
        expect(jepa(storedJepa(`left main ${pct}%, ${flag}, ${rules}`))[0]).toBe(
          'Left main: left main severe ~50% · RCA: mid RCA critical ~95%'
        );
      }
      expect(jepa(storedJepa(`left main 44%, ${flag}, ${rules}`))[0]).toContain(
        'left main mild to moderate ~40%'
      );
    }
  });

  test('an FFR or iFR without its call is not assessed, and the row says so', () => {
    const said = [
      'Predicted physiology (LAD): not assessed',
      'Physiologie prédite (IVA) : non évaluée',
    ];
    for (const physiology of [
      { ffr: 0.72, ifr: 0.8 },
      { ffr: 0.72, ffr_abnormal: null, ifr: 0.8, ifr_abnormal: null },
      {},
    ]) {
      const result = storedJepa('no FFR or iFR output');
      result.predictions.lad_physiology = physiology;
      expect(jepa(result)).toEqual(said);
      const old = storedJepa('unflagged 68% prox LAD, fr3');
      old.predictions.lad_physiology = physiology;
      expect(jepa(old)).toEqual([
        `${said[0]} · LAD: prox LAD intermediate ~70%`,
        `${said[1]} · IVA : IVA proximale intermédiaire ~70 %`,
      ]);
    }
  });

  test('a physiology stored as null is one that was not given', () => {
    const result = storedJepa('no FFR or iFR output');
    result.predictions.final_reading.physiology = null;
    result.predictions.lad_physiology = null;
    expect(jepa(result)[0]).toBe('No significant stenosis');
  });

  test('a coronary result without anything to read is not assessed', () => {
    for (const result of [null, 'text', {}, { predictions: {} }, { predictions: 'Error' }]) {
      expect(jepa(result)).toEqual(NOT_ASSESSED);
      expect(both('DeepCoro_CLIP_generic', result)).toEqual(NOT_ASSESSED);
    }
  });

  test('a result stored before the final reading is not read again: see its report', () => {
    const old = storedJepa('severe and flagged');
    delete old.predictions.final_reading;
    expect(jepa(old)).toEqual(SEE_REPORT);
    expect(
      jepa({ predictions: { segments: { prox_lad: { display_pct: 100, occluded: true } } } })
    ).toEqual(SEE_REPORT);
    const oldClip = storedClip({ 'Left Main Branch': [85, 's'] });
    delete oldClip.final_reading;
    expect(both('DeepCoro_CLIP_generic', oldClip)).toEqual(SEE_REPORT);
  });

  test('DeepCoro CLIP generic, under both its names', () => {
    expect(clip({})).toEqual(['No stenosis flagged', 'Aucune sténose signalée']);
    expect(clip({ 'Mid LAD': [68, ''] })).toEqual([
      'LAD: mid LAD moderate ~65%',
      'IVA : IVA moyenne modérée ~65 %',
    ]);
    expect(clip({ 'Mid LAD': [10, 'tk'] })).toEqual([
      'LAD: no stenosis flagged, mild disease by the estimated %; thrombus flag: mid LAD; CTO flag: mid LAD',
      'IVA : aucune sténose signalée, atteinte légère selon le % estimé ; thrombus signalé : IVA moyenne ; CTO signalée : IVA moyenne',
    ]);
    expect(clip({ LVp: [0.4, 'st'] })).toEqual([
      'Flagged on the posterior LV branch: stenosis, thrombus',
      'Signalé sur la branche ventriculaire gauche postérieure : sténose, thrombus',
    ]);
    // The left main comes first, and French agrees with it.
    expect(
      clip({
        'Left Main Branch': [85, 's'],
        'Proximal LAD': [10, 's'],
        'Mid RCA': [69.96, 's'],
        'Branch Vessel': [1, 's'],
      })
    ).toEqual([
      'Left main: left main: stenosis flagged · RCA: mid RCA severe ~70% · LAD: prox LAD mild ~10% · LCx: ramus: stenosis flagged',
      'Tronc commun : tronc commun : sténose signalée · CD : CD moyenne sévère ~70 % · IVA : IVA proximale légère ~10 % · Cx : ramus : sténose signalée',
    ]);
    expect(keyResultModel('DeepCORO-CLIP')).toBe('clip-generic');
  });

  test.each<[string, (result: any) => void]>([
    ['an estimate below 0', r => (r.predictions['Mid LAD'].regression = -50)],
    ['an estimate above 100', r => (r.predictions['Mid LAD'].regression = 250)],
    ['an estimate that is not a number', r => (r.predictions['Mid LAD'].regression = NaN)],
    ['an unknown stenosis call', r => (r.predictions['Mid LAD'].diagnosis_stenosis = 'Normal')],
    ['an unknown thrombus call', r => (r.predictions['Mid LAD'].diagnosis_thrombus = '')],
    ['a missing segment', r => delete r.predictions['Left Main Branch']],
    ['unknown rules', r => (r.final_reading.rules = 'fr10')],
  ])('DeepCoro CLIP generic is not assessed: %s', (_name, damage) => {
    const result = storedClip({});
    damage(result);
    expect(both('DeepCoro_CLIP_generic', result)).toEqual(NOT_ASSESSED);
  });

  describe('a coronary run against the previous one', () => {
    const compare = (latest: unknown, previous: unknown, model = 'DeepCORO-JEPA') =>
      compareKeyResults(
        model,
        { result: latest, modelVersion: null },
        { result: previous, modelVersion: null },
        t
      );
    const changed = (name: string, change: (predictions: any) => void) => {
      const result = storedJepa(name);
      change(result.predictions);
      return result;
    };

    test('the rules fr9 alone are no difference', () => {
      // The same segments under both rules: only the name and the words of the reading change.
      const flag = ' (flagged by the model, to verify)';
      const words = { en: 'D1 mild to moderate ~40%', fr: 'D1 légère à modérée ~40 %' };
      const run = (rules: string, en: string, fr: string) =>
        changed('normal', p => {
          p.segments.D1.display_pct = 40;
          p.segments.D1.display_category = 'moderate';
          p.segments.D1.display_state = 'possible';
          p.segments.D1.significant = true;
          p.final_reading.rules = rules;
          Object.assign(p.final_reading.lines[1], { en, fr, band: 'yellow' });
        });
      const fr8 = run('fr8', words.en + flag, `${words.fr} (signalée par le modèle, à vérifier)`);
      expect(compare(run('fr9', words.en, words.fr), fr8)).toBeNull();
      for (const { segments } of clipCases) {
        expect(
          compare(storedClip(segments, 'fr9'), storedClip(segments), 'DeepCoro_CLIP_generic')
        ).toBeNull();
      }
    });

    test('the same reading in the words of two versions does not differ', () => {
      expect(compare(storedJepa('normal'), storedJepa('normal'))).toBeNull();
      expect(compare(storedJepa('flagged D2'), storedJepa('flagged D2, fr3'))).toBeNull();
    });

    test('a lesion, a state, a call or the physiology that changes differs', () => {
      const normal = storedJepa('normal');
      for (const name of [
        'flagged D2',
        'unflagged 50% mid LAD',
        'abnormal FFR, no lesion',
        'thrombus and CTO flags on mild segments',
        'right side not imaged',
      ]) {
        expect([name, compare(storedJepa(name), normal)]).toEqual([name, 'result']);
      }
      expect(compare(storedJepa('CTO'), storedJepa('acute occlusion'))).toBe('result');
      // The PDA goes from the RCA to the LCx.
      expect(compare(storedJepa('left dominant'), storedJepa('right dominant, same PDA'))).toBe(
        'result'
      );
      expect(
        compare(
          storedClip({ 'Mid LAD': [10, 't'] }),
          storedClip({ 'Mid LAD': [10, ''] }),
          'DeepCORO-CLIP'
        )
      ).toBe('result');
    });

    test('a run without a reading is said not to be comparable, across versions too', () => {
      const old = changed('normal', p => delete p.final_reading);
      expect(compare(storedJepa('severe and flagged'), old)).toBe('not-compared');
      expect(compare(old, storedJepa('normal'))).toBe('not-compared');
    });
  });

  test('scores and calls of the other main models', () => {
    expect(
      summarizeKeyResult(
        'DeepCORO-CTO',
        {
          predictions: {
            jctoScore: { predictedInteger: 2, difficulty: 'difficult' },
            ctoArtery: 'RCA',
          },
        },
        t
      )
    ).toBe('J-CTO 2 (difficult) · RCA');
    expect(
      summarizeKeyResult(
        'DeepCORO_MACE',
        {
          predictions: {
            primary: {
              compositeMace: { probability: 0.634, aboveResearchThreshold: true },
              urgentRevascularization: { probability: 0.1 },
              nonFatalMyocardialInfarction: { probability: 0.05 },
              completeCoronaryOcclusion: { probability: 0.1 },
            },
          },
        },
        t
      )
    ).toBe('Intermediate risk at 1 year (combined score 0.23)');
    // A result without the three probabilities has no risk group.
    expect(
      summarizeKeyResult(
        'DeepCORO_MACE',
        { predictions: { primary: { compositeMace: { probability: 0.634 } } } },
        t
      )
    ).toBeNull();
    expect(
      summarizeKeyResult(
        'CathEF-CLIP',
        { predictions: { LVEF: { value: 44.6 }, reducedEF: { diagnosis: 'reduced' } } },
        t
      )
    ).toBe('LVEF 45% · reduced');
    expect(
      summarizeKeyResult(
        'DeepRV-CLIP',
        { predictions: { abnormalRV: { diagnosis: 'abnormal', probability: 0.716 } } },
        t
      )
    ).toBe('RV function abnormal (probability 0.72)');
    expect(
      summarizeKeyResult(
        'PanEcho',
        {
          diagnosis: JSON.stringify({
            'Left ventricular (LV) ejection fraction': '58.4 % (Normal)',
          }),
          predictions: {},
        },
        t
      )
    ).toBe('LVEF 58.4 % (Normal)');
  });

  test('the words of DeepCORO-CTO and PanEcho are translated', () => {
    const cto = (difficulty: string, ctoArtery: string) =>
      both('DeepCORO-CTO', {
        predictions: { jctoScore: { predictedInteger: 3, difficulty }, ctoArtery },
      });
    expect(cto('very difficult', 'LAD')).toEqual([
      'J-CTO 3 (very difficult) · LAD',
      'J-CTO 3 (très difficile) · IVA',
    ]);
    expect(cto('easy', 'LCx')[1]).toBe('J-CTO 3 (facile) · Cx');
    // A word this page does not know is shown as stored.
    expect(cto('extreme', 'Ramus')[1]).toBe('J-CTO 3 (extreme) · Ramus');

    const panEcho = (lvef: string) =>
      both('PanEcho', {
        diagnosis: JSON.stringify({ 'Left ventricular (LV) ejection fraction': lvef }),
        predictions: {},
      });
    expect(panEcho('47.3 % (Mildly Abnormal)')).toEqual([
      'LVEF 47.3 % (Mildly Abnormal)',
      'FEVG 47,3 % (légèrement anormale)',
    ]);
    expect(panEcho('58.4 % (Normal)')[1]).toBe('FEVG 58,4 % (normale)');
    expect(panEcho('58.4 %')[1]).toBe('FEVG 58,4 %');
  });

  test.each([
    [samples['0'], 'SYNTAX under 23 · estimated score 0', 'SYNTAX inférieur à 23 · score estimé 0'],
    [nearZero, 'SYNTAX under 23 · estimated score 0.4', 'SYNTAX inférieur à 23 · score estimé 0,4'],
    [
      samples['12.0'],
      'SYNTAX under 23 · estimated score 17.1',
      'SYNTAX inférieur à 23 · score estimé 17,1',
    ],
    [
      samples['16.17'],
      'SYNTAX under 23 · estimated score 22.9',
      'SYNTAX inférieur à 23 · score estimé 22,9',
    ],
    [
      samples['16.18'],
      `SYNTAX 23 or more · estimated score 23.0`,
      `SYNTAX de 23 ou plus · score estimé 23,0`,
    ],
    [
      samples['20.0'],
      `SYNTAX 23 or more · estimated score 26.7`,
      `SYNTAX de 23 ou plus · score estimé 26,7`,
    ],
    [
      samples['26.38'],
      `SYNTAX 33 or more · estimated score 33.0`,
      `SYNTAX de 33 ou plus · score estimé 33,0`,
    ],
    [
      samples['31.0'],
      `SYNTAX 33 or more · estimated score 37.6`,
      `SYNTAX de 33 ou plus · score estimé 37,6`,
    ],
  ])('DeepCORO-SYNTAX 6.2.0 gives its class, then the score %#', (result, english, french) => {
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.2.0')).toBe(english);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.2.0')).toBe(french);
  });

  const { syntax, territory, screening, ...rest } = samples['12.0'].predictions;
  const { modelLeft: _left, modelRight: _right, ...sides } = territory;
  const missing = ['SYNTAX · screening: call not given', 'SYNTAX · dépistage : classe non fournie'];
  const unreadable = ['SYNTAX · result could not be read', 'SYNTAX · résultat illisible'];
  const unsupported = [
    'SYNTAX · version not supported by this viewer',
    'SYNTAX · version non prise en charge par cette visionneuse',
  ];
  test.each([
    ['no call', '6.2.0', { ...rest, syntax, territory, screening: {} }, missing],
    [
      'none of the fields that tell 6.2.0, and the category of an earlier version',
      '6.2.0',
      { syntax: { value: 17.1, band: 'Low (1-22)' }, territory: sides },
      unreadable,
    ],
    [
      'a call that does not agree with a category of zero',
      '6.2.0',
      { ...samples['0'].predictions, screening: { ...screening, call: 'high' } },
      unreadable,
    ],
    [
      'a negative score',
      '6.2.0',
      { ...rest, screening, syntax: { ...syntax, value: -5 } },
      unreadable,
    ],
    [
      'a huge score',
      '6.2.0',
      { ...rest, screening, syntax: { ...syntax, value: 1e21 } },
      unreadable,
    ],
    ['a score in words', '6.0.6', { syntax: { value: 'high' } }, unreadable],
    ['no screening result', '6.0.6', { syntax: { value: 12, band: 'Low (1-22)' } }, unreadable],
    ['a later version', '6.3.0', samples['12.0'].predictions, unsupported],
    ['a later major version', '7.0.0', samples['0'].predictions, unsupported],
    ['no version', null, samples['12.0'].predictions, unsupported],
  ])(
    'DeepCORO-SYNTAX gives no class and no number: %s (%s)',
    (_name, version, stored, [english, french]) => {
      const result = { predictions: stored };
      expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, version)).toBe(english);
      expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, version)).toBe(french);
    }
  );

  test('an earlier DeepCORO-SYNTAX result flagged under 23 is 23 or more, with its estimate', () => {
    const result = storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.0.6')).toBe(
      "SYNTAX ≥ 23 (model's estimate 22.9)"
    );
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.0.6')).toBe(
      'SYNTAX ≥ 23 (estimation du modèle 22,9)'
    );
  });

  test.each([
    [0, 'Zero', 0, 'SYNTAX 0 (Zero)'],
    [12, 'Low (1-22)', 1, 'SYNTAX 12 (Low (1-22))'],
    [24, 'Intermediate (23-32)', 2, 'SYNTAX 24 (Intermediate (23-32))'],
    [24.4, 'Intermediate (23-32)', 2, 'SYNTAX 24.4 (Intermediate (23-32))'],
  ])('an earlier DeepCORO-SYNTAX result reads as before %#', (value, band, index, expected) => {
    const result = storedDeepCoroSyntaxV604(value, band, index);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.0.6')).toBe(expected);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.0.6')).toBe(expected);
  });

  test('other models and unexpected payloads have no key result', () => {
    expect(keyResultModel('EchoPrime')).toBeNull();
    expect(summarizeKeyResult('EchoPrime', { predictions: {} }, t)).toBeNull();
    expect(summarizeKeyResult('PanEcho', null, t)).toBeNull();
    expect(summarizeKeyResult('PanEcho', { diagnosis: 'not json' }, t)).toBeNull();
  });

  describe('against the previous run', () => {
    const old = storedDeepCoroSyntaxV604;
    const low = old(12, 'Low (1-22)', 1);
    const flaggedLow = old(22.9, 'Low (1-22)', 1);
    const middle = old(24, 'Intermediate (23-32)', 2);
    const other = samples['20.0'];
    const compare = (
      [latest, latestVersion]: [unknown, string],
      [previous, previousVersion]: [unknown, string]
    ) =>
      compareKeyResults(
        'DeepCORO-SYNTAX',
        { result: latest, modelVersion: latestVersion },
        { result: previous, modelVersion: previousVersion },
        t
      );

    test.each<[string, [unknown, string], [unknown, string], string | null]>([
      ['flagged, both', [other, '6.2.0'], [flaggedLow, '6.0.6'], null],
      ['flagged, by the category too', [other, '6.2.0'], [middle, '6.0.6'], null],
      ['33 or more, against a flag for 23', [samples['31.0'], '6.2.0'], [middle, '6.0.6'], null],
      ['under 23, both', [samples['12.0'], '6.2.0'], [low, '6.0.4'], null],
      ['newly flagged', [other, '6.2.0'], [low, '6.0.6'], 'screening-call'],
      ['no more flagged', [samples['12.0'], '6.2.1'], [flaggedLow, '6.0.6'], 'screening-call'],
      ['a return to the old scale', [low, '6.0.6'], [other, '6.2.0'], 'screening-call'],
      ['the same scale', [other, '6.2.0'], [samples['16.18'], '6.2.0'], 'result'],
      ['the same result', [other, '6.2.0'], [other, '6.2.1'], null],
      ['the same old scale', [middle, '6.0.6'], [flaggedLow, '6.0.4'], 'result'],
      ['a previous result that cannot be read', [other, '6.2.0'], [{}, '6.0.6'], null],
      ['a result that cannot be read', [{}, '6.2.0'], [low, '6.0.6'], null],
      ['a version that is not known', [other, '6.3.0'], [other, '6.2.0'], null],
    ])('DeepCORO-SYNTAX: %s', (_name, latest, previous, expected) => {
      expect(compare(latest, previous)).toBe(expected);
    });

    test('another model differs by its key result', () => {
      const lvef = (value: number) => ({
        result: { predictions: { LVEF: { value } } },
        modelVersion: '1.0.0',
      });
      expect(compareKeyResults('CathEF-CLIP', lvef(44), lvef(60), t)).toBe('result');
      expect(compareKeyResults('CathEF-CLIP', lvef(44), lvef(44.1), t)).toBeNull();
      expect(
        compareKeyResults('CathEF-CLIP', lvef(44), { result: {}, modelVersion: null }, t)
      ).toBeNull();
    });
  });
});
