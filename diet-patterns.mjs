import {apiError} from './coaching-error.mjs';
import {isPregnantStatus} from './coaching-shared.mjs';
import {CLINICAL_CONSTANTS} from './clinical-constants.mjs';
export const DIETS={
  balanced:'نظام متوازن مناسب لهدفي',
  low_carb:'قليل الكربوهيدرات (Low Carb)',
  high_protein:'عالي البروتين (High Protein)',
  intermittent_fasting:'صيام متقطع (16/8)',
  keto:'كيتو دايت (Keto)',
  mediterranean:'نظام البحر المتوسط',
  dash:'نظام داش (DASH — لصحة القلب والضغط)',
  vegetarian:'نباتي (مع البيض والألبان)',
  vegan:'نباتي بالكامل'
};

export const FIXED_DIET_MEALS={
  intermittent_fasting:{meals:3,fasting:'16',label:'وجبتين رئيسيتين + سناك (داخل نافذة 8 ساعات)'},
  keto:{meals:3,fasting:'none',label:'3 وجبات مشبعة بدون سناك'},
  low_carb:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك'},
  high_protein:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك عالي البروتين'},
  mediterranean:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك صحي'},
  dash:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك قليل الصوديوم'},
  vegetarian:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك نباتي'},
  vegan:{meals:4,fasting:'none',label:'3 وجبات رئيسية + سناك نباتي'}
};

export const DIET_INFO={
  balanced:{fit:'للبداية أو لو تحب مرونة كاملة في اختيار عدد وجباتك (2 إلى 5 وجبات).',benefit:'تنوع ومرونة عالية مع أكلنا اليومي المعتاد، وسهل تضبطه للتخسيس أو التثبيت أو زيادة الوزن.',limit:'النتيجة تعتمد على الالتزام بالكميات واستمرارية التمرين.'},
  intermittent_fasting:{fit:'لو بتحب تصوم 16 ساعة وتاكل في نافذة 8 ساعات بدون حرمان من نوعيات الأكل.',benefit:'يثبت الوجبات على وجبتين رئيسيتين وسناك في مواعيد منتظمة لتقليل الجوع.',limit:'اختار ساعة بداية أول وجبة تناسب يومك؛ غير مناسب للحوامل أو المرضعات أو السكري.'},
  mediterranean:{fit:'لو بتحب البقول والخضار والسمك وزيت الزيتون والحبوب الكاملة.',benefit:'نمط عالمي ممتاز لصحة القلب والشبع غني بالألياف والدهون الصحية.',limit:'يستبدل العيش البلدي والأرز الأبيض بالحبوب الكاملة والبرغل والفريك.'},
  dash:{fit:'لو عايز تضبط ضغط الدم وتقلل الصوديوم وتزود البوتاسيوم والخضار.',benefit:'مصمم لدعم صحة القلب والأوعية الدموية بحد صوديوم منخفض.',limit:'تجنب المخللات والجبن المالحة وقلل ملح الطعام المضاف.'},
  high_protein:{fit:'لو بتتمرن مقاومة أو عايز ترفع الشبع وتحافظ على الكتلة العضلية.',benefit:'يرفع البروتين اليومي إلى 1.8–2.0 جم لكل كجم موزعًا على 3 وجبات وسناك.',limit:'اشرب مية كفاية على مدار اليوم.'},
  low_carb:{fit:'لو عايز تقلل النشويات وتنزل المياه المحتبسة من غير تقييد الكيتو الشديد.',benefit:'يحدد الكربوهيدرات بحد أقصى 130 جم يوميًا مع تركيز على البروتين والخضار.',limit:'مثالي لمقاومة الإنسولين وتكيس المبايض والتنشيف.'},
  vegetarian:{fit:'لو مش بتاكل لحوم أو فراخ أو سمك، لكن بتاكل بيض ومنتجات ألبان.',benefit:'يعتمد على البيض والجبنة القريش والزبادي اليوناني والبقوليات والمكسرات.',limit:'نوّع بين البيض والألبان والبقول لضمان تكامل الأحماض الأمينية.'},
  vegan:{fit:'لو مش بتاكل أي منتجات حيوانية نهائيًا.',benefit:'يعتمد على البقول والحبوب الكاملة والمكسرات والطحينة والخضار والفاكهة.',limit:'يُنصح بمتابعة فيتامين B12 والحديد.'},
  keto:{fit:'للبالغين اللي يفضلوا تقييدًا شديدًا للنشويات (أقل من 50 جم يوميًا) واعتماد الدهون الصحية مصدرًا للطاقة.',benefit:'3 وجبات مشبعة غنية بالبروتين والدهون الصحية بدون سناك لتقليل الإنسولين.',limit:'غير مناسب للحمل والرضاعة والسكري وأمراض الكلى أو الكبد.'}
};

