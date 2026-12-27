// French wording of what echoReport.ts leaves in English, as the Python engine does: the
// class names of the models and the terms of the sonographer's SR. Also the English words of the
// class names that are no words ("none trace") or that mislead beside their label. Applied when the
// report is drawn, so the built report stays the same as the one of the engine. The words are those
// of the models' own report pages (_CLASSES, _CLASSES_OF and _NO_FINDING in html_parser.py of
// PanEcho and EchoAlign in pacs-ai-backend): change them there too.
import type { AiRow, Lang, MeasuredRow } from './echoReport';

// By class name as displayed ("Moderately|Severely Increased" is "Moderately / Severely Increased").
const CLASS_NAMES: Record<string, string> = {
  // PanEcho
  Normal: 'Normale',
  None: 'Aucune',
  Present: 'Présentes',
  Mild: 'Légère',
  'Moderate / Severe': 'Modérée / sévère',
  'Mild / Moderate / Severe': 'Légère / modérée / sévère',
  'None / Trace': 'Aucune / minime',
  'none trace': 'Aucun / minime',
  'mild mod severe': 'Léger / modéré / sévère',
  'Mildly Increased': 'Légèrement augmentée',
  'Moderately / Severely Increased': 'Modérément / sévèrement augmentée',
  'Mildly Decreased': 'Légèrement réduite',
  'Moderately / Severely Decreased': 'Modérément / sévèrement réduite',
  'Normal / Hyperdynamic': 'Normale / hyperdynamique',
  Decreased: 'Réduite',
  'Mildly Dilated': 'Légèrement dilatée',
  'Moderately / Severely Dilated': 'Modérément / sévèrement dilatée',
  Dilated: 'Dilatée',
  Bicuspid: 'Bicuspide',
  // EchoAlign
  normal: 'Normale',
  borderline: 'Limite',
  trace: 'Minime',
  mild: 'Légère',
  moderate: 'Modérée',
  severe: 'Sévère',
  'mild enlargement': 'Dilatation légère',
  'moderate enlargement': 'Dilatation modérée',
  'severe enlargement': 'Dilatation sévère',
  'mildly reduced': 'Légèrement réduite',
  'moderately reduced': 'Modérément réduite',
  'severely reduced': 'Sévèrement réduite',
  'grade i': 'Dysfonction de grade I',
  'grade ii': 'Dysfonction de grade II',
  'grade iii': 'Dysfonction de grade III',
  'no mitral calcification': 'Aucune',
  'mac mild': 'Légère',
  'mac moderate': 'Modérée',
  'mac severe': 'Sévère',
};

// The English class names that are already words ("Mildly Increased") are not here.
const ENGLISH_CLASS_NAMES: Record<string, string> = {
  // PanEcho
  'none trace': 'None / trace',
  'mild mod severe': 'Mild / moderate / severe',
  // EchoAlign
  normal: 'Normal',
  borderline: 'Borderline',
  trace: 'Trace',
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
  'mild enlargement': 'Mild enlargement',
  'moderate enlargement': 'Moderate enlargement',
  'severe enlargement': 'Severe enlargement',
  'mildly reduced': 'Mildly reduced',
  'moderately reduced': 'Moderately reduced',
  'severely reduced': 'Severely reduced',
  'grade i': 'Grade I',
  'grade ii': 'Grade II',
  'grade iii': 'Grade III',
  'no mitral calcification': 'None',
  'mac mild': 'Mild',
  'mac moderate': 'Moderate',
  'mac severe': 'Severe',
};

// "Normal" beside the name of a finding reads as a normal bicuspid valve or a normal
// regurgitation: say that the finding is absent.
const ENGLISH_NO_FINDING = { normal: 'None' };
const ENGLISH_BY_OUTPUT: Record<string, Record<string, string>> = {
  'Any level of LV hypertrophy (increased wall thickness)': { Normal: 'Normal wall thickness' },
  'Bicuspid aortic valve': { Normal: 'Not detected' },
  la_enlargement_grade: {
    mild: 'Mild enlargement',
    moderate: 'Moderate enlargement',
    severe: 'Severe enlargement',
  },
  lvh_grade: ENGLISH_NO_FINDING,
  pulmonary_hypertension_grade: ENGLISH_NO_FINDING,
  aortic_stenosis_grade: ENGLISH_NO_FINDING,
  aortic_regurgitation_grade: ENGLISH_NO_FINDING,
  mitral_regurgitation_grade: ENGLISH_NO_FINDING,
  tricuspid_regurgitation_grade: ENGLISH_NO_FINDING,
};

