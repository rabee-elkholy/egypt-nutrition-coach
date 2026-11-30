// Workouts services: Exercise & Muscle i18n enrichment (868 exercises + 69 muscles) and PR computation
import exercisesI18n from '../data/exercises-i18n.json' with { type: 'json' };
import { MUSCLE_REGIONS } from '../coaching-shared.mjs';
import { catalog, regionForMuscle, primaryRegions } from './workouts.mjs';
import { workingSetsOf } from './training-state.mjs';
import { usesKg } from '../exercise-load.mjs';

const ANATOMY_2D_REGION_META = Object.freeze({
  chest: {
    nameEn: 'Chest',
    nameAr: 'الصدر',
    bodySide: 'front',
    descriptionEn: 'Pectoralis major and minor; drives horizontal pushing, pressing, and arm adduction.',
    descriptionAr: 'عضلات الصدر الكبرى والصغرى؛ مسؤولة عن الدفع الأفقي والضم للأمام.'
  },
  back: {
    nameEn: 'Upper & Mid Back',
    nameAr: 'الظهر العلوي والأوسط',
    bodySide: 'back',
    descriptionEn: 'Lats, rhomboids, and mid/upper traps; powers pulling strength, scapular stability, and posture.',
    descriptionAr: 'عضلات اللاتس والرومبويد والترابيس؛ مسؤولة عن السحب واستقرار لوح الكتف واستقامة القوام.'
  },
  lower_back: {
    nameEn: 'Lower Back',
    nameAr: 'أسفل الظهر',
    bodySide: 'back',
    descriptionEn: 'Erector spinae and spinal stabilizers; supports hip hinging and neutral spine integrity.',
    descriptionAr: 'العضلات الناصبة للعمود الفقري؛ تحمي استقامة الظهر أثناء الثني والرفع.'
  },
  shoulders: {
    nameEn: 'Shoulders',
    nameAr: 'الأكتاف',
    bodySide: 'both',
    descriptionEn: 'Anterior, lateral, and posterior deltoids plus rotator cuff; enables overhead pressing and arm elevation.',
    descriptionAr: 'الدالية الأمامية والجانبية والخلفية؛ مسؤولة عن الدفع العلوي وحركة الذراع في كل الاتجاهات.'
  },
  biceps: {
    nameEn: 'Biceps',
    nameAr: 'البايسبس',
    bodySide: 'front',
    descriptionEn: 'Biceps brachii and brachialis; drives elbow flexion and forearm supination.',
    descriptionAr: 'العضلة ذات الرأسين الأمامية للذراع؛ مسؤولة عن ثني الكوع وسحب الأوزان.'
  },
  triceps: {
    nameEn: 'Triceps',
    nameAr: 'الترايسبس',
    bodySide: 'back',
    descriptionEn: 'Long, lateral, and medial heads; extends the elbow and locks out pressing movements.',
    descriptionAr: 'العضلة ذات الثلاث رؤوس خلف الذراع؛ مسؤولة عن فرد الكوع وتثبيت تمارين الدفع.'
  },
  forearms: {
    nameEn: 'Forearms',
    nameAr: 'الساعدان',
    bodySide: 'both',
    descriptionEn: 'Wrist flexors, extensors, and brachioradialis; builds grip strength and wrist stability.',
    descriptionAr: 'عضلات الساعد والقبضة؛ تعزز قوة المسكة وثبات الرسغ في تمارين السحب والحمل.'
  },
  abs: {
    nameEn: 'Abs & Core',
    nameAr: 'البطن والجذع',
    bodySide: 'front',
    descriptionEn: 'Rectus abdominis, obliques, and transverse abdominis; stabilizes the trunk and transfers force.',
    descriptionAr: 'عضلات البطن المستقيمة والمائلة والعميقة؛ تثبت الجذع وتنقل القوة بين الجزء العلوي والسفلي.'
  },
  glutes: {
    nameEn: 'Glutes',
    nameAr: 'الأرداف',
    bodySide: 'back',
    descriptionEn: 'Gluteus maximus, medius, and minimus; powers hip extension, squatting, sprinting, and pelvic stability.',
    descriptionAr: 'العضلات الألوية الكبرى والمتوسطة؛ مسؤولة عن فرد الحوض والقوة السفلية وتوازن الحوض.'
  },
  quadriceps: {
    nameEn: 'Quadriceps',
    nameAr: 'الفخذ الأمامي',
    bodySide: 'front',
    descriptionEn: 'Four anterior thigh muscles; drives knee extension in squats, lunges, and step-ups.',
    descriptionAr: 'العضلة رباعية الرؤوس أمام الفخذ؛ مسؤولة عن فرد الركبة في السكوات واللانجز.'
  },
  hamstrings: {
    nameEn: 'Hamstrings',
    nameAr: 'الفخذ الخلفي',
    bodySide: 'back',
    descriptionEn: 'Posterior thigh muscles; powers hip hinging, knee flexion, and knee joint protection.',
    descriptionAr: 'عضلات الفخذ الخلفية؛ مسؤولة عن ثني الركبة وفرد الحوض وحماية مفصل الركبة.'
  },
  calves: {
    nameEn: 'Calves',
    nameAr: 'السمانة',
    bodySide: 'back',
    descriptionEn: 'Gastrocnemius and soleus; drives ankle plantar flexion for walking, running, and jumping.',
    descriptionAr: 'عضلات الساق الخلفية؛ مسؤولة عن دفع القدم وثبات الكاحل أثناء المشي والجري.'
  },
  hips: {
    nameEn: 'Hips & Adductors',
    nameAr: 'الحوض والضامة',
    bodySide: 'front',
    descriptionEn: 'Hip flexors, adductors, and abductors; supports lateral stability and full lower-body mobility.',
    descriptionAr: 'عضلات ثني الحوض والضامة؛ تدعم الثبات الجانبي والمرونة الحركية للجزء السفلي.'
  },
  neck: {
    nameEn: 'Neck & Upper Traps',
    nameAr: 'الرقبة والعلوي',
    bodySide: 'both',
    descriptionEn: 'Cervical stabilizers and upper trapezius; supports head posture and shoulder elevation.',
    descriptionAr: 'عضلات الرقبة والترابيس العلوية؛ تدعم ثبات الرأس ورفع الكتفين.'
  }
});