const ketoKeys=new Set([
  'egg','friedegg','eggwhite','chicken','chickenboiled','chickenthigh','turkey','shawarma_chicken','shawarma_beef',
  'fish','seabass','tuna','salmon','shrimp','beef','lamb','liver',
  'feta','mozzarella','cottage','greekyogurt','yogurt',
  'olive','sunfloweroil','tahini','almonds','peanuts','peanutbutter','walnuts','avocado',
  'cucumber','lettuce','spinach','broccoli','zucchini','pepper','lemon','parsley','tomato','tomatocooked','onion','garlic','eggplant','greenbeans','cabbage','babaghanouj'
]);

export function dietIngredientAllowed(i,diet='balanced'){
  if(!i)return false;
  if(diet==='vegetarian'||diet==='vegan'){
    const isMeat=['chicken','fish','meat'].includes(i.protein_group)||['chicken','chickenboiled','chickenthigh','turkey','shawarma_chicken','shawarma_beef','fish','seabass','tuna','salmon','shrimp','beef','lamb','liver'].includes(i.key);
    if(isMeat)return false;
    if(diet==='vegan'&&(['eggs','dairy'].includes(i.protein_group)||['egg','friedegg','eggwhite','feta','cottage','mozzarella','yogurt','greekyogurt','milk','wholemilk','honey'].includes(i.key)))return false;
    return true;
  }
  if(diet==='keto')return ketoKeys.has(i.key)&&i.carb_id==='fdc:1005'&&i.values.carbs!=null;
  if(['mediterranean','dash'].includes(diet))return !['beef','lamb','liver','shawarma_beef','feta','rice','pasta','bread'].includes(i.key);
  return true;
}

export function medicalContraindicatedKeys(profile={}){
  const diseases=new Set(Array.isArray(profile.diseases)?profile.diseases:[]);
  const out=new Set();
  if(diseases.has('gout')){
    for(const k of ['liver','shrimp','lamb','beef','shawarma_beef','fava','tuna','salmon'])out.add(k);
  }
  if(diseases.has('ibs')){
    for(const k of [
      'fava','kidney','whitebeans','chickpeas','lentils','falafel',
      'cabbage','onion','garlic','mushrooms','cauliflower',
      'apple','pear','watermelon','mango','honey',
      'milk','wholemilk','yogurt','greekyogurt',
      'bread','wholebread','toast','pasta','bulgur','couscous','tabbouleh','fattoush'
    ])out.add(k);
  }
  if(diseases.has('hypertension')){
    for(const k of ['feta','bread','shawarma_chicken','shawarma_beef','tabbouleh','fattoush','babaghanouj'])out.add(k);
  }
  if(diseases.has('kidney')){
    for(const k of [
      'feta','mozzarella','shrimp','liver','tuna','salmon',
      'tahini','peanutbutter','peanuts','almonds','cashews','walnuts',
      'dates','spinach','avocado','whitebeans','falafel',
      'bread','shawarma_chicken','shawarma_beef','tabbouleh','fattoush','babaghanouj'
    ])out.add(k);
  }
  if(diseases.has('lactose_intolerance')){
    for(const k of ['milk','wholemilk','yogurt','greekyogurt','cottage','feta','mozzarella'])out.add(k);
  }
  if(diseases.has('favism')){
    for(const k of ['fava','falafel'])out.add(k);
  }
  if(diseases.has('cholesterol')){
    for(const k of ['lamb','liver','wholemilk','shawarma_beef','mozzarella','feta'])out.add(k);
  }
  if(diseases.has('diabetes')||diseases.has('diabetes_t1')||diseases.has('diabetes_t2')||diseases.has('insulin_resistance')||diseases.has('pcos')||diseases.has('fatty_liver')){
    for(const k of ['honey','dates'])out.add(k);
  }
  if(diseases.has('celiac')){
    for(const k of ['bread','wholebread','toast','pasta','bulgur','couscous','tabbouleh','fattoush'])out.add(k);
  }
  if(isPregnantStatus(profile?.maternalStatus)){
    out.add('liver');
  }
  return out;
}