const NO_FINDING = { normal: 'Aucune' };
const DILATATION = {
  mild: 'Dilatation légère',
  moderate: 'Dilatation modérée',
  severe: 'Dilatation sévère',
};

// Outputs whose label calls for another wording of the same class.
const CLASS_NAMES_BY_OUTPUT: Record<string, Record<string, string>> = {
  'Any level of LV hypertrophy (increased wall thickness)': {
    Increased: 'Épaisseur augmentée',
    Normal: 'Épaisseur normale',
  },
  'Moderate or greater LV hypertrophy (increased wall thickness)': {
    'Moderately / severely increased': 'Épaisseur modérément / sévèrement augmentée',
    'Normal or mildly increased': 'Épaisseur normale ou légèrement augmentée',
  },
  'LV diastolic function': {
    'Mild / Indeterminate': 'Dysfonction légère ou fonction indéterminée',
    'Moderate / Severe': 'Dysfonction modérée / sévère',
  },
  'Bicuspid aortic valve': { Normal: 'Non détectée' },
  la_enlargement_grade: DILATATION,
  lvh_grade: NO_FINDING,
  pulmonary_hypertension_grade: NO_FINDING,
  aortic_stenosis_grade: NO_FINDING,
  aortic_regurgitation_grade: NO_FINDING,
  mitral_regurgitation_grade: NO_FINDING,
  tricuspid_regurgitation_grade: NO_FINDING,
};

// Terms of the SR (DICOM code meanings), in lower case. A term that is not here is shown as the
// echo machine wrote it.
const SR_SITES: Record<string, string> = {
  'left ventricle': 'ventricule gauche',
  'left ventricle outflow tract': 'chambre de chasse VG',
  'left ventricular outflow tract': 'chambre de chasse VG',
  'medial mitral annulus': 'anneau mitral médial',
  'lateral mitral annulus': 'anneau mitral latéral',
  'pulmonary venous structure': 'veines pulmonaires',
  'right ventricle': 'ventricule droit',
  'left atrium': 'oreillette gauche',
  'right atrium': 'oreillette droite',
  'vena cava': 'veine cave',
  'inferior vena cava': 'veine cave inférieure',
  'aortic valve': 'valve aortique',
  'mitral valve': 'valve mitrale',
  'tricuspid valve': 'valve tricuspide',
  'pulmonic valve': 'valve pulmonaire',
  'pulmonary valve': 'valve pulmonaire',
  'pulmonary artery': 'artère pulmonaire',
  'main pulmonary artery': "tronc de l'artère pulmonaire",
  aorta: 'aorte',
  'aortic root': 'racine aortique',
  'ascending aorta': 'aorte ascendante',
  'descending aorta': 'aorte descendante',
  'aortic arch': 'crosse aortique',
  'sinus of valsalva': 'sinus de Valsalva',
  pericardium: 'péricarde',
  'vena contracta': 'vena contracta',
};

