#!/usr/bin/env node
/**
 * MoveKit Exercise Catalog Builder for CuraFit (MoveKit-Native v2)
 *
 * Transforms the licensed MoveKit exercise library (`metadata.json`, 588 exercises,
 * 100% backed by 720p H.264 MP4 + 720px WebP posters on Cloudflare R2) into
 * CuraFit's canonical `data/exercises.json` and `data/exercises-i18n.json` contracts,
 * preserving full MoveKit metadata (`implementsNeeded`, `aliases`, `tags`, `benefits`,
 * `useCases`, `shortDescription`, `durationSeconds`) and structured `coachingCues`
 * ready for both in-player visual cues and future dialect voice audio packs.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MOVEKIT_METADATA = process.env.MOVEKIT_METADATA || 'E:\\Workouts videos\\complete-exercise-library-metadata\\metadata.json';
const PUBLIC_BASE_URL = (process.env.CATALOG_PUBLIC_BASE_URL || 'https://pub-2c247a5ddc9243d291db0b2dfa9d79c9.r2.dev').replace(/\/+$/, '');
const DIST_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const EXISTING_EXERCISES_PATH = path.join(DIST_ROOT, 'data', 'exercises.json');
const EXISTING_I18N_PATH = path.join(DIST_ROOT, 'data', 'exercises-i18n.json');

const CATALOG_VERSION = '20261130-movekit.2';

function mapMuscleIds(label, nameLower, role) {
  switch (label) {
    case 'Chest':
      if (/incline|upper|clavicular/.test(nameLower)) return ['pectoralis_major', 'pecs_clavicular'];
      return ['pectoralis_major'];
    case 'Back':
      if (/pull.?up|chin.?up|pulldown|lat\b|pullover/.test(nameLower)) return ['latissimus_dorsi', 'rhomboids'];
      if (/face pull|rear|reverse fly|band pull.?apart/.test(nameLower)) return ['rhomboids', 'traps_middle'];
      return ['latissimus_dorsi', 'rhomboids'];
    case 'Lower Back':
      return ['erector_spinae'];
    case 'Shoulders':
      if (/rear|reverse|face pull|bent.?over/.test(nameLower)) return ['delt_posterior'];
      if (/lateral|side raise|lu raise|upright/.test(nameLower)) return ['delt_lateral'];
      if (/front raise|press|push/.test(nameLower)) return ['delt_anterior', ...(role === 'primary' ? ['delt_lateral'] : [])];
      if (/external rotation|internal rotation|rotator|cuban|wall slide|scaption/.test(nameLower)) return ['rotator_cuff', 'deltoid'];
      return ['deltoid'];
    case 'Biceps':
      if (/hammer|reverse curl|zottman/.test(nameLower)) return ['biceps_brachii', 'brachialis'];
      return ['biceps_brachii'];
    case 'Triceps':
      if (/overhead|french|skull|lying.*extension/.test(nameLower)) return ['triceps_brachii', 'triceps_long_head'];
      return ['triceps_brachii'];
    case 'Forearms':
      if (/reverse|extension|extensor/.test(nameLower)) return ['wrist_extensors', 'brachioradialis'];
      return ['wrist_flexors', 'brachioradialis'];
    case 'Core':
      if (/side plank|oblique|woodchop|pallof|russian|twist|windshield|bicycle|suitcase|side bend/.test(nameLower)) {
        return ['obliques', 'rectus_abdominis'];
      }
      if (/plank|dead bug|bird dog|rollout|hollow|bear|crawl|carry|walk|hold/.test(nameLower)) {
        return ['rectus_abdominis', 'transversus_abdominis'];
      }
      return ['rectus_abdominis'];
    case 'Glutes':
      if (/abduct|clamshell|monster|lateral band|fire hydrant|side.?lying/.test(nameLower)) {
        return ['gluteus_medius', 'gluteus_maximus'];
      }
      return ['gluteus_maximus'];
    case 'Quadriceps':
      return ['quadriceps'];
    case 'Hamstrings':
      return ['hamstring_complex'];
    case 'Adductors':
      return ['hip_adductors'];
    case 'Calves':
      if (/seated calf|soleus/.test(nameLower)) return ['soleus', 'gastrocnemius'];
      return ['gastrocnemius', 'soleus'];
    case 'Tibialis':
      return ['tibialis_anterior'];
    case 'Trapezius':
      if (/shrug|upright|farmer|carry/.test(nameLower)) return ['traps_upper'];
      if (/y.?raise|prone y|lower trap/.test(nameLower)) return ['traps_lower'];
      return ['traps_upper', 'traps_middle'];
    case 'Neck':
      if (/flexion/.test(nameLower)) return ['neck_flexors'];
      return ['neck_extensors'];
    default:
      return ['rectus_abdominis'];
  }
}

const EQUIP_MAP = {
  'Bodyweight': { equipment_id: 'bodyweight', kind: 'primary' },
  'Barbell': { equipment_id: 'barbell', kind: 'primary' },
  'Dumbbell': { equipment_id: 'dumbbell', kind: 'primary' },
  'Kettlebell': { equipment_id: 'kettlebell', kind: 'primary' },
  'Cable Machine': { equipment_id: 'cable', kind: 'primary' },
  'Machine': { equipment_id: 'machine', kind: 'primary' },
  'Band': { equipment_id: 'resistance_band', kind: 'primary' },
  'Pull-up Bar': { equipment_id: 'pullup_bar', kind: 'setup' },
  'Bench': { equipment_id: 'flat_bench', kind: 'setup' },
  'Dip Bars': { equipment_id: 'dip_bars', kind: 'setup' },
  'Chair': { equipment_id: 'flat_bench', kind: 'setup' },
  'Box': { equipment_id: 'plyo_box', kind: 'setup' },
  'Medicine Ball': { equipment_id: 'medicine_ball', kind: 'primary' },
  'Weight Plate': { equipment_id: 'weight_plate', kind: 'primary' },
  'Stability Ball': { equipment_id: 'swiss_ball', kind: 'setup' },
  'Foam Roller': { equipment_id: 'foam_roller', kind: 'setup' },
  'TRX': { equipment_id: 'suspension_trainer', kind: 'primary' },
  'Landmine': { equipment_id: 'landmine', kind: 'primary' },
  'Sled': { equipment_id: 'sled', kind: 'primary' },
  'Slider': { equipment_id: 'sliders', kind: 'setup' },
  'Battle Ropes': { equipment_id: 'battle_ropes', kind: 'primary' },
  'Squat Rack': { equipment_id: 'squat_rack', kind: 'setup' },
  'Wall': { equipment_id: 'wall', kind: 'setup' },
  'Bicycle': { equipment_id: 'cardio_machine', kind: 'primary' },
  'Wrist Roller': { equipment_id: 'weight_plate', kind: 'primary' },
  'Backpack': { equipment_id: 'other', kind: 'primary' },
  'Towel': { equipment_id: 'other', kind: 'primary' },
  'Dowel': { equipment_id: 'other', kind: 'primary' },
  'Pole': { equipment_id: 'other', kind: 'primary' }
};

function mapEquipment(rawEquip, nameLower) {
  const seen = new Set();
  const out = [];
  for (const label of rawEquip || []) {
    const mapped = EQUIP_MAP[label];
    if (!mapped) continue;
    let id = mapped.equipment_id;
    if (label === 'Barbell' && /\bez.?bar\b/.test(nameLower)) id = 'ez_bar';
    if (label === 'Barbell' && /\btrap bar\b|\bhex bar\b/.test(nameLower)) id = 'trap_bar';
    if (label === 'Machine' && /\bsmith\b/.test(nameLower)) id = 'smith_machine';
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ equipment_id: id, kind: mapped.kind });
  }
  if (!out.length) {
    out.push({ equipment_id: 'bodyweight', kind: 'primary' });
  } else if (!out.some(e => e.kind === 'primary')) {
    const hasOnlySetup = out.every(e => e.kind === 'setup');
    if (hasOnlySetup && !seen.has('bodyweight')) {
      out.unshift({ equipment_id: 'bodyweight', kind: 'primary' });
    } else {
      out[0].kind = 'primary';
    }
  }
  return out;
}

function resolveModality(mkPatterns, nameLower) {
  const pset = new Set(mkPatterns || []);
  if (pset.has('Stretch') || /\bstretch\b/.test(nameLower)) return 'stretch';
  if (pset.has('Mobility') || /\bmobility\b|\bfoam roll\b|\bcar\b|\bdislocate\b|\bopener\b/.test(nameLower)) return 'mobility';
  if (pset.has('Plyometric') || /\bplyo\b|\bjump\b|\bbound\b|\bexplosive\b/.test(nameLower)) return 'plyometric';
  if (pset.has('Cardio') && !pset.has('Squat') && !pset.has('Push') && !pset.has('Pull') && !pset.has('Hinge') && !pset.has('Lunge')) {
    return 'cardio';
  }
  return 'strength';
}

function resolvePattern(item, nameLower, primaryMuscles) {
  const mkPatterns = item.movementPattern || [];
  const p0 = mkPatterns[0] || '';
  const prim = new Set(primaryMuscles || []);

  if (/\bshrug\b|\bscapular\b/.test(nameLower)) return 'scapular_elevation';
  if (/\bwrist curl\b|\bfinger curl\b|\bgrip\b|\bpinch\b|\bdead hang\b|\bfarmer/.test(nameLower)) {
    if (/\bfarmer\b|\bsuitcase\b|\bwaiter\b|\bcarry\b|\bwalk\b/.test(nameLower)) return 'carry';
    if (/reverse|exten/.test(nameLower)) return 'wrist_extension';
    return 'wrist_flexion';
  }
  if (/\bwrist\b.*exten|reverse.*wrist/.test(nameLower)) return 'wrist_extension';
  if (/\bcalf\b|\bheel raise\b|\bplantar/.test(nameLower)) return 'plantar_flexion';
  if (/\btibialis\b|\btoe raise\b|\bdorsiflex/.test(nameLower)) return 'dorsiflexion';
  if (/\bleg extension\b|\bknee extension\b|\bquad extension\b|\bsissy\b/.test(nameLower)) return 'knee_extension';
  if (/\bleg curl\b|\bhamstring curl\b|\bnordic\b|\bglute.?ham\b/.test(nameLower)) return 'knee_flexion';
  if (/\bhip thrust\b|\bglute bridge\b|\bbridge\b|\bkickback\b|\bdonkey kick\b|\bpull.?through\b/.test(nameLower)) return 'hip_extension';
  if (/\badduct|copenhagen|groin/.test(nameLower)) return 'hip_adduction';
  if (mkPatterns.includes('Hip Abduction') || /\babduct|clamshell|fire hydrant|monster walk|lateral band walk/.test(nameLower)) return 'hip_abduction';

  if ((prim.has('Biceps') || /\bcurl\b/.test(nameLower)) && !/leg curl|hamstring|wrist|nordic/.test(nameLower)) return 'elbow_flexion';
  if ((prim.has('Triceps') || /\btricep|pushdown|skull.?crusher|kickback|french press|overhead.*extension/.test(nameLower)) && !/\bglute\b|\bhip\b|\bleg\b|\bback extension\b/.test(nameLower)) {
    if (/\bdip\b|\bbench\b|\bpush.?up\b/.test(nameLower) && prim.has('Chest')) return 'horizontal_push';
    return 'elbow_extension';
  }

  if (/\blateral raise\b|\bside raise\b|\bupright row\b|\by.?raise\b|\blu raise\b/.test(nameLower)) return 'shoulder_abduction';
  if (/\bfront raise\b|\bplate raise\b/.test(nameLower)) return 'shoulder_flexion';
  if (/\bexternal rotation\b|\binternal rotation\b|\bface pull\b|\brear delt\b|\breverse fly\b|\breverse pec\b|\bpull.?apart\b/.test(nameLower)) {
    if (/rotation/.test(nameLower)) return 'rotation';
    return 'horizontal_pull';
  }

  if (mkPatterns.includes('Lunge') || /\blunge\b|\bsplit squat\b|\bstep.?up\b|\bstep.?down\b/.test(nameLower)) return 'lunge';
  if (mkPatterns.includes('Squat') || /\bsquat\b|\bleg press\b|\bwall sit\b/.test(nameLower)) return 'squat';
  if (mkPatterns.includes('Hinge') || /\bdeadlift\b|\brdl\b|\bgood morning\b|\bswing\b|\bhyperextension\b|\bback extension\b|\bsuperman\b/.test(nameLower)) {
    if (/\bback extension\b|\bhyperextension\b|\bsuperman\b/.test(nameLower) && prim.has('Lower Back')) return 'spinal_extension';
    return 'hinge';
  }

  if (mkPatterns.includes('Push') || prim.has('Chest') || /\bpress\b|\bpush.?up\b|\bfly\b|\bflye\b|\bpec deck\b|\bdip\b|\bcrossover\b/.test(nameLower)) {
    if (/\boverhead\b|\bshoulder press\b|\bmilitary\b|\barnold\b|\bz.?press\b|\bpush press\b|\bhandstand\b|\bpike push\b|\blandmine press\b/.test(nameLower) || (prim.has('Shoulders') && !prim.has('Chest'))) {
      return 'vertical_push';
    }
    return 'horizontal_push';
  }
  if (mkPatterns.includes('Pull') || prim.has('Back') || /\brow\b|\bpull.?up\b|\bchin.?up\b|\bpulldown\b|\bpullover\b/.test(nameLower)) {
    if (/\bpull.?up\b|\bchin.?up\b|\bpulldown\b|\bstraight.?arm\b|\bpullover\b|\bmuscle.?up\b/.test(nameLower)) {
      return 'vertical_pull';
    }
    return 'horizontal_pull';
  }

  if (/\bpallof\b|\bbird.?dog\b|\bshoulder tap\b|\bdead bug\b|\banti.?rotation\b|\brenegade\b/.test(nameLower)) return 'anti_rotation';
  if (mkPatterns.includes('Carry') || /\bcarry\b|\bfarmer\b/.test(nameLower)) return 'carry';
  if (mkPatterns.includes('Rotation') || /\bwoodchop\b|\brussian twist\b|\brotation\b|\btwist\b/.test(nameLower)) {
    return 'rotation';
  }
  if (mkPatterns.includes('Core') || prim.has('Core')) {
    if (/\bside plank\b|\bside bend\b|\bsuitcase\b/.test(nameLower)) return 'anti_lateral_flexion';
    if (/\bplank\b|\brollout\b|\bab wheel\b|\bhollow\b|\bmountain climber\b|\bbear\b/.test(nameLower)) return 'anti_extension';
    if (/\bcrunch\b|\bsit.?up\b|\bleg raise\b|\bknee raise\b|\bv.?up\b|\btoe touch\b|\bflutter\b|\bscissor\b|\bbicycle\b|\bdragon\b/.test(nameLower)) return 'spinal_flexion';
    return 'anti_extension';
  }

  if (mkPatterns.includes('Cardio') || /\bwalk\b|\brun\b|\bsprint\b|\bcycle\b|\bmarch\b|\bhigh knee\b/.test(nameLower)) return 'gait';
  if (prim.has('Lower Back')) return 'spinal_extension';
  if (prim.has('Shoulders')) return 'shoulder_abduction';
  if (prim.has('Trapezius')) return 'scapular_elevation';
  if (prim.has('Glutes')) return 'hip_extension';
  if (prim.has('Quadriceps')) return 'squat';
  if (prim.has('Hamstrings')) return 'hinge';
  if (prim.has('Calves')) return 'plantar_flexion';
  return p0 === 'Isolation' ? 'other' : 'other';
}

function resolveLoadMode(equipment, nameLower) {
  if (/\bassisted\b/.test(nameLower)) return 'assisted';
  const ids = new Set(equipment.map(e => e.equipment_id));
  const externalIds = ['barbell', 'ez_bar', 'trap_bar', 'dumbbell', 'kettlebell', 'cable', 'machine', 'smith_machine', 'weight_plate', 'medicine_ball', 'landmine', 'sled'];
  if (externalIds.some(id => ids.has(id))) return 'external';
  if (ids.has('resistance_band') && !ids.has('bodyweight')) return 'variable';
  return 'bodyweight';
}

function resolveTracking(modality, pattern, loadMode, nameLower) {
  if (/\bplank\b|\bhold\b|\bhang\b|\bwall sit\b|\bisometric\b/.test(nameLower) || modality === 'stretch') {
    return loadMode === 'external' ? 'time_weight' : 'time';
  }
  if (pattern === 'carry' || /\bwalk\b|\bsled\b|\bcrawl\b|\bsprint\b/.test(nameLower)) {
    return loadMode === 'external' ? 'time_weight' : 'distance_time';
  }
  if (modality === 'cardio') return 'time';
  return loadMode === 'bodyweight' ? 'bodyweight_reps' : 'weight_reps';
}

function resolveLaterality(nameLower) {
  if (/\balternating\b|\bwalking lunge\b|\bmountain climber\b|\bbicycle\b|\bflutter\b|\bscissor\b|\bbear crawl\b/.test(nameLower)) return 'alternating';
  if (/\bsingle.?arm\b|\bone.?arm\b|\bsingle.?leg\b|\bone.?leg\b|\bunilateral\b|\bbulgarian\b|\bsplit squat\b|\blunge\b|\bstep.?up\b|\bside plank\b|\bside.?lying\b|\bsuitcase\b|\bpistol\b|\bcossack\b|\bmeadows\b|\bconcentration\b/.test(nameLower)) {
    return 'unilateral';
  }
  return 'bilateral';
}

function resolveMechanic(pattern, mkPatterns) {
  const isoPatterns = new Set([
    'elbow_flexion', 'elbow_extension', 'shoulder_abduction', 'shoulder_flexion',
    'knee_extension', 'knee_flexion', 'plantar_flexion', 'dorsiflexion',
    'wrist_flexion', 'wrist_extension', 'hip_abduction', 'hip_adduction',
    'scapular_elevation'
  ]);
  if (isoPatterns.has(pattern) || (mkPatterns || []).includes('Isolation')) return 'isolation';
  return 'compound';
}

function resolveSafeForInjuries(nameLower) {
  const safe = [];
  if (/\bhammer curls?\b|\bneutral.?grip.*curls?\b|\bdead bugs?\b|\bglute bridges?\b/.test(nameLower)) {
    safe.push('wrist_pain');
  }
  if (/\bbox squats?\b|\bwall sits?\b|\bglute bridges?\b|\bhip thrusts?\b/.test(nameLower) && !/\bjump\b|\bplyo\b/.test(nameLower)) {
    safe.push('knee_pain');
  }
  if (/\bglute bridges?\b|\bbird.?dogs?\b|\bdead bugs?\b|\bpallof\b|\bchest.?supported\b|\bseal rows?\b/.test(nameLower)) {
    safe.push('lower_back_pain');
  }
  if (/\bface pulls?\b|\bexternal rotations?\b|\bband pull.?aparts?\b|\blandmine press/.test(nameLower)) {
    safe.push('shoulder_pain');
  }
  return safe.length ? safe : undefined;
}

function resolveForceVector(pattern) {
  if (['horizontal_push', 'vertical_push', 'squat', 'lunge', 'knee_extension', 'elbow_extension', 'plantar_flexion', 'shoulder_abduction', 'shoulder_flexion', 'wrist_extension'].includes(pattern)) return 'push';
  if (['horizontal_pull', 'vertical_pull', 'hinge', 'knee_flexion', 'elbow_flexion', 'scapular_elevation', 'wrist_flexion'].includes(pattern)) return 'pull';
  if (['anti_extension', 'anti_rotation', 'anti_lateral_flexion', 'anti_flexion'].includes(pattern)) return 'static';
  return null;
}

// Curated slug-specific idiomatic Arabic names for special MoveKit variations & iconic drills
const CURATED_SLUG_AR = {
  '90-90-hip-switches': 'تبديل دوران الورك (90/90)',
  'abdominals-stretch-variation-one': 'إطالة الكوبرا لعضلات البطن',
  'abdominals-stretch-variation-two': 'إطالة عضلات البطن على الأرض',
  'abdominals-stretch-variation-three': 'إطالة عضلات البطن واقفاً',
  'abdominals-stretch-variation-four': 'إطالة عضلات البطن على كرة الثبات',
  'adductor-groin-stretch': 'إطالة العضلات الضامة للورك',
  'anti-gravity-press': 'ضغط أكتاف ضد الجاذبية بالدامبل',
  'arc-trainer': 'كارديو جهاز القوس المتقطع (Arc Trainer)',
  'archer-push-up': 'ضغط الرامي بوزن الجسم',
  'arm-circles-front-back': 'دوائر الذراعين للأمام والخلف لإحماء الكتفين',
  'worlds-greatest-stretch': 'إطالة الجسم الكاملة المتقدمة لإحماء المفاصل',
  'open-book-rotation': 'تدوير الصدر بوضعية فتح الكتاب',
  'thread-the-needle': 'تدوير أعلى الظهر (تمرير الذراع)',
  'cat-cow': 'مرونة العمود الفقري (القطة والبقرة)',
  'childs-pose': 'وضعية الطفل لإرخاء أسفل الظهر',
  'dead-bug': 'تمرين الحشرة الميتة لثبات الجذع',
  'bird-dog': 'تمرين التوازن العكسي للظهر والجذع',
  'pallof-press': 'ضغط بالوف لمقاومة التفاف الجذع',
  'wall-sit': 'جلوس ثابت على الحائط للفخذ الأمامي',
  'dead-hang': 'تعلّق حر على العقلة للقبضة والكتفين',
  'face-pull': 'سحب للوجه بالكابل للكتف الخلفي',
  'cable-face-pull': 'سحب للوجه بالكابل للكتف الخلفي',
  'meadows-row': 'تجديف ميدوز أحادي الذراع على اللاندماين',
  'yates-row': 'تجديف ييتس بالبار بقبضة معكوسة',
  'zottman-curl': 'ثني زوتمان للبايسبس والساعدين',
  'zercher-squat': 'سكوات زيرشر الأمامي بالبار',
  'z-press': 'ضغط أكتاف جالساً على الأرض (Z-Press)',
  'nordic-hamstring-curl': 'ثني نورديك للفخذ الخلفي',
  'copenhagen-plank': 'بلانك كوبنهاجن للعضلات الضامة والجذع',
  'prying-goblet-squat': 'سكوات كوبلت العميق لفتح الورك',
  'towel-isometric-curls': 'ثني ثابت للبايسبس بالمنشفة'
};

const PHRASE_MAP_AR = [
  ['barbell bench press', 'ضغط صدر مستوٍ بالبار'],
  ['incline barbell bench press', 'ضغط صدر علوي بالبار'],
  ['decline barbell bench press', 'ضغط صدر سفلي بالبار'],
  ['dumbbell bench press', 'ضغط صدر مستوٍ بالدامبل'],
  ['incline dumbbell bench press', 'ضغط صدر علوي بالدامبل'],
  ['incline dumbbell press', 'ضغط صدر علوي بالدامبل'],
  ['decline dumbbell bench press', 'ضغط صدر سفلي بالدامبل'],
  ['close grip bench press', 'ضغط صدر بالبار بقبضة ضيقة'],
  ['wide grip barbell bench press', 'ضغط صدر بالبار بقبضة واسعة'],
  ['dumbbell fly', 'تفتيح صدر بالدامبل'],
  ['incline dumbbell fly', 'تفتيح صدر علوي بالدامبل'],
  ['cable crossover', 'تفتيح صدر بالكابل'],
  ['cable fly', 'تفتيح صدر بالكابل'],
  ['pec deck', 'تفتيح صدر على جهاز الفراشة'],
  ['chest press', 'ضغط صدر'],
  ['push up', 'ضغط بوزن الجسم'],
  ['push ups', 'ضغط بوزن الجسم'],
  ['diamond push up', 'ضغط ماسي للترايسبس'],
  ['diamond push ups', 'ضغط ماسي للترايسبس'],
  ['incline push up', 'ضغط مائل للأعلى'],
  ['decline push up', 'ضغط مائل للأسفل'],
  ['pull up', 'عقلة بقبضة أمامية'],
  ['pull ups', 'عقلة بقبضة أمامية'],
  ['chin up', 'عقلة بقبضة معكوسة'],
  ['chin ups', 'عقلة بقبضة معكوسة'],
  ['lat pulldown', 'سحب علوي للظهر بالكابل'],
  ['seated cable row', 'تجديف جالساً بالكابل'],
  ['bent over row', 'تجديف مع انحناء الجذع'],
  ['barbell row', 'تجديف بالبار'],
  ['dumbbell row', 'تجديف بالدامبل'],
  ['t bar row', 'تجديف على بار T'],
  ['face pull', 'سحب للوجه بالكابل'],
  ['barbell squat', 'سكوات خلفي بالبار'],
  ['back squat', 'سكوات خلفي بالبار'],
  ['front squat', 'سكوات أمامي بالبار'],
  ['goblet squat', 'سكوات كوبلت'],
  ['bulgarian split squat', 'سكوات بلغاري بساق واحدة'],
  ['split squat', 'سكوات متباعد'],
  ['hack squat', 'هاك سكوات'],
  ['pistol squat', 'سكوات مسدس بساق واحدة'],
  ['box squat', 'سكوات على الصندوق'],
  ['sumo squat', 'سكوات سومو'],
  ['zercher squat', 'سكوات زيرشر'],
  ['sissy squat', 'سيسي سكوات للفخذ الأمامي'],
  ['leg press', 'دفع الأرجل على الجهاز'],
  ['leg extension', 'فرد الركبة على الجهاز'],
  ['leg curl', 'ثني الركبة للخلف على الجهاز'],
  ['hamstring curl', 'ثني الفخذ الخلفي'],
  ['nordic hamstring curl', 'ثني نورديك للفخذ الخلفي'],
  ['romanian deadlift', 'رفعة ميتة رومانية'],
  ['stiff leg deadlift', 'رفعة ميتة بساقين مستقيمتين'],
  ['sumo deadlift', 'رفعة ميتة سومو'],
  ['trap bar deadlift', 'رفعة ميتة بالبار السداسي'],
  ['deadlift', 'رفعة ميتة'],
  ['hip thrust', 'دفع الحوض للأرداف'],
  ['glute bridge', 'جسر الأرداف'],
  ['good morning', 'انحناء الورك للخلف'],
  ['walking lunge', 'لانج بالمشي'],
  ['reverse lunge', 'لانج للخلف'],
  ['forward lunge', 'لانج للأمام'],
  ['lateral lunge', 'لانج جانبي'],
  ['curtsy lunge', 'لانج متقاطع للخلف'],
  ['step up', 'صعود الصندوق'],
  ['calf raise', 'رفع السمانة'],
  ['overhead press', 'ضغط كتف للأعلى'],
  ['shoulder press', 'ضغط أكتاف'],
  ['military press', 'ضغط عسكري للأكتاف'],
  ['arnold press', 'ضغط أرنولد للأكتاف'],
  ['lateral raise', 'رفرفة جانبية للأكتاف'],
  ['front raise', 'رفرفة أمامية للأكتاف'],
  ['rear delt fly', 'رفرفة خلفية للأكتاف'],
  ['reverse fly', 'رفرفة خلفية للأكتاف'],
  ['upright row', 'سحب علوي للأكتاف'],
  ['bicep curl', 'ثني البايسبس'],
  ['biceps curl', 'ثني البايسبس'],
  ['hammer curl', 'ثني هامر للبايسبس'],
  ['preacher curl', 'ثني البايسبس على بنش الارتكاز'],
  ['concentration curl', 'ثني تركيز للبايسبس'],
  ['zottman curl', 'ثني زوتمان للبايسبس والساعد'],
  ['tricep pushdown', 'دفع الترايسبس للأسفل بالكابل'],
  ['triceps pushdown', 'دفع الترايسبس للأسفل بالكابل'],
  ['tricep extension', 'تمديد الترايسبس'],
  ['triceps extension', 'تمديد الترايسبس'],
  ['skull crusher', 'تمديد الترايسبس مستلقياً'],
  ['skull crushers', 'تمديد الترايسبس مستلقياً'],
  ['tricep kickback', 'رفس خلفي للترايسبس'],
  ['wrist curl', 'ثني المعصم للساعد'],
  ['wrist roller', 'لف المعصم للساعد'],
  ['side plank', 'بلانك جانبي'],
  ['plank', 'ثبات البلانك للجذع'],
  ['dead bug', 'تمرين الحشرة الميتة للجذع'],
  ['bird dog', 'تمرين التوازن العكسي للظهر والجذع'],
  ['russian twist', 'التفاف روسي للبطن الجانبي'],
  ['pallof press', 'ضغط بالوف لمقاومة الالتفاف'],
  ['woodchopper', 'التفاف قطري للجذع'],
  ['mountain climber', 'تسلق الجبل للبطن'],
  ['mountain climbers', 'تسلق الجبل للبطن'],
  ['hanging leg raise', 'رفع الساقين معلقاً للبطن'],
  ['leg raise', 'رفع الساقين للبطن'],
  ['bicycle crunch', 'طحن البطن بحركة الدراجة'],
  ['ab rollout', 'دحرجة البطن'],
  ['crunch', 'طحن عضلات البطن'],
  ['crunches', 'طحن عضلات البطن'],
  ['sit up', 'نهوض البطن'],
  ['sit ups', 'نهوض البطن'],
  ['hollow body hold', 'ثبات الجذع المجوّف'],
  ['farmer carry', 'حمل المزارع للقبضة والجذع'],
  ['farmers walk', 'مشي المزارع للقبضة والجذع'],
  ['kettlebell swing', 'أرجحة الكيتل بيل'],
  ['back extension', 'تمديد أسفل الظهر'],
  ['hyperextension', 'تمديد أسفل الظهر'],
  ['hip switches', 'تبديل دوران الورك'],
  ['hip flexor stretch', 'إطالة قابضات الورك'],
  ['hamstring stretch', 'إطالة الفخذ الخلفي'],
  ['quad stretch', 'إطالة الفخذ الأمامي'],
  ['chest stretch', 'إطالة عضلات الصدر'],
  ['shoulder stretch', 'إطالة الأكتاف'],
  ['groin stretch', 'إطالة العضلات الضامة'],
  ['calf stretch', 'إطالة السمانة'],
  ['glute stretch', 'إطالة الأرداف'],
  ['ab stretch', 'إطالة عضلات البطن'],
  ['abdominal stretch', 'إطالة عضلات البطن'],
  ['foam roll', 'تدليك عضلي بالرولر'],
  ['burpee', 'تمرين البيربي'],
  ['burpees', 'تمرين البيربي'],
  ['jumping jack', 'قفز فتح وضم'],
  ['jumping jacks', 'قفز فتح وضم'],
  ['box jump', 'قفز على الصندوق'],
  ['wall sit', 'جلوس ثابت على الحائط'],
  ['dead hang', 'تعلّق حر على العقلة'],
  ['battle ropes', 'تموج حبال المقاومة'],
  ['sled push', 'دفع الزلاجة الثقيلة'],
  ['sled pull', 'سحب الزلاجة الثقيلة'],
  ['clamshell', 'فتح الركبة الجانبي للأرداف'],
  ['fire hydrant', 'رفع الورك الجانبي للأرداف'],
  ['monster walk', 'مشي جانبي بحزام المقاومة'],
  ['glute kickback', 'رفس خلفي للأرداف'],
  ['shrug', 'رفع الكتفين للترابيس'],
  ['shrugs', 'رفع الكتفين للترابيس'],
  ['dip', 'متوازي للصدر والترايسبس'],
  ['dips', 'متوازي للصدر والترايسبس']
];

const MODIFIER_AR = {
  incline: 'علوي مائل',
  decline: 'سفلي مائل',
  flat: 'مستوٍ',
  seated: 'جالساً',
  standing: 'واقفاً',
  lying: 'مستلقياً',
  supine: 'على الظهر',
  prone: 'على البطن',
  kneeling: 'على الركبتين',
  hanging: 'معلقاً',
  weighted: 'بوزن إضافي',
  assisted: 'بمساعدة',
  single: 'أحادي',
  alternating: 'بالتبادل',
  wide: 'بقبضة واسعة',
  narrow: 'بقبضة ضيقة',
  close: 'بقبضة ضيقة',
  neutral: 'بقبضة محايدة',
  reverse: 'عكسي',
  underhand: 'بقبضة معكوسة',
  overhead: 'فوق الرأس',
  deficit: 'بمدى ممتد',
  paused: 'مع توقف',
  isometric: 'ثابت',
  explosive: 'انفجاري',
  barbell: 'بالبار',
  dumbbell: 'بالدامبل',
  kettlebell: 'بالكيتل بيل',
  cable: 'بالكابل',
  machine: 'على الجهاز',
  smith: 'على جهاز سميث',
  band: 'بحزام المقاومة',
  banded: 'بحزام المقاومة',
  trx: 'بحبال TRX',
  landmine: 'على اللاندماين',
  stability: 'على كرة الثبات',
  bench: 'على البنش',
  box: 'على الصندوق',
  wall: 'على الحائط',
  plate: 'بالقرص الحديدي',
  rope: 'بالحبل'
};

const MUSCLE_AR = {
  Chest: 'الصدر',
  Back: 'الظهر',
  'Lower Back': 'أسفل الظهر',
  Shoulders: 'الأكتاف',
  Biceps: 'البايسبس',
  Triceps: 'الترايسبس',
  Forearms: 'الساعدين',
  Core: 'عضلات البطن والجذع',
  Glutes: 'الأرداف',
  Quadriceps: 'الفخذ الأمامي',
  Hamstrings: 'الفخذ الخلفي',
  Adductors: 'العضلات الضامة',
  Calves: 'السمانة',
  Tibialis: 'أمام الساق',
  Trapezius: 'الترابيس',
  Neck: 'الرقبة'
};

const EQUIP_AR_PHRASE = {
  barbell: 'بالبار',
  ez_bar: 'بالبار المتعرج',
  trap_bar: 'بالبار السداسي',
  dumbbell: 'بالدامبل',
  kettlebell: 'بالكيتل بيل',
  cable: 'بالكابل',
  machine: 'على الجهاز',
  smith_machine: 'على جهاز سميث',
  resistance_band: 'بحزام المقاومة',
  bodyweight: 'بوزن الجسم',
  pullup_bar: 'على العقلة',
  dip_bars: 'على المتوازي',
  flat_bench: 'على البنش',
  plyo_box: 'على الصندوق',
  medicine_ball: 'بالكرة الطبية',
  weight_plate: 'بالقرص الحديدي',
  swiss_ball: 'على كرة الثبات',
  foam_roller: 'بالفوم رولر',
  suspension_trainer: 'بحبال التعليق TRX',
  landmine: 'على اللاندماين',
  sled: 'بالزلاجة',
  sliders: 'بأقراص الانزلاق',
  battle_ropes: 'بحبال المقاومة',
  wall: 'على الحائط',
  cardio_machine: 'على جهاز الكارديو',
  squat_rack: 'على راك السكوات',
  other: 'بأداة مساعدة'
};

const ACTION_BY_PATTERN_AR = {
  horizontal_push: 'ضغط أفقي',
  vertical_push: 'ضغط علوي',
  horizontal_pull: 'سحب أفقي',
  vertical_pull: 'سحب علوي',
  squat: 'سكوات',
  lunge: 'لانج',
  hinge: 'انحناء ورك',
  hip_extension: 'تمديد الورك',
  hip_abduction: 'فتح الورك الجانبي',
  hip_adduction: 'ضم الفخذين',
  knee_extension: 'فرد الركبة',
  knee_flexion: 'ثني الركبة',
  plantar_flexion: 'رفع السمانة',
  dorsiflexion: 'رفع مشط القدم',
  elbow_flexion: 'ثني البايسبس',
  elbow_extension: 'تمديد الترايسبس',
  shoulder_abduction: 'رفرفة جانبية',
  shoulder_flexion: 'رفرفة أمامية',
  scapular_elevation: 'رفع الكتفين',
  wrist_flexion: 'ثني المعصم',
  wrist_extension: 'تمديد المعصم',
  anti_extension: 'تثبيت الجذع',
  anti_rotation: 'مقاومة التفاف الجذع',
  anti_lateral_flexion: 'تثبيت جانبي للجذع',
  spinal_flexion: 'طحن عضلات البطن',
  spinal_extension: 'تمديد أسفل الظهر',
  rotation: 'تدوير الجذع',
  carry: 'مشي بالحمل',
  gait: 'تمرين حركة وكارديو',
  other: 'تمرين'
};

function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cleanCueSentence(raw, maxLen = 145) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 60 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:\-]+$/, '')}.`;
}

function generateArabicName(item, equipment, pattern) {
  if (Object.hasOwn(CURATED_SLUG_AR, item.slug)) return CURATED_SLUG_AR[item.slug];

  // When MoveKit uses generic "Variation One/Four" titles, prefer its descriptive first alias
  const sourceTitle = /variation\s+(one|two|three|four|five|six)/i.test(item.name) && item.aliases?.[0]
    ? item.aliases[0]
    : item.name;
  const n = normName(sourceTitle);

  const sortedPhrases = PHRASE_MAP_AR.slice().sort((a, b) => b[0].length - a[0].length);
  for (const [enPhrase, arPhrase] of sortedPhrases) {
    if (n === enPhrase) return arPhrase;
    if (n.includes(enPhrase)) {
      const remainder = n.replace(enPhrase, ' ').trim();
      const extraMods = remainder
        .split(/\s+/)
        .filter(Boolean)
        .map(t => MODIFIER_AR[t])
        .filter(Boolean);
      const uniqueMods = [...new Set(extraMods)].filter(m => !arPhrase.includes(m));
      return uniqueMods.length ? `${arPhrase} ${uniqueMods.slice(0, 2).join(' ')}` : arPhrase;
    }
  }

  // Grammatical Arabic synthesis: Action + Primary Muscle + Equipment + key modifier
  const mainMuscle = MUSCLE_AR[item.primaryMuscles?.[0]] || 'الجسم الكامل';
  const mainEquip = EQUIP_AR_PHRASE[equipment[0]?.equipment_id] || 'بوزن الجسم';
  const isStretch = (item.movementPattern || []).includes('Stretch');
  const isMobility = (item.movementPattern || []).includes('Mobility');
  const actionLabel = isStretch
    ? 'إطالة'
    : isMobility
      ? 'مرونة وإحماء'
      : (ACTION_BY_PATTERN_AR[pattern] || 'تمرين');

  const mods = n.split(/\s+/).map(t => MODIFIER_AR[t]).filter(Boolean);
  const uniqueMods = [...new Set(mods)].filter(m => !mainEquip.includes(m) && !actionLabel.includes(m));
  const suffix = uniqueMods.length ? ` ${uniqueMods[0]}` : '';
  return `${actionLabel} ${mainMuscle} ${mainEquip}${suffix}`.replace(/\s+/g, ' ').trim();
}

function generateArabicGuidanceAndCues(item, pattern, equipment, laterality, modality) {
  const mainMuscle = MUSCLE_AR[item.primaryMuscles?.[0]] || 'العضلة المستهدفة';
  const secMuscles = (item.secondaryMuscles || []).map(m => MUSCLE_AR[m]).filter(Boolean);
  const mainEquip = EQUIP_AR_PHRASE[equipment[0]?.equipment_id] || 'بوزن الجسم';
  const implementsNote = item.implementsNeeded === 2
    ? 'تحتاج زوجاً من الأدوات (قطعتين متماثلتين).'
    : item.implementsNeeded === 1
      ? 'يُنفّذ بأداة واحدة فقط.'
      : null;
  const sideNote = laterality === 'unilateral'
    ? 'أكمل التكرارات المطلوبة للجانب الأول ثم بدّل للجانب الآخر بنفس التحكم.'
    : laterality === 'alternating'
      ? 'بدّل بين الجانبين بإيقاع ثابت مع الحفاظ على ثبات الجذع.'
      : null;

  const isStretch = modality === 'stretch';
  const isMobility = modality === 'mobility';
  const isCardioOrPlyo = modality === 'cardio' || modality === 'plyometric';

  let instructionsAr;
  let commonMistakesAr;
  let setupCueAr;
  let formGuardCueAr;
  let shortDescriptionAr;
  let benefitsAr;

  if (isStretch) {
    instructionsAr = [
      `اتخذ وضعية الإطالة المريحة ${mainEquip} مع استقامة الظهر واسترخاء الكتفين.`,
      `تحرّك ببطء حتى تشعر بشدّ لطيف ومريح في ${mainMuscle} دون أي ألم حاد في المفصل.`,
      'تنفّس بعمق وببطء واثبت في الوضعية للمدة المحددة ثم عد تدريجياً لوضع البداية.',
      ...(sideNote ? [sideNote] : [])
    ];
    commonMistakesAr = [
      'الدفع بعنف أو الارتداد المفاجئ أثناء الإطالة مما يجهد الأربطة.',
      'حبس النفس بدلاً من التنفس الهادئ الذي يساعد العضلة على الاسترخاء.'
    ];
    setupCueAr = `استرخِ في وضعية الإطالة ${mainEquip} وتنفّس ببطء حتى تشعر بتمدد مريح في ${mainMuscle}.`;
    formGuardCueAr = 'تجنّب الارتداد أو الشد العنيف وحافظ على تنفس عميق ومستمر.';
    shortDescriptionAr = `تمرين إطالة هادئ ${mainEquip} لتخفيف الشد العضلي واستعادة مرونة ${mainMuscle}.`;
    benefitsAr = [
      `يرخي الشد المتراكم في ${mainMuscle} ويدعم الاستشفاء بعد الحصة.`,
      'يحسّن المدى الحركي المريح للمفاصل دون إجهاد.'
    ];
  } else if (isMobility) {
    instructionsAr = [
      `ابدأ من وضعية ثابتة ومتزنة ${mainEquip} مع شدّ خفيف في الجذع.`,
      `حرّك المفصل بسلاسة وبمدى حركي كامل ومنضبط لتنشيط ${mainMuscle}.`,
      'حافظ على وتيرة هادئة ومنتظمة دون استخدام الزخم المفاجئ.',
      ...(sideNote ? [sideNote] : [])
    ];
    commonMistakesAr = [
      'التسرع في الحركة على حساب جودة المدى الحركي وثبات القوام.',
      'تقويس أسفل الظهر أو تعويض الحركة بمفاصل أخرى.'
    ];
    setupCueAr = `تحرّك بسلاسة ومدى حركي كامل ${mainEquip} لتهيئة ${mainMuscle} قبل الحمل.`;
    formGuardCueAr = 'لا تتسرّع بالزخم؛ اجعل الحركة منضبطة وثابتة من المفصل المستهدف.';
    shortDescriptionAr = `تمرين إحماء ومرونة ديناميكي ${mainEquip} لتهيئة ${mainMuscle} والمفاصل قبل التمرين أو في أيام الاستشفاء.`;
    benefitsAr = [
      `يرفع كفاءة حركة المفاصل ويهيئ ${mainMuscle} للأداء الآمن.`,
      'يخفف تيبّس العضلات الناتج عن الجلوس الطويل ويدعم التوازن الحركي.'
    ];
  } else if (isCardioOrPlyo) {
    instructionsAr = [
      `ابدأ بوقفة رياضية متزنة ${mainEquip} مع شدّ الجذع وتنظيم التنفس.`,
      `نفّذ الحركة بإيقاع نشيط ومنضبط لتفعيل ${mainMuscle} ورفع معدل اللياقة.`,
      'اهبط بنعومة على مقدمة القدم وامتص الصدمة بتحكم دون التضحية باستقامة الظهر.',
      ...(sideNote ? [sideNote] : [])
    ];
    commonMistakesAr = [
      'الهبوط القاسي على كامل القدم أو قفل الركبتين عند الارتطام.',
      'التفريط في ثبات الجذع واستقامة الظهر مع زيادة التعب.'
    ];
    setupCueAr = `حافظ على إيقاع ثابت وجذع مشدود وتنفّس منتظم طوال مدة التمرين.`;
    formGuardCueAr = 'اهبط بنعومة وحافظ على ثبات الركبتين والظهر عند زيادة الإيقاع.';
    shortDescriptionAr = `تمرين لياقة وحركية نشط ${mainEquip} لرفع الكفاءة القلبية وتنشيط ${mainMuscle}.`;
    benefitsAr = [
      'يرفع اللياقة القلبية وحرق الطاقة بكفاءة عالية خلال وقت قصير.',
      `ينشّط ${mainMuscle} ويحسّن التوافق العضلي العصبي.`
    ];
  } else {
    const byPattern = {
      horizontal_push: {
        instructionsAr: [
          `اتخذ وضعية ثابتة ${mainEquip} مع ضم لوحي الكتف للخلف وشدّ عضلات الجذع.`,
          'اخفض الوزن ببطء وتحكم نحو خط الصدر مع الحفاظ على زاوية مرفقين آمنة نحو 45 درجة.',
          `ادفع بقوة متوازنة للأمام أو للأعلى مع عصر ${mainMuscle} دون قفل المرفقين بعنف.`
        ],
        commonMistakesAr: [
          'فتح المرفقين بزاوية قائمة 90 درجة مما يزيد الضغط على مفصل الكتف.',
          'ارتداد الوزن سريعاً أو تقويس أسفل الظهر بشكل مبالغ فيه.'
        ],
        setupCueAr: `ضمّ لوحي الكتف للخلف وانزل بتحكم نحو خط الصدر مع مرفقين بزاوية 45 درجة.`,
        formGuardCueAr: 'انتبه ألا تفتح المرفقين بزاوية قائمة أو ترتد بالوزن على الصدر.'
      },
      vertical_push: {
        instructionsAr: [
          `ثبّت جسمك باستقامة ${mainEquip} مع شدّ البطن والأرداف وتثبيت المعصمين فوق المرفقين.`,
          `ادفع للأعلى على مسار عمودي سلس لتفعيل ${mainMuscle} دون إمالة الظهر للخلف.`,
          'اخفض الوزن بتحكم كامل حتى مستوى الكتفين ثم ابدأ التكرار التالي.'
        ],
        commonMistakesAr: [
          'تقويس أسفل الظهر وإبراز القفص الصدري أثناء الدفع للأعلى.',
          'ثني المعصمين للخلف أو استخدام زخم الركبتين في الدفع الصارم.'
        ],
        setupCueAr: 'شدّ البطن والأرداف واضغط للأعلى بمسار مستقيم مع ثبات المعصمين فوق المرفقين.',
        formGuardCueAr: 'تجنّب تقويس أسفل الظهر أو إرجاع الجذع للخلف أثناء الدفع.'
      },
      horizontal_pull: {
        instructionsAr: [
          `اتخذ وضعية متزنة ${mainEquip} مع استقامة الظهر وشدّ الجذع وتثبيت الكتفين.`,
          `اسحب نحو الجذع مع ضم لوحي الكتف للخلف وعصر ${mainMuscle} لثانية في القمة.`,
          'أعد الوزن ببطء إلى التمدد الكامل دون تقوّس أسفل الظهر أو أرجحة الجذع.'
        ],
        commonMistakesAr: [
          'سحب الوزن بالذراعين فقط دون ضم لوحي الكتف وتفعيل الظهر.',
          'هز الجذع للخلف لاستخدام الزخم مع أوزان أثقل من المناسب.'
        ],
        setupCueAr: `حافظ على استقامة الظهر واسحب بالمرفقين مع ضم لوحي الكتف وعصر ${mainMuscle}.`,
        formGuardCueAr: 'لا تستخدم أرجحة الظهر أو تسحب بالذراعين فقط دون تفعيل لوح الكتف.'
      },
      vertical_pull: {
        instructionsAr: [
          `أمسك القبضة بإحكام ${mainEquip} مع فتح الصدر وخفض الكتفين بعيداً عن الأذنين.`,
          `اسحب بقيادة المرفقين للأسفل وإلى الجانبين مع عصر ${mainMuscle} بقوة.`,
          'عد للأعلى ببطء وتحكم حتى التمدد الكامل دون إفلات الشد العضلي فجأة.'
        ],
        commonMistakesAr: [
          'رفع الكتفين نحو الأذنين أو تقويس الظهر بشكل مفرط للخلف.',
          'استخدام الأرجحة أو تقصير مدى النزول والصعود.'
        ],
        setupCueAr: `اخفض الكتفين بعيداً عن الأذنين واسحب بالمرفقين للأسفل لتفعيل ${mainMuscle}.`,
        formGuardCueAr: 'تجنّب الأرجحة أو تقصير مدى التمدد الكامل في أعلى الحركة.'
      },
      squat: {
        instructionsAr: [
          `قف بثبات ${mainEquip} مع فتح القدمين بعرض الكتفين وتوجيه المشطين قليلاً للخارج.`,
          'شدّ الجذع وانزل بالورك للخلف وللأسفل مع محاذاة الركبتين لاتجاه القدمين واستقامة الظهر.',
          `ادفع الأرض بمنتصف القدمين للصعود مع عصر ${mainMuscle} دون قفل الركبتين بعنف.`
        ],
        commonMistakesAr: [
          'انهيار الركبتين للداخل أو ارتفاع الكعبين عن الأرض أثناء النزول.',
          'تقويس أسفل الظهر أو الارتداد المفاجئ من أسفل الحركة.'
        ],
        setupCueAr: 'ثبّت القدمين وشدّ الجذع وانزل بتحكم مع محاذاة الركبتين لاتجاه المشطين.',
        formGuardCueAr: 'انتبه ألا تنهار الركبتان للداخل أو يرتفع الكعبان عن الأرض أثناء الصعود.'
      },
      lunge: {
        instructionsAr: [
          `اتخذ وقفة متزنة ${mainEquip} مع استقامة الصدر وشدّ عضلات الجذع.`,
          'انزل عمودياً بثني الركبتين بتحكم مع إبقاء الركبة الأمامية محاذية لمشط القدم.',
          `ادفع الأرض بالقدم الأمامية للصعود بسلاسة مع تفعيل ${mainMuscle}.`
        ],
        commonMistakesAr: [
          'ميلان الركبة الأمامية للداخل أو الارتطام بالركبة الخلفية على الأرض.',
          'تضييق المسافة الجانبية بين القدمين مما يضعف الثبات.'
        ],
        setupCueAr: 'حافظ على استقامة الصدر وانزل عمودياً بتحكم ثم ادفع بالقدم الأمامية.',
        formGuardCueAr: 'تجنّب ميلان الركبة الأمامية للداخل أو الارتطام بالركبة الخلفية.'
      },
      hinge: {
        instructionsAr: [
          `قف بثبات ${mainEquip} مع انثناء طفيف في الركبتين وظهر مستقيم تماماً.`,
          'ادفع الورك للخلف بحركة انحناء من الحوض مع إبقاء الحمل قريباً من الجسم.',
          `ادفع الورك للأمام للصعود مع عصر ${mainMuscle} دون تقويس أسفل الظهر للخلف.`
        ],
        commonMistakesAr: [
          'تقويس أسفل الظهر أو تحويل الحركة إلى سكوات بدلاً من انحناء الورك.',
          'ابتعاد الوزن عن الجسم مما يزيد الحمل على الفقرات القطنية.'
        ],
        setupCueAr: 'ادفع الورك للخلف بظهر مستقيم تماماً مع إبقاء الوزن ملاصقاً للجسم.',
        formGuardCueAr: 'تجنّب تقويس أسفل الظهر أو ابتعاد الوزن عن خط الساقين.'
      },
      elbow_flexion: {
        instructionsAr: [
          `ثبّت جسمك باستقامة ${mainEquip} مع إبقاء المرفقين قريبين من الجذع وثابتين.`,
          `اثنِ المرفقين لرفع الوزن بسلاسة مع عصر ${mainMuscle} في أعلى الحركة.`,
          'أنزل الوزن ببطء وتحكم حتى شبه فرد كامل للذراع دون أرجحة الظهر.'
        ],
        commonMistakesAr: [
          'أرجحة الجذع والورك لاستخدام الزخم في رفع الوزن.',
          'تقدم المرفقين للأمام بشكل مفرط أو إسقاط الوزن بسرعة في النزول.'
        ],
        setupCueAr: `ثبّت المرفقين بجانب الجذع وارفع بتحكم مع عصر ${mainMuscle} في الأعلى.`,
        formGuardCueAr: 'لا تهز الظهر أو تترك الوزن يسقط بسرعة في مرحلة النزول.'
      },
      elbow_extension: {
        instructionsAr: [
          `ثبّت جسمك ${mainEquip} مع إبقاء العضدين والمرفقين ثابتين طوال التمرين.`,
          `افرد المرفقين بسلاسة كاملة مع عصر ${mainMuscle} في نهاية المدّ.`,
          'عد ببطء إلى نقطة البداية مع مقاومة الوزن دون تحريك الكتفين.'
        ],
        commonMistakesAr: [
          'تحريك الكتفين والعضدين بدلاً من عزل حركة مفصل المرفق.',
          'فتح المرفقين للخارج أو ترك الوزن يرتد بسرعة.'
        ],
        setupCueAr: `ثبّت العضدين والمرفقين وافرد الساعدين بسلاسة لعصر ${mainMuscle}.`,
        formGuardCueAr: 'لا تحرّك الكتفين ولا تفتح المرفقين للخارج أثناء الفرد.'
      },
      anti_extension: {
        instructionsAr: [
          `اتخذ وضعية ثابتة ${mainEquip} مع شدّ البطن والأرداف وإبقاء الظهر على استقامة واحدة.`,
          `حافظ على ثبات الحوض والقفص الصدري لتفعيل ${mainMuscle} بعمق.`,
          'تنفّس بانتظام طوال التمرين دون هبوط أسفل الظهر أو تقوّسه.'
        ],
        commonMistakesAr: [
          'هبوط الحوض للأسفل وتقوّس أسفل الظهر عند التعب.',
          'رفع الورك عالياً أكثر من اللازم أو حبس النفس.'
        ],
        setupCueAr: 'شدّ البطن والأرداف وحافظ على جسمك في خط مستقيم مع تنفس منتظم.',
        formGuardCueAr: 'انتبه ألا يهبط أسفل الظهر أو يرتفع الورك للأعلى عند التعب.'
      }
    };

    const tpl = byPattern[pattern] || {
      instructionsAr: [
        `اتخذ وضعية ثابتة ومتزنة ${mainEquip} مع شدّ الجذع واستقامة الظهر.`,
        `نفّذ الحركة بمدى كامل ومنضبط مع التركيز على عصر ${mainMuscle} في قمة الانقباض.`,
        'عد ببطء وتحكم إلى نقطة البداية مع تنظيم التنفس في كل تكرار.'
      ],
      commonMistakesAr: [
        'استخدام الزخم والسرعة الزائدة بدلاً من التحكم العضلي الهادئ.',
        'تقصير المدى الحركي أو التفريط في استقامة الظهر عند التعب.'
      ],
      setupCueAr: `ثبّت جذعك ونفّذ الحركة بمدى كامل لتفعيل ${mainMuscle} بتحكم.`,
      formGuardCueAr: 'تجنّب الزخم المفاجئ وحافظ على استقامة الظهر طوال المجموعة.'
    };
    instructionsAr = sideNote ? [...tpl.instructionsAr, sideNote] : tpl.instructionsAr;
    commonMistakesAr = tpl.commonMistakesAr;
    setupCueAr = tpl.setupCueAr;
    formGuardCueAr = tpl.formGuardCueAr;
    const secText = secMuscles.length ? ` مع دعم ${secMuscles.slice(0, 2).join(' و')}` : '';
    shortDescriptionAr = `تمرين قوة يستهدف ${mainMuscle}${secText} ${mainEquip} بتحكم كامل ومدى حركي فعّال.`;
    benefitsAr = [
      `يبني قوة وحجم ${mainMuscle}${secText} بكفاءة عالية.`,
      ...(implementsNote ? [implementsNote] : ['يدعم التدرج التدريبي الآمن مع ثبات المفاصل وجودة الأداء.'])
    ];
  }

  const setupCueEn = cleanCueSentence(item.instructions?.[0] || item.shortDescription);
  const rawMistakeEn = item.commonMistakes?.[0] || '';
  const formGuardCueEn = cleanCueSentence(
    rawMistakeEn ? (/^(avoid|do not|don't|never)\b/i.test(rawMistakeEn) ? rawMistakeEn : `Avoid ${rawMistakeEn.charAt(0).toLowerCase()}${rawMistakeEn.slice(1)}`) : 'Keep core braced and control the tempo through the full range of motion.'
  );

  return {
    shortDescriptionEn: cleanCueSentence(item.shortDescription || item.longDescription || '', 260) || '',
    shortDescriptionAr,
    benefitsEn: Array.isArray(item.benefits) ? item.benefits : [],
    benefitsAr,
    instructionsAr,
    commonMistakesAr,
    coachingCues: {
      setupCueEn: setupCueEn || 'Set a stable posture and move with full control.',
      setupCueAr,
      formGuardCueEn,
      formGuardCueAr,
      audioKeyPrefix: `v1/exercises/audio/{dialect}/${item.slug}`,
      availableDialects: []
    }
  };
}

function build() {
  const mk = JSON.parse(fs.readFileSync(MOVEKIT_METADATA, 'utf8'));
  const old = JSON.parse(fs.readFileSync(EXISTING_EXERCISES_PATH, 'utf8'));
  const oldI18n = JSON.parse(fs.readFileSync(EXISTING_I18N_PATH, 'utf8'));

  const curatedArByNorm = new Map();
  for (const ex of old.exercises) {
    const tr = oldI18n.exercises[ex.id];
    // Carry over only genuinely curated Arabic names (skip auto-composed Variation phrases)
    if (tr?.nameAr && !/تنوع (أحادي|ثنائي|ثلاثي|رباعي|خماسي|سداسي)/.test(tr.nameAr) && !/^الذراع دوائر/.test(tr.nameAr)) {
      curatedArByNorm.set(normName(ex.name), tr.nameAr);
      curatedArByNorm.set(normName(ex.slug), tr.nameAr);
    }
  }

  const exercises = [];
  const i18nExercises = {};
  const implementsCounts = { '1': 0, '2': 0, null: 0 };

  for (const item of mk) {
    const slug = item.slug;
    const id = `mk:${slug}`;
    const nameLower = item.name.toLowerCase();
    const modality = resolveModality(item.movementPattern, nameLower);
    const pattern = resolvePattern(item, nameLower, item.primaryMuscles);
    const equipment = mapEquipment(item.equipment, nameLower);
    const loadMode = resolveLoadMode(equipment, nameLower);
    const tracking = resolveTracking(modality, pattern, loadMode, nameLower);
    const laterality = resolveLaterality(nameLower);
    const mechanic = resolveMechanic(pattern, item.movementPattern);
    const forceVector = resolveForceVector(pattern);
    const safeForInjuries = resolveSafeForInjuries(nameLower);
    const implementsNeeded = Number.isInteger(item.implementsNeeded) ? item.implementsNeeded : null;
    implementsCounts[String(implementsNeeded)] = (implementsCounts[String(implementsNeeded)] || 0) + 1;

    const muscleRoleMap = new Map();
    for (const mLabel of item.primaryMuscles || []) {
      for (const mId of mapMuscleIds(mLabel, nameLower, 'primary')) {
        muscleRoleMap.set(mId, 'primary');
      }
    }
    for (const mLabel of item.secondaryMuscles || []) {
      for (const mId of mapMuscleIds(mLabel, nameLower, 'secondary')) {
        if (!muscleRoleMap.has(mId)) muscleRoleMap.set(mId, 'secondary');
      }
    }
    const muscles = [...muscleRoleMap.entries()].map(([muscle_id, role]) => ({ muscle_id, role }));

    const mediaUrl = `${PUBLIC_BASE_URL}/v1/exercises/videos/${slug}.mp4`;
    const thumbnailUrl = `${PUBLIC_BASE_URL}/v1/exercises/posters/${slug}.webp`;

    exercises.push({
      id,
      sourceId: slug,
      slug,
      name: item.name,
      aliases: Array.isArray(item.aliases) ? item.aliases : [],
      tags: Array.isArray(item.tags) ? item.tags : [],
      useCases: Array.isArray(item.useCases) ? item.useCases : [],
      description: item.shortDescription || item.longDescription || '',
      instructions: Array.isArray(item.instructions) ? item.instructions : null,
      translationStatus: 'curated_and_localized',
      reviewStatus: 'licensed_movekit',
      modality,
      pattern,
      difficulty: ['beginner', 'intermediate', 'advanced'].includes(item.difficulty) ? item.difficulty : 'intermediate',
      tracking,
      loadMode,
      laterality,
      mechanic,
      forceVector,
      implementsNeeded,
      supportsAddedWeight: loadMode === 'bodyweight' && /\bpull.?up\b|\bchin.?up\b|\bdip\b|\bpush.?up\b|\bplank\b/.test(nameLower),
      durationSeconds: Number(item.durationSeconds || 0) || null,
      upstreamId: slug,
      equipment,
      muscles,
      ...(safeForInjuries ? { safeForInjuries } : {}),
      mediaUrl,
      thumbnailUrl,
      license: 'MoveKit-Commercial-MK-LIC-WFVVH-GT999-4EN8P',
      author: 'MoveKit',
      source: 'movekit'
    });

    let nameAr = Object.hasOwn(CURATED_SLUG_AR, slug) ? CURATED_SLUG_AR[slug] : null;
    if (!nameAr) {
      for (const cand of [item.name, slug, ...(item.aliases || [])]) {
        const hit = curatedArByNorm.get(normName(cand));
        if (hit) {
          nameAr = hit;
          break;
        }
      }
    }
    if (!nameAr) {
      nameAr = generateArabicName(item, equipment, pattern);
    }

    const guidance = generateArabicGuidanceAndCues(item, pattern, equipment, laterality, modality);
    i18nExercises[id] = {
      nameAr,
      shortDescriptionEn: guidance.shortDescriptionEn,
      shortDescriptionAr: guidance.shortDescriptionAr,
      benefitsEn: guidance.benefitsEn,
      benefitsAr: guidance.benefitsAr,
      instructionsEn: Array.isArray(item.instructions) && item.instructions.length
        ? item.instructions
        : (item.shortDescription ? [item.shortDescription] : []),
      instructionsAr: guidance.instructionsAr,
      commonMistakesEn: Array.isArray(item.commonMistakes) ? item.commonMistakes : [],
      commonMistakesAr: guidance.commonMistakesAr,
      coachingCues: guidance.coachingCues,
      mediaUrl,
      thumbnailUrl
    };
  }

  const metaHash = crypto.createHash('sha256').update(fs.readFileSync(MOVEKIT_METADATA)).digest('hex');

  const nextExercisesJson = {
    manifest: {
      source: 'MoveKit Complete Exercise Library (100% HD Video, WebP Poster & Cue Coverage)',
      sha256: metaHash,
      license: 'MoveKit Commercial License (MK-LIC-WFVVH-GT999-4EN8P)',
      version: CATALOG_VERSION,
      activeCount: exercises.length,
      quarantined: [],
      mediaIncluded: true,
      mediaCoveragePct: 100,
      mediaBaseUrl: PUBLIC_BASE_URL
    },
    exercises,
    muscles: old.muscles,
    equipment: old.equipment,
    muscleTranslations: old.muscleTranslations
  };

  const nextI18nJson = {
    version: `${CATALOG_VERSION}-i18n`,
    muscles: oldI18n.muscles,
    exercises: i18nExercises
  };

  fs.writeFileSync(EXISTING_EXERCISES_PATH, JSON.stringify(nextExercisesJson));
  fs.writeFileSync(EXISTING_I18N_PATH, JSON.stringify(nextI18nJson));

  console.log(JSON.stringify({
    status: 'BUILT',
    catalogVersion: CATALOG_VERSION,
    exerciseCount: exercises.length,
    implementsCounts,
    sampleLocalized: exercises.slice(0, 6).map(e => ({
      id: e.id,
      nameEn: e.name,
      nameAr: i18nExercises[e.id].nameAr,
      implementsNeeded: e.implementsNeeded,
      setupCueAr: i18nExercises[e.id].coachingCues.setupCueAr,
      formGuardCueAr: i18nExercises[e.id].coachingCues.formGuardCueAr
    }))
  }, null, 2));
}

if (process.argv.includes('--build')) {
  build();
}