export function isDietUnsafeForProfile(diet, profile={}){
  const maternal=profile.maternalStatus&&profile.maternalStatus!=='none';
  const diseases=new Set(Array.isArray(profile.diseases)?profile.diseases:[]);
  const hasDiabetes=diseases.has('diabetes')||diseases.has('diabetes_t1')||diseases.has('diabetes_t2');
  if(diet==='keto'){
    if(maternal||hasDiabetes||diseases.has('gout')||diseases.has('cholesterol')||diseases.has('kidney')||profile.goal==='gain'||profile.ketoRisk)return true;
  }
  if(diet==='low_carb'&&isPregnantStatus(profile.maternalStatus))return true;
  if(diet==='intermittent_fasting'){
    if(maternal||hasDiabetes||profile.goal==='gain'||profile.fastingRisk)return true;
  }
  if(diet==='high_protein'&&diseases.has('kidney'))return true;
  return false;
}

export function dietTemplates(base,lib,diet='balanced',region='egypt',profile=null){
  if(['balanced','intermittent_fasting','high_protein','vegetarian','vegan'].includes(diet)){
    return [...base,...(diet==='vegan'?soyMenus(lib,region):[])].filter(t=>t.items.every(p=>dietIngredientAllowed(lib.ingredients[p.key],diet)));
  }
  if(diet==='low_carb'){
    const lowCarbBase=base.filter(t=>t.items.every(p=>['egg','friedegg','eggwhite','cottage','feta','mozzarella','yogurt','greekyogurt','chicken','chickenboiled','chickenthigh','turkey','shawarma_chicken','shawarma_beef','fish','seabass','tuna','salmon','shrimp','beef','lamb','liver','olive','tahini','peanuts','almonds','walnuts','cashews','peanutbutter','avocado','cucumber','lettuce','tomato','tomatocooked','spinach','broccoli','zucchini','pepper','lemon','parsley','onion','garlic','eggplant','greenbeans','cabbage','okra','carrot','carrotcooked','babaghanouj','tabbouleh','apple','strawberry','guava','pear','melon','watermelon'].includes(p.key)));
    return [...dietTemplates(base,lib,'keto',region,profile),...lowCarbBase];
  }
  if(['mediterranean','dash'].includes(diet)){
    const avoidBulgur=Boolean(profile?.diseases?.some(d=>d==='celiac'||d==='ibs'));
    const useBulgur=!avoidBulgur&&Boolean(lib.ingredients.bulgur&&regionAllowsKey(lib.ingredients.bulgur,region));
    const grainKey=useBulgur?'bulgur':'brownrice';
    const grainLabel=useBulgur?'بالبرغل':'بالأرز البني';
    const grainWithAnd=useBulgur?'وبرغل':'وأرز بني';
    const grainBare=useBulgur?'برغل':'أرز بني';
    return base.map(t=>{
      const replace=k=>({bread:'wholebread',rice:grainKey}[k]||k);
      const name=s=>s
        .replace(/عيش بلدي/g,'عيش قمح كامل')
        .replace(/بالأرز الأبيض|بالرز الأبيض|بالأرز|بالرز/g,grainLabel)
        .replace(/وأرز أبيض|ورز أبيض|وأرز|ورز/g,grainWithAnd)
        .replace(/(^|[\s،-])(?:أرز أبيض|رز أبيض|أرز|رز)(?=$|[\s،-])/g,`$1${grainBare}`);
      const items=t.items.map(p=>({...p,key:replace(p.key)}));
      return {...t,id:'med-'+t.id,name:name(t.name),dish_family:t.dish_family,items,component_definitions:t.component_definitions?.map(c=>({...c,name:name(c.name)}))};
    }).filter(t=>t.items.every(p=>dietIngredientAllowed(lib.ingredients[p.key],diet)));
  }
  if(diet!=='keto')throw apiError('INVALID_DIET_TYPE','Selected dietType is not supported.',{status:400});
  const has=k=>Boolean(lib.ingredients[k]);
  const make=(id,name,slots,parts)=>{
    if(parts.some(([,,rows])=>rows.some(([k])=>!has(k))))return null;
    const items=parts.flatMap(([partName,role,rows],n)=>rows.map(([key,grams,max])=>({key,grams:String(grams),max_g:max??lib.ingredients[key].max_g,min_g:key==='olive'?5:1,component_id:'k'+n})));
    const rank={low:1,medium:2,high:3};const tier=Object.keys(rank).find(x=>rank[x]===Math.max(...items.map(p=>rank[lib.ingredients[p.key].budget_tier])));
    return {id:'keto-'+id,name,meal_slots:slots,regions:[region],budget_tier:tier,dish_family:id,items,component_definitions:parts.map(([name,role],n)=>({id:'k'+n,name,role})),editorial_policy_version:'diet-patterns-3',notes:'تجميعة كيتو محسوبة من المكونات المرجعية.'};
  };
  const salad=['سلطة بزيت الزيتون','side',[['cucumber',70,90],['lettuce',50,70],['olive',20,55]]];
  const choices=[];
  // Budget-friendly keto dishes using realistic culinary fats (tahini, peanuts, peanut butter, whole eggs, and modest <=22g cooking oil) kept <=11g carbs per meal so 4-5 meal days stay strictly <=50g/day while scaling cleanly to 2900+ kcal.
  for(const [key,name,veg] of [
    ['eggs-cottage','بيض مسلوق وجبنة قريش بالطحينة وسلطة','cucumber'],
    ['eggs-spinach','بيض مسلوق وجبنة قريش بالطحينة وسبانخ','spinach'],
    ['eggs-zucchini','بيض مسلوق وجبنة قريش بالطحينة وكوسة','zucchini']
  ])choices.push(make('budget-'+key,name,['breakfast','lunch','dinner'],[
    ['بيض وجبنة قريش','main',[['egg',180,300],['cottage',70,150]]],
    ['خضار سوتيه بزيت طبخ محسوب','side',[[veg,50,80],...(has('sunfloweroil')?[['sunfloweroil',10,22]]:[])]],
    ['طحينة بالليمون','side',[['tahini',15,30],['lemon',5,10]]]
  ]));
  choices.push(make('budget-cottage-snack','جبنة قريش وخيار وفول سوداني وطحينة',['snack'],[
    ['جبنة قريش','main',[['cottage',60,120]]],['خيار','side',[['cucumber',40,70]]],
    ['فول سوداني وطحينة','other',[['peanuts',15,28],['tahini',10,20]]]
  ]));
  choices.push(make('budget-egg-tahini-snack','بيض مسلوق مع طحينة وخيار',['snack'],[
    ['بيض مسلوق','main',[['egg',120,220]]],['خيار بزيت طبخ خفيف','side',[['cucumber',40,60],...(has('sunfloweroil')?[['sunfloweroil',8,16]]:[])]],
    ['طحينة','other',[['tahini',15,28]]]
  ]));
  for(const [veg,label] of [['cucumber','خيار'],['spinach','سبانخ'],['zucchini','كوسة']]){
    choices.push(make('budget-eggs-'+veg,'بيض عيون وجبنة قريش وفول سوداني و'+label,['breakfast','lunch','dinner'],[
      ['بيض عيون وجبنة قريش','main',[['friedegg',180,300],['cottage',60,140]]],
      [label+' بزيت طبخ محسوب','side',[[veg,50,80],...(has('sunfloweroil')?[['sunfloweroil',10,22]]:[])]],
      ['فول سوداني محمص','other',[['peanuts',15,30]]]
    ]));
    choices.push(make('budget-eggs-whites-'+veg,'بيض وبياض بيض مع زبدة فول سوداني و'+label,['breakfast','lunch','dinner'],[
      ['بيض وبياض بيض مطهو','main',[['egg',180,300],['eggwhite',70,140]]],
      [label+' بزيت طبخ محسوب','side',[[veg,50,80],...(has('sunfloweroil')?[['sunfloweroil',10,22]]:[])]],
      ['زبدة فول سوداني','other',[['peanutbutter',15,30]]]
    ]));
  }
  for(const [key,name]of [['egg','بيض مسلوق'],['friedegg','بيض عيون']]){
    choices.push(make(key+'-cheese',name+' وجبنة بيضاء وخيار',['breakfast','dinner'],[[name,'main',[[key,120,220],['feta',40,90]]],salad,['لوز','other',[['almonds',15,25]]]]));
    choices.push(make(key+'-tahini',name+' وسلطة بالطحينة',['breakfast','dinner'],[[name,'main',[[key,150,240]]],['سلطة بالطحينة','side',[['cucumber',70,90],['tahini',15,25],['olive',20,55]]]]));
  }
  if(has('cottage')){
    choices.push(make('cottage-olive','جبنة قريش بزيت الزيتون والبيض والخيار',['breakfast','dinner'],[['جبنة قريش وبيض','main',[['cottage',120,180],['egg',100,200]]],salad]));
  }
  if(has('mozzarella')&&has('avocado')){
    choices.push(make('eggs-mozzarella-avocado','بيض عيون بجبنة حلوم وأفوكادو',['breakfast','dinner'],[['بيض وحلوم','main',[['friedegg',120,220],['mozzarella',50,100]]],['أفوكادو وسلطة','side',[['avocado',60,100],['cucumber',60,80],['olive',15,45]]]]));
  }
  // Medium & High budget keto lunches & dinners
  const ketoProteins=[
    ['chicken','فراخ مشوية'],
    ['chickenthigh','ورك فراخ مشوي'],
    ['chickenboiled','فراخ مطهية في المرقة'],
    ['fish','بلطي مشوي'],
    ['seabass','قاروص مشوي'],
    ['shrimp','جمبري مسلوق'],
    ['beef','كفتة لحم مشوية'],
    ['tuna','تونة مصفاة'],
    ['salmon','سلمون مشوي'],
    ['lamb','لحم ضأن مشوي'],
    ['shawarma_chicken','شاورما فراخ مشوية'],
    ['shawarma_beef','شاورما لحم مشوية']
  ].filter(([k])=>has(k));

  for(const [key,name]of ketoProteins){
    choices.push(make(key,name+' وسلطة وطحينة',['lunch','dinner'],[[name,'main',[[key,150,280]]],salad,['طحينة بالليمون','side',[['tahini',15,25],['lemon',10,15]]]]));
    if(has('feta'))choices.push(make(key+'-cheese',name+' بالجبنة وزيت الزيتون والخضار',['lunch','dinner'],[[name+' بالجبنة','main',[[key,140,260],['feta',40,90]]],salad]));
  }
  // Keto snacks
  for(const [key,name]of [['peanuts','فول سوداني'],['almonds','لوز'],['walnuts','عين جمل']].filter(([k])=>has(k))){
    choices.push(make(key,name+' وخيار',['snack'],[[name,'other',[[key,20,35]]],['خيار','side',[['cucumber',60,80],['olive',5,15]]]]));
  }
  if(has('cottage'))choices.push(make('cottage-snack','جبنة قريش بزيت الزيتون وخيار',['snack'],[['جبنة قريش','main',[['cottage',80,140]]],['خيار وزيت زيتون','side',[['olive',10,25],['cucumber',60,80]]]]));
  choices.push(make('cheese-snack','جبنة بيضاء وخيار',['snack'],[['جبنة بيضاء','main',[['feta',50,90]]],['خيار','side',[['cucumber',60,90],['olive',5,20]]]]));
  choices.push(make('egg-cheese-salad','بيض مسلوق وجبنة بيضاء وسلطة',['breakfast','dinner'],[['بيض مسلوق وجبنة بيضاء','main',[['egg',150,220],['feta',35,80]]],salad]));
  choices.push(make('tahini-cucumber','خيار مع طحينة بالليمون',['snack'],[['خيار','side',[['cucumber',60,80]]],['طحينة بالليمون','other',[['tahini',15,25],['lemon',10,15],['olive',5,20]]]]));
  return choices.filter(Boolean);
}