// Written alone these say nothing: the report puts the site before them.
const SR_GENERIC_MEASUREMENTS: Record<string, string> = {
  'peak velocity': 'vitesse maximale',
  'peak gradient': 'gradient maximal',
  'mean gradient': 'gradient moyen',
  'velocity time integral': 'intégrale temps-vitesse',
  diameter: 'diamètre',
  'cardiovascular orifice area': "surface de l'orifice",
  'cardiovascular orifice diameter': "diamètre de l'orifice",
  'pressure half-time': 'temps de demi-pression',
  'deceleration time': 'temps de décélération',
  'volume flow': 'débit volumique',
  'flow radius': 'rayon du flux',
  'alias velocity': "vitesse d'aliasing",
  'stroke volume': "volume d'éjection",
  'cardiac output': 'débit cardiaque',
  'cardiac index': 'index cardiaque',
  'peak tissue velocity': 'vitesse tissulaire maximale',
  'mean velocity': 'vitesse moyenne',
  'peak instantaneous flow rate': 'débit instantané maximal',
  'acceleration time': "temps d'accélération",
  'deceleration slope': 'pente de décélération',
  'acceleration slope': "pente d'accélération",
  'ejection time': "temps d'éjection",
  'stroke index': "volume d'éjection indexé",
  area: 'surface',
  distance: 'distance',
};

const SR_MEASUREMENTS: Record<string, string> = {
  'left ventricular ejection fraction': "Fraction d'éjection VG",
  'left ventricle internal end diastolic dimension': 'Diamètre interne VG en télédiastole',
  'left ventricle internal systolic dimension': 'Diamètre interne VG en systole',
  'left ventricular end diastolic volume': 'Volume télédiastolique VG',
  'left ventricular end systolic volume': 'Volume télésystolique VG',
  'interventricular septum diastolic thickness':
    'Épaisseur du septum interventriculaire en diastole',
  'left ventricle posterior wall diastolic thickness':
    'Épaisseur de la paroi postérieure VG en diastole',
  'global peak longitudinal strain': 'Strain longitudinal global maximal',
  'peak systolic strain': 'Strain systolique maximal',
  'lv wall motion score index': 'Score de cinétique segmentaire VG',
  'mitral valve e-wave peak velocity': "Vitesse maximale de l'onde E mitrale",
  'mitral valve a-wave peak velocity': "Vitesse maximale de l'onde A mitrale",
  'mitral valve e to a ratio': 'Rapport E/A mitral',
  'e velocity to average annulus e velocity': "Rapport E/e' moyen",
  'e velocity to annulus e velocity ratio': "Rapport E/e'",
  'tricuspid annular plane systolic excursion':
    "Excursion systolique de l'anneau tricuspide (TAPSE)",
  'tricuspid annular plane systolic excursion (tapse)':
    "Excursion systolique de l'anneau tricuspide (TAPSE)",
  'right ventricular base minor axis': 'Diamètre basal VD',
  'right ventricular base minor axis diameter': 'Diamètre basal VD',
  'left atrium systolic volume': 'Volume OG en systole',
  'left atrial end systolic volume index': 'Volume télésystolique OG indexé',
  'right atrium systolic area': 'Surface OD en systole',
  'inferior vena cava diameter': 'Diamètre de la veine cave inférieure',
  'aortic valve area': 'Surface valvulaire aortique',
  'aortic root diameter': 'Diamètre de la racine aortique',
  'ascending aortic diameter': "Diamètre de l'aorte ascendante",
};

// Method, flow direction, cardiac phase and mode.
const SR_QUALIFIERS: Record<string, string> = {
  'Continuity Equation by Velocity Time Integral': 'équation de continuité par ITV',
  'Continuity Equation by Peak Velocity': 'équation de continuité par Vmax',
  'Continuity Equation': 'équation de continuité',
  'Method of Disks, Biplane': 'méthode des disques, biplan',
  'Method of Disks, Single Plane': 'méthode des disques, monoplan',
  'Single Plane': 'monoplan',
  Biplane: 'biplan',
  Planimetry: 'planimétrie',
  'Proximal Isovelocity Surface Area': 'PISA',
  'Regurgitant Flow': 'flux de régurgitation',
  'Antegrade Flow': 'flux antérograde',
  'Retrograde Flow': 'flux rétrograde',
  'Early Diastole': 'protodiastole',
  'End Diastole': 'télédiastole',
  'End Systole': 'télésystole',
  'Doppler Continuous Wave': 'Doppler continu',
  'Doppler Pulsed': 'Doppler pulsé',
  'Doppler Color Flow': 'Doppler couleur',
  'Tissue Doppler Imaging': 'Doppler tissulaire',
  '2D mode': 'mode 2D',
  'M mode': 'mode M',
  Systole: 'systole',
  Diastole: 'diastole',
};
// Longest first: "Biplane" is in "Method of Disks, Biplane".
const QUALIFIER = new RegExp(
  `(\\(|, )(${Object.keys(SR_QUALIFIERS)
    .sort((a, b) => b.length - a.length)
    .join('|')})(?=\\)|, )`,
  'gi'
);
const QUALIFIER_BY_LOWER_CASE = Object.fromEntries(
  Object.entries(SR_QUALIFIERS).map(([en, fr]) => [en.toLowerCase(), fr])
);