const byExerciseId = new Map(catalog.exercises.map(e => [e.id, e]));

export function enrichExercise(e) {
  if (!e) return null;
  const base = byExerciseId.get(e.id) || {};
  const merged = { ...base, ...e };
  const meta = exercisesI18n.exercises[merged.id] || {};
  return {
    ...merged,
    nameAr: meta.nameAr || null,
    implementsNeeded: merged.implementsNeeded ?? null,
    aliases: Array.isArray(merged.aliases) ? merged.aliases : [],
    tags: Array.isArray(merged.tags) ? merged.tags : [],
    useCases: Array.isArray(merged.useCases) ? merged.useCases : [],
    shortDescriptionEn: meta.shortDescriptionEn || merged.description || null,
    shortDescriptionAr: meta.shortDescriptionAr || null,
    benefitsEn: Array.isArray(meta.benefitsEn) ? meta.benefitsEn : [],
    benefitsAr: Array.isArray(meta.benefitsAr) ? meta.benefitsAr : [],
    instructionsEn: meta.instructionsEn || (merged.description ? [merged.description] : []),
    instructionsAr: meta.instructionsAr || [],
    commonMistakesEn: meta.commonMistakesEn || [],
    commonMistakesAr: meta.commonMistakesAr || [],
    coachingCues: meta.coachingCues || null,
    mediaUrl: meta.mediaUrl ?? merged.mediaUrl ?? null,
    thumbnailUrl: meta.thumbnailUrl ?? merged.thumbnailUrl ?? null
  };
}

export function matchesExerciseQuery(e, qLower) {
  if (!qLower) return true;
  if (e.name.toLowerCase().includes(qLower)) return true;
  if (Array.isArray(e.aliases) && e.aliases.some(a => String(a).toLowerCase().includes(qLower))) return true;
  if (Array.isArray(e.tags) && e.tags.some(t => String(t).toLowerCase().includes(qLower))) return true;
  const ar = exercisesI18n.exercises[e.id]?.nameAr;
  return Boolean(ar && ar.toLowerCase().includes(qLower));
}

export function enrichMuscleCatalog() {
  const bilingualTranslations = [...(catalog.muscleTranslations || [])];
  for (const m of catalog.muscles || []) {
    const tr = exercisesI18n.muscles[m.id];
    if (tr?.nameAr) {
      bilingualTranslations.push({ muscle_id: m.id, language_code: 'ar', name: tr.nameAr });
    }
  }
  const items = (catalog.muscles || []).map(m => ({
    ...m,
    region: regionForMuscle(m.id),
    nameEn: exercisesI18n.muscles[m.id]?.nameEn || m.name || m.id,
    nameAr: exercisesI18n.muscles[m.id]?.nameAr || null
  }));
  const primaryCounts = Object.fromEntries(Object.keys(MUSCLE_REGIONS).map(r => [r, 0]));
  for (const ex of catalog.exercises || []) {
    for (const r of primaryRegions(ex)) {
      if (Object.hasOwn(primaryCounts, r)) primaryCounts[r]++;
    }
  }
  const regions = Object.keys(MUSCLE_REGIONS).map(regionId => {
    const meta = ANATOMY_2D_REGION_META[regionId] || {
      nameEn: MUSCLE_REGIONS[regionId],
      nameAr: MUSCLE_REGIONS[regionId],
      bodySide: 'both',
      descriptionEn: `${MUSCLE_REGIONS[regionId]} muscle group.`,
      descriptionAr: MUSCLE_REGIONS[regionId]
    };
    return {
      regionId,
      ...meta,
      primaryExerciseCount: primaryCounts[regionId] || 0,
      muscleIds: items.filter(m => m.region === regionId).map(m => m.id)
    };
  });
  return { items, translations: bilingualTranslations, regions };
}