function soyMenus(lib,region){
 if(!lib.ingredients.soybeans)return [];
 return [
  ['soy-bulgur','فول صويا مسلوق بالبرغل والخضار','bulgur','tomato'],
  ['soy-rice','فول صويا مسلوق وأرز بني وخضار','brownrice','zucchini'],
  ['soy-potato','فول صويا مسلوق وبطاطس وسبانخ','potato','spinach']
 ].map(([id,name,carb,veg])=>({id:'vegan-'+id,name,meal_slots:['breakfast','lunch','dinner'],regions:[region],budget_tier:'high',dish_family:id,
  items:[{key:'soybeans',grams:'180',min_g:80,max_g:250,component_id:'main'},
   {key:carb,grams:'100',component_id:'carb'},{key:veg,grams:'80',component_id:'veg'},
   {key:'olive',grams:'5',max_g:12,component_id:'veg'}],
  component_definitions:[{id:'main',name:lib.ingredients.soybeans?.label||'فول صويا مسلوق',role:'main'},{id:'carb',name:lib.ingredients[carb].label,role:'side'},{id:'veg',name:'خضار بزيت محسوب',role:'side'}],
  editorial_policy_version:'coverage-recipes-1',notes:'حصة مركبة من مراجع المكونات؛ الصويا موزونة بعد السلق الكامل والتصفية، وليست حبوبًا نيئة.'}));
}
function regionAllowsKey(ing, region){
  return region==='any'||(ing.regions||[]).includes(region);
}