const withQualifiers = (text: string): string =>
  text.replace(
    QUALIFIER,
    (_match, before, term) => before + QUALIFIER_BY_LOWER_CASE[term.toLowerCase()]
  );

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const withDecimalComma = (text: string): string => text.replace(/(\d)\.(\d)/g, '$1,$2');

/** The value of an AI output: a number with its unit, or the class the model called. */
export function aiRowText(
  row: Pick<AiRow, 'key' | 'display' | 'value' | 'displayFr'>,
  lang: Lang
): string {
  const { key, display } = row;
  if (row.value !== undefined && row.value !== null) {
    return lang === 'fr' ? withDecimalComma(display) : display;
  }
  if (lang !== 'fr') {
    return ENGLISH_BY_OUTPUT[key]?.[display] ?? ENGLISH_CLASS_NAMES[display] ?? display;
  }
  // The engine's own French only for a class that has no word here: it gives "Normal /
  // Hyperdynamique" to a feminine label.
  return (
    CLASS_NAMES_BY_OUTPUT[key]?.[display] ?? CLASS_NAMES[display] ?? (row.displayFr || display)
  );
}

export function measuredRowText(row: MeasuredRow, lang: Lang): string {
  return lang === 'fr' ? withDecimalComma(row.display) : row.display;
}

export function measuredRowLabel(row: MeasuredRow, lang: Lang): string {
  if (lang !== 'fr') {
    return row.label;
  }
  if (row.labelFr) {
    return row.labelFr;
  }
  const site = String(row.site ?? '');
  const measurement = String(row.measurement ?? '');
  const generic = SR_GENERIC_MEASUREMENTS[measurement.toLowerCase()];
  const name = generic
    ? site
      ? `${capitalized(SR_SITES[site.toLowerCase()] ?? site)} : ${generic}`
      : capitalized(generic)
    : SR_MEASUREMENTS[measurement.toLowerCase()];
  // The label is the name (after the site when generic), then the qualifiers in parentheses.
  const nameLength = generic && site ? site.length + 1 + measurement.length : measurement.length;
  return (name ?? row.label.slice(0, nameLength)) + withQualifiers(row.label.slice(nameLength));
}

/**
 * A conclusion or note: worded in French already, but for the method of a measured value and
 * the "stenosis range" of a pulmonic gradient, which the French gives as a stenosis.
 */
export function findingText(text: { en: string; fr: string }, lang: Lang): string {
  return lang === 'fr'
    ? withQualifiers(text.fr).replace(/\((sténose (?:modérée|sévère))\)/, '(valeurs de $1)')
    : text.en;
}

/** What the measured AS grade rests on ("AV mean gradient 46 mmHg") and its note on the AVA. */
export function asGradeText(text: string, lang: Lang): string {
  const shown = text.replace(/cm2/g, 'cm²');
  if (lang !== 'fr') {
    return shown;
  }
  return withDecimalComma(
    shown
      .replace(/^AV Vmax/, 'Vmax aortique')
      .replace(/^AV mean gradient/, 'Gradient moyen aortique')
      .replace(/^AVA/, 'SVA')
      .replace('with non-severe Vmax and mean gradient', 'avec Vmax et gradient moyen non sévères')
      .replace(
        ': discordant grading, consider low-flow, low-gradient AS',
        ' : gradation discordante, envisager une SA à bas débit et bas gradient'
      )
  );
}