export function computeWorkoutPrs(s, { since = null, exerciseId = null } = {}) {
  const sinceDate = since ? String(since).slice(0, 10) : null;
  const logs = (s.workoutLogs || [])
    .filter(l => !exerciseId || l.exerciseId === exerciseId)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));

  const best = new Map();
  const events = [];
  const typeMap = {
    weight: 'heaviest_kg',
    reps: 'best_reps',
    volume: 'highest_volume',
    '1rm': 'estimated_1rm'
  };

  for (const l of logs) {
    const ex = byExerciseId.get(l.exerciseId);
    const loadMode = l.loadMode || ex?.loadMode || 'external';
    const isWeighted = usesKg({ loadMode }) || ex?.supportsAddedWeight === true;
    const hasExplicitKg = (l.sets || []).some(set => Number(set.kg || 0) > 0);
    if (l.entryMode === 'simple' && isWeighted && !hasExplicitKg) continue;
    const ws = workingSetsOf(l.sets).filter(set => !set.pain);
    if (!ws.length) continue;

    const isAssisted = loadMode === 'assisted';
    const rec = best.get(l.exerciseId) || {
      exerciseId: l.exerciseId,
      name: ex?.name || l.exerciseId,
      nameAr: exercisesI18n.exercises[l.exerciseId]?.nameAr || null,
      loadMode,
      heaviestWeightKg: null,
      bestRepsAtWeight: null,
      highestVolumeKg: 0,
      estimated1RM: null
    };

    const sessionVolume = ws.reduce((sum, set) => sum + Number(set.kg || 0) * Number(set.reps || 0), 0);
    const maxReps = Math.max(...ws.map(set => Number(set.reps || 0)));

    let bestWeightInSession = null;
    let bestWeightReps = null;
    let best1RmInSession = null;
    let best1RmReps = null;
    for (const set of ws) {
      const kg = Number(set.kg || 0);
      const reps = Number(set.reps || 0);
      if (isWeighted && kg > 0) {
        if (bestWeightInSession == null || (isAssisted ? kg < bestWeightInSession : kg > bestWeightInSession)) {
          bestWeightInSession = kg;
          bestWeightReps = reps;
        }
        if (!isAssisted && reps >= 1 && reps <= 15) {
          const e1rm = Math.round(kg * (1 + reps / 30) * 10) / 10;
          if (best1RmInSession == null || e1rm > best1RmInSession) {
            best1RmInSession = e1rm;
            best1RmReps = reps;
          }
        }
      }
    }

    const pushEvent = (prType, value, previousValue, repsVal = null) => {
      if (!sinceDate || l.date >= sinceDate) {
        events.push({
          exerciseId: l.exerciseId,
          name: rec.name,
          nameAr: rec.nameAr,
          type: typeMap[prType] || prType,
          prType,
          value,
          previousValue,
          reps: repsVal,
          loadMode,
          achievedAt: l.at || `${l.date}T12:00:00.000Z`,
          date: l.date
        });
      }
    };

    if (bestWeightInSession != null) {
      const isBaseline = rec.heaviestWeightKg == null;
      const improved = !isBaseline && (isAssisted ? bestWeightInSession < rec.heaviestWeightKg : bestWeightInSession > rec.heaviestWeightKg);
      if (improved) {
        pushEvent('weight', bestWeightInSession, rec.heaviestWeightKg, bestWeightReps);
      }
      if (isBaseline || improved) {
        rec.heaviestWeightKg = bestWeightInSession;
      }
    }

    if (rec.bestRepsAtWeight == null || maxReps > rec.bestRepsAtWeight) {
      if (rec.bestRepsAtWeight != null) pushEvent('reps', maxReps, rec.bestRepsAtWeight, maxReps);
      rec.bestRepsAtWeight = maxReps;
    }

    if (!isAssisted && sessionVolume > 0 && sessionVolume > rec.highestVolumeKg) {
      if (rec.highestVolumeKg > 0) pushEvent('volume', Math.round(sessionVolume * 10) / 10, Math.round(rec.highestVolumeKg * 10) / 10, maxReps);
      rec.highestVolumeKg = Math.round(sessionVolume * 10) / 10;
    }

    if (best1RmInSession != null && (rec.estimated1RM == null || best1RmInSession > rec.estimated1RM)) {
      if (rec.estimated1RM != null) pushEvent('1rm', best1RmInSession, rec.estimated1RM, best1RmReps);
      rec.estimated1RM = best1RmInSession;
    }

    best.set(l.exerciseId, rec);
  }

  return {
    items: events.sort((a, b) => b.achievedAt.localeCompare(a.achievedAt)),
    summaryByExercise: Object.fromEntries(best.entries())
  };
}