export function assertDietDay(snapshots,diet,targets=null,profile=null){
  const medicalProfile=profile
    ?{...profile,maternalStatus:profile.maternalStatus||targets?.maternal_status||'none',diseases:profile.diseases||targets?.medical_conditions||[]}
    :{diseases:targets?.medical_conditions||[],maternalStatus:targets?.maternal_status||'none'};
  const medicalBlocked=medicalContraindicatedKeys(medicalProfile);
  if(medicalBlocked.size&&snapshots.some(s=>!s.ingredients?.length||s.ingredients.some(i=>typeof i.key!=='string'||medicalBlocked.has(i.key))))throw apiError('MEAL_EXCLUDED_BY_HEALTH_CONDITION','Meal conflicts with declared medical/wellness exclusions; changes were not saved.',{status:400});
  if(['vegetarian','vegan','mediterranean','dash','keto'].includes(diet) && snapshots.some(s=>s.ingredients.some(i=>!i.key || !dietIngredientAllowed({...i,values:i.values_per_100g},diet))))throw apiError('MEAL_VIOLATES_DIET_OR_UNVERIFIED','Meal does not comply with diet rules or contains unverified ingredients.',{status:400});
  if(diet==='high_protein'&&targets&&snapshots.reduce((s,x)=>s+Number(x.values.protein),0)<targets.protein*.8)throw apiError('HIGH_PROTEIN_TARGET_UNMET','Meals fall below the minimum protein threshold for high_protein diet.',{status:400});
  const hasHypertension=Boolean(profile?.diseases?.includes('hypertension')||targets?.medical_conditions?.includes('hypertension'));
  const hasKidney=Boolean(profile?.diseases?.includes('kidney')||targets?.medical_conditions?.includes('kidney'));
  const hasCholesterol=Boolean(profile?.diseases?.includes('cholesterol')||targets?.medical_conditions?.includes('cholesterol'));
  const getSodium=s=>s.values.sodium!=null&&Number.isFinite(Number(s.values.sodium))&&Number(s.values.sodium)>=0?Number(s.values.sodium):null;
  if(hasKidney){
    if(snapshots.some(s=>getSodium(s)==null)||snapshots.reduce((s,x)=>s+getSodium(x),0)>CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG){
      throw apiError('KIDNEY_SODIUM_LIMIT_EXCEEDED',`Plan exceeds the ${CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG}mg daily sodium limit required for kidney support or lacks sodium measurements.`,{status:400,params:{limitMg:CLINICAL_CONSTANTS.CKD_SODIUM_LIMIT_MG}});
    }
  }
  if(diet==='dash'||hasHypertension){
    if(snapshots.some(s=>getSodium(s)==null)||snapshots.reduce((s,x)=>s+getSodium(x),0)>CLINICAL_CONSTANTS.DASH_SODIUM_LIMIT_MG){
      throw apiError('DASH_SODIUM_LIMIT_EXCEEDED',`Plan exceeds the ${CLINICAL_CONSTANTS.DASH_SODIUM_LIMIT_MG}mg daily sodium limit required for DASH diet or lacks sodium measurements.`,{status:400,params:{limitMg:CLINICAL_CONSTANTS.DASH_SODIUM_LIMIT_MG}});
    }
  }
  if(hasCholesterol){
    const dayEnergy=snapshots.reduce((sum,s)=>sum+Number(s.values?.energy||0),0);
    const getSat=s=>{
      const raw=s.values?.saturated??s.estimated_values?.saturated;
      return raw!=null&&Number.isFinite(Number(raw))&&Number(raw)>=0?Number(raw):null;
    };
    const allHaveSat=snapshots.every(s=>getSat(s)!=null);
    if(dayEnergy>0&&allHaveSat){
      const satTotal=snapshots.reduce((sum,s)=>sum+getSat(s),0);
      if(satTotal*9>dayEnergy*CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE+0.5){
        throw apiError('CHOLESTEROL_SATURATED_FAT_EXCEEDED','Plan exceeds the 8% daily saturated fat ceiling required for cholesterol management.',{status:400,params:{maxSatSharePct:Math.round(CLINICAL_CONSTANTS.CHOLESTEROL_MAX_SAT_FAT_SHARE*100)}});
      }
    }
  }
  if(isPregnantStatus(medicalProfile.maternalStatus)){
    const tunaGrams=snapshots.flatMap(s=>s.ingredients||[]).filter(i=>i.key==='tuna').reduce((sum,i)=>sum+Number(i.grams||0),0);
    if(tunaGrams>CLINICAL_CONSTANTS.PREGNANCY_TUNA_MAX_DAILY_G){
      throw apiError('MEAL_EXCLUDED_BY_HEALTH_CONDITION','Daily tuna portion exceeds pregnancy mercury safety cap; changes were not saved.',{status:400});
    }
  }
  if(!['keto','low_carb'].includes(diet))return;
  if(snapshots.some(s=>s.values.carbs==null||s.carb_ids.length!==1||s.carb_ids[0]!=='fdc:1005'))throw apiError('KETO_CARB_DEFINITION_REQUIRED','Keto diet verification requires consistent total-carbohydrate (fdc:1005) definitions.',{status:400});
  const total=k=>snapshots.reduce((s,x)=>s+Number(x.values[k]),0),energy=total('energy');
  const maxCarbsGrams=diet==='keto'?50:130;
  if(total('carbs')>maxCarbsGrams)throw apiError('CARB_LIMIT_EXCEEDED',`Selection exceeds the daily carbohydrate ceiling of ${maxCarbsGrams}g.`,{status:400,params:{maxCarbsGrams}});
  if(targets&&(energy<targets.energy*.85||energy>targets.energy*1.15||total('protein')<targets.protein*.8||(diet==='keto'&&total('fat')*9/energy<.52)))throw apiError('LIBRARY_INSUFFICIENT_FOR_DIET_GOALS','Food catalog cannot satisfy calorie, protein, or macro goals under current diet exclusions.',{status:400});
}

export const FASTING={
  none:'بدون صيام متقطع',
  '12':'12 ساعة صيام / 12 ساعة أكل',
  '14':'14 ساعة صيام / 10 ساعات أكل',
  '16':'16 ساعة صيام / 8 ساعات أكل',
  '18':'18 ساعة صيام / 6 ساعات أكل'
};
export const IF_PRESET_MAP=Object.freeze({
  '12_12':{preset:'12_12',fasting:'12',fastHours:12,windowHours:12},
  '12':{preset:'12_12',fasting:'12',fastHours:12,windowHours:12},
  '14_10':{preset:'14_10',fasting:'14',fastHours:14,windowHours:10},
  '14':{preset:'14_10',fasting:'14',fastHours:14,windowHours:10},
  '16_8':{preset:'16_8',fasting:'16',fastHours:16,windowHours:8},
  '16':{preset:'16_8',fasting:'16',fastHours:16,windowHours:8},
  '18_6':{preset:'18_6',fasting:'18',fastHours:18,windowHours:6},
  '18':{preset:'18_6',fasting:'18',fastHours:18,windowHours:6}
});
export function normalizeFastingPreset(raw,fallback='16_8'){
  if(raw==null||raw===''||raw==='none'||raw==='off')return fallback?IF_PRESET_MAP[fallback]||IF_PRESET_MAP['16_8']:null;
  const key=String(raw).trim().toLowerCase().replace(/^if_/,'').replace(/[:/]/g,'_');
  return IF_PRESET_MAP[key]||null;
}
export function fastingTimes(prefs,count){
  const rawMode=prefs.diet==='intermittent_fasting'?(prefs.fasting&&prefs.fasting!=='none'?prefs.fasting:'16'):(prefs.fasting??'none');
  const mapped=rawMode==='none'?'none':(normalizeFastingPreset(rawMode,null)?.fasting??rawMode);
  if(!Object.hasOwn(FASTING,mapped))throw apiError('FASTING_WINDOW_INVALID','Invalid fasting mode or eating window start time.',{status:400});
  if(mapped==='none')return [];
  const startStr=prefs.eatingStart||(prefs.diet==='intermittent_fasting'?'12:00':'');
  if(!/^\d{2}:\d{2}$/.test(startStr))throw apiError('FASTING_WINDOW_INVALID','Invalid fasting mode or eating window start time.',{status:400});
  const [h,m]=startStr.split(':').map(Number),start=h*60+m,window=(24-Number(mapped))*60;
  if(h>23||m>59)throw apiError('FASTING_WINDOW_INVALID','Invalid fasting mode or eating window start time.',{status:400});
  return Array.from({length:count},(_,i)=>{const t=Math.round(start+i*(window-30)/Math.max(1,count-1))%1440;return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')});
}
