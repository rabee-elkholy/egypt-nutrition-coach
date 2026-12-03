import {clockNow,isoNow,clockDate,clockTimeZone} from './clock.mjs';
import library from '../data/planning-library.json' with {type:'json'};
import {alternatives,scaleSnapshot,sumSnapshots,assessDay,assessDayCodes,nutritionQualityIssues,ingredientAllowed,snapshotTemplate} from '../planner-core.mjs';
import {buildCleanMealPortionSummary,buildNaturalMealTitleEn,computeMealComponentAlternatives,enrichMealIngredientsForRead,evaluateComponentRemoval,sanitizeFoodDisplayName,sanitizeFoodDisplayNameEn} from '../egyptian-component-swaps.mjs';
import {canonicalGroceryKey} from '../grocery-consolidation.mjs';
import {assertDietDay} from '../diet-patterns.mjs';
import {number,dateForLog as validateLogDate,localDate,minSafeEnergyFloor,resolveClientId,resolveLogicalEatingDate} from '../coaching-shared.mjs';
import {getFoodCatalogItem} from './food-catalog.mjs';
import {apiError} from '../coaching-error.mjs';
export {library};
const dateForLog=(date,tz=clockTimeZone())=>validateLogDate(date,clockNow(),tz);
const metrics=['energy','protein','fat','carbs','fiber','saturated','sodium','sugars'];
const SLOTS=new Set(['breakfast','lunch','dinner','snack']);
const DISPLAY_SLOTS=new Set(['breakfast','lunch','dinner','snack','snack_1','snack_2','suhoor','iftar','night_snack','ramadan_snack']);
export const activePlan=s=>(s?.plans||[]).find(p=>p.id===s?.active_plan_id);
export function enrichNutritionPlan(plan,profile=null){
 if(!plan||!Array.isArray(plan.days))return plan;
 const minDayFloor=profile?minSafeEnergyFloor(profile):null;
 const planDiet=plan.preferences?.diet||profile?.diet||null;
 return {
  ...plan,
  days:plan.days.map(day=>{
   const dayUserModified=Boolean(day.userModified||(day.meals||[]).some(m=>m?.userModified||m?.snapshot?.user_modified));
   const assessOpts={
    userModified:dayUserModified,
    diet:planDiet,
    conditions:day.targets?.medical_conditions||profile?.diseases||[]
   };
   return {
    ...day,
    userModified:dayUserModified,
    warningCodes:day.summary&&(day.targets||plan.targets)?assessDayCodes(day.summary,day.targets||plan.targets,assessOpts):(Array.isArray(day.warningCodes)?day.warningCodes:[]),
    meals:(day.meals||[]).map(meal=>{
     if(!meal?.snapshot)return meal;
     const mealUserModified=Boolean(meal.userModified||meal.snapshot?.user_modified);
     const enrichedIngredients=enrichMealIngredientsForRead(meal.snapshot.ingredients,library,{
      meal,
      day,
      profile,
      minDayEnergyFloor:minDayFloor
     });
     const portionSummaryAr=buildCleanMealPortionSummary(enrichedIngredients,'ar')||null;
     const portionSummary=buildCleanMealPortionSummary(enrichedIngredients,'en')||null;
     const resolvedNameEn=meal.snapshot.name_en||buildNaturalMealTitleEn(enrichedIngredients,library)||null;
     return {
      ...meal,
      userModified:mealUserModified,
      ...(portionSummary?{portionSummary}:{}),
      ...(portionSummaryAr?{portionSummaryAr}:{}),
      snapshot:{
       ...meal.snapshot,
       ...(mealUserModified?{user_modified:true}:{}),
       ...(resolvedNameEn?{name_en:resolvedNameEn}:{}),
       ingredients:enrichedIngredients
      }
     };
    })
   };
  })
 };
}
export function enrichDiaryEntryForRead(entry){
 if(!entry?.snapshot)return entry;
 const enrichedIngredients=Array.isArray(entry.snapshot.ingredients)&&entry.snapshot.ingredients.length
  ?enrichMealIngredientsForRead(entry.snapshot.ingredients,library)
  :entry.snapshot.ingredients;
 let resolvedNameEn=entry.snapshot.name_en||null;
 if(!resolvedNameEn&&Array.isArray(enrichedIngredients)&&enrichedIngredients.length){
  const fromParts=buildNaturalMealTitleEn(enrichedIngredients,library);
  if(fromParts){
   resolvedNameEn=fromParts;
  }else if(enrichedIngredients.length===1){
   const first=enrichedIngredients[0];
   const catItem=first?.food_id?getFoodCatalogItem(first.food_id,{includePortions:false}):null;
   resolvedNameEn=catItem?.name_en||first?.name_en||null;
  }
 }
 return {
  ...entry,
  snapshot:{
   ...entry.snapshot,
   ...(resolvedNameEn?{name_en:resolvedNameEn}:{}),
   ...(enrichedIngredients?{ingredients:enrichedIngredients}:{})
  }
 };
}
export function plannedEnergyForDate(s,date){
 const direct=activePlan(s)?.days.find(d=>d.date===date);if(direct?.targets?.energy!=null)return direct.targets.energy;
 const refs=[...(s?.planRefs||[]),...(s?.plans||[]).filter(p=>!(s?.planRefs||[]).some(r=>r.id===p.id)).map(p=>({start_date:p.start_date,end_date:p.days.at(-1)?.date,effective_from:p.effective_from,energy:p.targets.energy}))];
 return refs.slice().reverse().find(p=>(p.effective_from||p.start_date)<=date&&p.end_date>=date)?.energy??null;
}
export function plannedMeal(s,id){
 const plan=activePlan(s);
 if(!plan)throw apiError('PLANNED_MEAL_NOT_FOUND','Planned meal not found in the active nutrition plan.',{status:404});
 const day=plan.days.find(d=>d.meals.some(m=>m.id===id));
 const meal=day?.meals.find(m=>m.id===id);
 if(meal)return {plan,day,meal};
 // Ancestor-plan fallback so offline outbox logs survive planId/mealId forks (e.g. retargetPlan, confirm_schedule, swaps)
 const historyPlans=[...(s?.plans||[])].reverse().filter(p=>p&&p.id!==plan.id&&Array.isArray(p.days));
 for(const oldPlan of historyPlans){
  const oldDay=oldPlan.days.find(d=>d.meals?.some(m=>m.id===id));
  const oldMeal=oldDay?.meals?.find(m=>m.id===id);
  if(!oldDay||!oldMeal)continue;
  const activeDay=plan.days.find(d=>d.date===oldDay.date);
  if(!activeDay||!Array.isArray(activeDay.meals))break;
  const matched=(oldMeal.slot_id?activeDay.meals.find(m=>m.slot_id===oldMeal.slot_id):null)||activeDay.meals.find(m=>m.slot===oldMeal.slot);
  if(matched)return {plan,day:activeDay,meal:matched,resolvedFromLegacyMealId:id};
  break;
 }
 throw apiError('PLANNED_MEAL_NOT_FOUND','Planned meal not found in the active nutrition plan.',{status:404});
}
function freezeSnapshot(snapshot){return {name:snapshot.name,...(snapshot.name_en?{name_en:snapshot.name_en}:{}),...(snapshot.baseline_energy!=null?{baseline_energy:snapshot.baseline_energy}:{}),...(snapshot.user_modified?{user_modified:true}:{}),...(Array.isArray(snapshot.removed_component_keys)&&snapshot.removed_component_keys.length?{removed_component_keys:[...snapshot.removed_component_keys]}:{}),values:structuredClone(snapshot.values),estimated_values:snapshot.estimated_values,template_id:snapshot.template_id,ingredients:(snapshot.ingredients||[]).map(i=>({key:i.key,name:i.name,...(i.name_en?{name_en:i.name_en}:{}),...(i.component_role?{component_role:i.component_role}:{}),...(i.swappable!==undefined?{swappable:i.swappable}:{}),...(i.user_added?{user_added:true}:{}),...(i.household_unit_key?{household_unit_key:i.household_unit_key,household_unit_count:i.household_unit_count}:{}),grams:i.grams,state:i.state,food_id:i.food_id,source:i.source,reference:i.reference,values_per_100g:i.values_per_100g})),is_approximate:!!snapshot.is_approximate};}
export function dayTotals(s,date){
 const dayEntries=(s?.foodEntries||[]).filter(e=>e.date===date).map(enrichDiaryEntryForRead);
 const totals=Object.fromEntries(metrics.map(k=>[k,dayEntries.length&&dayEntries.every(e=>e.snapshot.values[k]!=null)?Math.round(dayEntries.reduce((sum,e)=>sum+Number(e.snapshot.values[k]),0)*100)/100:null]));
 const day=(s?.foodLogs||[]).find(d=>d.date===date);
 if(!dayEntries.length&&day&&day.source!=='entries')for(const key of metrics)totals[key]=day[key]??null;
 return {date,entries:dayEntries,totals,complete:!!day?.complete,planEnergy:day?.plannedEnergy??plannedEnergyForDate(s,date)};
}
function refreshDay(s,date){
 const day=s.foodLogs.find(d=>d.date===date)||{date,complete:false};
 const {totals}=dayTotals(s,date);const energy=totals.energy||0;const plannedEnergy=day.plannedEnergy??plannedEnergyForDate(s,date);
 const adherence=plannedEnergy?Math.max(0,Math.round(100-Math.abs(energy-plannedEnergy)/plannedEnergy*100)):null;
 s.foodLogs=s.foodLogs.filter(d=>d.date!==date);s.foodLogs.push({...day,energy,protein:totals.protein,plannedEnergy,adherence,source:'entries',planId:day.planId||s.active_plan_id});
}
function rescaleSnapshotDirect(snapshot,factor){
 const scaleVal=v=>v==null?null:String(Math.round(Number(v)*factor*100)/100);
 return {
  ...snapshot,
  values:Object.fromEntries(metrics.map(k=>[k,scaleVal(snapshot.values?.[k])])),
  estimated_values:snapshot.estimated_values?Object.fromEntries(Object.entries(snapshot.estimated_values).map(([k,v])=>[k,scaleVal(v)])):snapshot.estimated_values,
  ingredients:(snapshot.ingredients||[]).map(i=>({...i,...(i.grams!=null?{grams:String(Math.round(Number(i.grams)*factor*10)/10)}:{}),...(i.quantity!=null?{quantity:String(Math.round(Number(i.quantity)*factor*100)/100)}:{})}))
 };
}
function resolveAddedIngredientItem(raw){
 if(!raw||typeof raw!=='object')throw apiError('VALIDATION_ERROR','Each item in addedIngredients must be an object.',{status:400});
 const grams=Math.round(number(raw.grams,1,2000,'grams')*10)/10;
 const keyStr=typeof raw.key==='string'&&raw.key.trim()?raw.key.trim():'';
 const foodIdStr=typeof raw.foodId==='string'&&raw.foodId.trim()?raw.foodId.trim():(typeof raw.food_id==='string'&&raw.food_id.trim()?raw.food_id.trim():'');
 const lookupKey=keyStr||foodIdStr;
 const libIng=lookupKey&&Object.hasOwn(library.ingredients,lookupKey)?library.ingredients[lookupKey]:null;
 if(libIng){
  return {
   key:libIng.key,
   name:libIng.label,
   name_en:libIng.source_name||libIng.english||libIng.key,
   grams:String(grams),
   state:libIng.state,
   food_id:libIng.food_id,
   source:libIng.source,
   reference:libIng.reference,
   values_per_100g:libIng.values,
   user_added:true,
   isApproximate:false
  };
 }
 const catItem=lookupKey?getFoodCatalogItem(lookupKey,{includePortions:false}):null;
 if(catItem&&catItem.values){
  return {
   key:catItem.planningKey||catItem.id,
   name:catItem.name_ar||catItem.name,
   name_en:catItem.name_en||catItem.name,
   grams:String(grams),
   state:catItem.state||'as_sold',
   food_id:catItem.id,
   source:catItem.source||'catalog',
   reference:catItem.reference,
   values_per_100g:catItem.values,
   user_added:true,
   isApproximate:catItem.status==='estimated'||Boolean(catItem.isApproximate)
  };
 }
 const rawNutrients=raw.valuesPer100g||raw.values_per_100g||raw.nutrients;
 const nameStr=typeof raw.name==='string'&&raw.name.trim()?raw.name.trim().slice(0,120):'';
 if(!rawNutrients||typeof rawNutrients!=='object'||!nameStr){
  throw apiError('FOOD_NOT_FOUND','Added ingredient was not found in the food catalog and lacked fallback nutrition values.',{status:400});
 }
 const vp=Object.fromEntries(metrics.map(k=>{
  const val=rawNutrients[k];
  if(val==null||val==='')return [k,null];
  return [k,String(number(val,0,k==='energy'?2000:k==='sodium'?50000:100,k))];
 }));
 if(vp.energy==null||Number(vp.energy)<0)throw apiError('VALIDATION_ERROR','Added ingredient fallback nutrition must include non-negative energy per 100g.',{status:400});
 return {
  key:lookupKey||`added_${crypto.randomUUID().slice(0,8)}`,
  name:nameStr,
  ...(typeof raw.nameEn==='string'&&raw.nameEn.trim()?{name_en:raw.nameEn.trim().slice(0,120)}:{}),
  grams:String(grams),
  state:'as_sold',
  food_id:foodIdStr||lookupKey||null,
  source:'user_added',
  values_per_100g:vp,
  user_added:true,
  isApproximate:true
 };
}
function applyIngredientCustomization(baseSnapshot,ingredientOverrides,addedIngredients,{replaceAdded=false}={}){
 if(ingredientOverrides!=null&&(!Array.isArray(ingredientOverrides)||ingredientOverrides.length>30)){
  throw apiError('VALIDATION_ERROR','ingredientOverrides must be an array of at most 30 items.',{status:400});
 }
 if(addedIngredients!=null&&(!Array.isArray(addedIngredients)||addedIngredients.length>15)){
  throw apiError('VALIDATION_ERROR','addedIngredients must be an array of at most 15 items.',{status:400});
 }
 const overrideMap=new Map();
 for(const ov of ingredientOverrides||[]){
  if(!ov||typeof ov!=='object')throw apiError('VALIDATION_ERROR','Each ingredient override must be an object with key and grams.',{status:400});
  const k=typeof ov.key==='string'&&ov.key.trim()?ov.key.trim():(typeof ov.foodId==='string'&&ov.foodId.trim()?ov.foodId.trim():'');
  if(!k)throw apiError('VALIDATION_ERROR','Each ingredient override requires a non-empty key.',{status:400});
  const g=Math.round(number(ov.grams,0,2000,'grams')*10)/10;
  overrideMap.set(k,g);
 }
 const baseIngredients=(baseSnapshot.ingredients||[]).filter(i=>!(replaceAdded&&i.user_added));
 const nextIngredients=[];
 const removedKeys=new Set(Array.isArray(baseSnapshot.removed_component_keys)?baseSnapshot.removed_component_keys:[]);
 let anyApprox=Boolean(baseSnapshot.is_approximate);
 for(const ing of baseIngredients){
  const matchKey=overrideMap.has(ing.key)?ing.key:(ing.food_id&&overrideMap.has(ing.food_id)?ing.food_id:null);
  const nextGrams=matchKey!=null?overrideMap.get(matchKey):Number(ing.grams||0);
  if(nextGrams<=0){
   if(ing.key)removedKeys.add(ing.key);
   continue;
  }
  removedKeys.delete(ing.key);
  const libIng=ing.key&&Object.hasOwn(library.ingredients,ing.key)?library.ingredients[ing.key]:null;
  const vp=ing.values_per_100g||libIng?.values||null;
  nextIngredients.push({
   ...ing,
   grams:String(Math.round(nextGrams*10)/10),
   ...(vp?{values_per_100g:vp}:{})
  });
 }
 for(const rawAdded of addedIngredients||[]){
  const resolved=resolveAddedIngredientItem(rawAdded);
  if(resolved.isApproximate)anyApprox=true;
  const {isApproximate:_ignored,...cleanAdded}=resolved;
  nextIngredients.push(cleanAdded);
 }
 if(!nextIngredients.length){
  throw apiError('VALIDATION_ERROR','Customized meal must retain at least one ingredient with positive grams.',{status:400});
 }
 const totals=Object.fromEntries(metrics.map(k=>{
  let sum=0,hasAny=false,missingVal=false;
  for(const ing of nextIngredients){
   const g=Number(ing.grams||0);
   const per100=ing.values_per_100g?.[k];
   if(per100==null||per100===''){
    if(k==='energy'||k==='protein'||k==='fat'||k==='carbs')missingVal=true;
    continue;
   }
   hasAny=true;
   sum+=(Number(per100)*g)/100;
  }
  if(!hasAny||(missingVal&&k==='carbs'))return [k,null];
  return [k,String(Math.round(sum*100)/100)];
 }));
 if(totals.energy==null||Number(totals.energy)<=0){
  throw apiError('VALIDATION_ERROR','Customized meal must have positive total calories.',{status:400});
 }
 return {
  ...baseSnapshot,
  user_modified:true,
  ...(removedKeys.size?{removed_component_keys:[...removedKeys]}:{}),
  values:totals,
  ingredients:nextIngredients,
  is_approximate:anyApprox
 };
}
function applySingleFoodEntry(s,p,tz){
 const displaySlot=p.displaySlot!=null?(DISPLAY_SLOTS.has(String(p.displaySlot))?String(p.displaySlot):(()=>{throw apiError('INVALID_MEAL_SLOT','Invalid displaySlot value.',{status:400});})()):null;
 const defaultDate=resolveLogicalEatingDate(s,clockNow(),tz,{displaySlot,useLogicalWakeDay:p.useLogicalWakeDay===true});
 const date=dateForLog(p.date||defaultDate,tz);
 if(!['planned','ingredient','recipe','barcode','manual'].includes(p.source))throw apiError('INVALID_FOOD_SOURCE','Food entry source must be planned, ingredient, recipe, barcode, or manual.',{status:400});
 if(!SLOTS.has(p.slot))throw apiError('INVALID_MEAL_SLOT','slot must be one of breakfast, lunch, dinner, or snack.',{status:400});
 const previous=s.foodLogs.find(d=>d.date===date);if(previous&&previous.source!=='entries')throw apiError('DAILY_TOTAL_REQUIRES_DETAILED_CONVERSION','This day already has a daily total log; switch to detailed entries before adding individual meals.',{status:400});
 let snapshot,mealId=null,planId=null,recipeId=null,recipeUnit=null,recipeTotalGrams=null,recipeServings=null,barcode=null,quantity,fromPantry=p.fromPantry===true;
 if(p.source==='planned'){
  const {plan,day,meal}=plannedMeal(s,p.mealId);if(day.date!==date)throw apiError('MEAL_DATE_MISMATCH','Logged date does not match the planned meal\'s scheduled date.',{status:400});if(p.slot!==meal.slot)throw apiError('MEAL_SLOT_MISMATCH','Logged slot does not match the planned meal\'s slot.',{status:400});
  if(s.foodEntries.some(e=>e.date===date&&e.mealId===meal.id))throw apiError('PLANNED_MEAL_ALREADY_LOGGED','Planned meal has already been logged; update or delete the entry to adjust quantity.',{status:400});
  const hasCustomIngredients=Array.isArray(p.ingredientOverrides)||Array.isArray(p.addedIngredients);
  if(hasCustomIngredients){
   quantity=1;
   snapshot=applyIngredientCustomization(meal.snapshot,p.ingredientOverrides,p.addedIngredients);
  }else{
   quantity=number(p.quantity??1,.1,10,'quantity');
   snapshot=rescaleSnapshotDirect(meal.snapshot,quantity);
   if(meal.userModified||meal.snapshot?.user_modified)snapshot={...snapshot,user_modified:true};
  }
  mealId=meal.id;planId=plan.id;if(meal.fromPantry)fromPantry=true;
 }else if(p.source==='ingredient'){
  const itemKey=typeof p.key==='string'?p.key:(typeof p.foodId==='string'?p.foodId:null);
  const i=itemKey&&Object.hasOwn(library.ingredients,itemKey)?library.ingredients[itemKey]:null;
  const catItem=!i&&itemKey?getFoodCatalogItem(itemKey):null;
  if(!i&&!catItem)throw apiError('FOOD_NOT_FOUND','Food item not found.',{status:404});
  const gramsAvailable=Boolean(i||catItem?.quantity_basis?.grams_available);
  const isReferenceServing=Boolean(!i&&catItem&&(p.unit==='reference'||(!gramsAvailable&&(p.quantity!=null||p.servings!=null))));
  if(isReferenceServing){
   quantity=number(p.quantity??p.servings??1,.1,20,'quantity');
   snapshot={
    name:catItem.name,
    is_approximate:catItem.status==='estimated'||Boolean(catItem.isApproximate),
    values:Object.fromEntries(metrics.map(k=>[k,catItem.values[k]==null?null:String(Math.round(Number(catItem.values[k])*quantity*100)/100)])),
    ingredients:[{key:catItem.id,name:catItem.name,grams:null,quantity:String(quantity),unit:'reference',state:catItem.state,food_id:catItem.id,source:catItem.source,reference:catItem.reference,values_per_100g:catItem.values}]
   };
  }else{
   if(!gramsAvailable)throw apiError('FOOD_NOT_FOUND','Food item does not have verified gram-basis nutrition; log with unit: "reference" and quantity.',{status:404});
   quantity=number(p.grams,1,5000,'grams');
   if(i){
    snapshot={name:i.label,values:Object.fromEntries(metrics.map(k=>[k,i.values[k]==null?null:String(Number(i.values[k])*quantity/100)])),ingredients:[{key:i.key,name:i.label,grams:String(quantity),state:i.state,food_id:i.food_id,source:i.source,reference:i.reference,values_per_100g:i.values}]};
   }else{
    snapshot={name:catItem.name,is_approximate:catItem.status==='estimated'||Boolean(catItem.isApproximate),values:Object.fromEntries(metrics.map(k=>[k,catItem.values[k]==null?null:String(Number(catItem.values[k])*quantity/100)])),ingredients:[{key:catItem.id,name:catItem.name,grams:String(quantity),state:catItem.state,food_id:catItem.id,source:catItem.source,reference:catItem.reference,values_per_100g:catItem.values}]};
   }
  }
 }else if(p.source==='recipe'){
  const targetId=typeof p.recipeId==='string'?p.recipeId.trim():'';
  const recipe=(s.customRecipes||[]).find(r=>r.id===targetId);
  if(!recipe)throw apiError('RECIPE_NOT_FOUND','Saved custom recipe not found.',{status:404});
  const byGrams=p.grams!=null&&p.grams!==''&&p.servings==null;
  let scaleRatio;
  if(byGrams){
   quantity=number(p.grams,1,5000,'grams');
   recipeUnit='grams';
   scaleRatio=quantity/(Number(recipe.totalGrams)||100);
  }else{
   quantity=number(p.servings??p.quantity??1,.1,20,'quantity');
   recipeUnit='servings';
   scaleRatio=quantity/(Number(recipe.servings)||1);
  }
  recipeId=recipe.id;recipeTotalGrams=Number(recipe.totalGrams)||100;recipeServings=Number(recipe.servings)||1;
  const values=Object.fromEntries(metrics.map(k=>{
   const tot=recipe.totals?.[k];
   return [k,tot==null?null:String(Math.round(Number(tot)*scaleRatio*100)/100)];
  }));
  snapshot={
   name:recipe.name,
   is_approximate:Boolean(recipe.isApproximate),
   values,
   ingredients:(recipe.ingredients||[]).map(ing=>({
    key:ing.key||ing.foodId,
    name:ing.name,
    grams:String(Math.round(Number(ing.grams)*scaleRatio*10)/10),
    state:ing.state||'as_sold',
    food_id:ing.foodId,
    source:ing.source||'catalog',
    values_per_100g:ing.values_per_100g
   }))
  };
 }else if(p.source==='barcode'){
  barcode=String(p.barcode??p.ean??'').trim().slice(0,32)||null;
  const name=(typeof p.nameEn==='string'&&p.nameEn.trim())||(typeof p.name==='string'&&p.name.trim())||(barcode?`Product ${barcode}`:'');
  if(!barcode||!name||name.length>160)throw apiError('INVALID_BARCODE_FORMAT','Barcode food entry requires barcode/ean and product name.',{status:400});
  const provenance=typeof p.provenance==='string'?p.provenance:'verified_brand';
  const isApprox=typeof p.isApproximate==='boolean'?p.isApproximate:(provenance==='pending_review'||provenance==='seeded_reference');
  const brand=typeof p.brand==='string'&&p.brand.trim()?p.brand.trim().slice(0,120):null;
  if(p.valuesPer100g&&typeof p.valuesPer100g==='object'){
   const grams=p.grams!=null?number(p.grams,1,5000,'grams'):(number(p.servings??p.quantity??1,.1,20,'servings')*number(p.servingSizeGrams??100,1,2000,'servingSizeGrams'));
   quantity=Math.round(grams*10)/10;
   const vp=p.valuesPer100g;
   const vals=Object.fromEntries(metrics.map(k=>[k,vp[k]==null?null:String(Math.round(Number(vp[k])*quantity/100*100)/100)]));
   if(vals.energy==null||Number(vals.energy)<=0)throw apiError('MANUAL_MEAL_ENERGY_REQUIRED','Positive actual energy (kcal > 0) is required for food entries.',{status:400});
   snapshot={name,...(brand?{brand}:{}),values:vals,ingredients:[{key:barcode,name,grams:String(quantity),state:'as_sold',food_id:barcode,source:`barcode:${provenance}`,values_per_100g:vp}],is_approximate:isApprox};
  }else{
   quantity=p.grams!=null?number(p.grams,1,5000,'grams'):100;
   const vals=Object.fromEntries(metrics.map(k=>[k,p[k]==null||p[k]===''?null:String(number(p[k],0,k==='energy'?10000:k==='sodium'?50000:2000,k))]));
   if(vals.energy==null||Number(vals.energy)<=0)throw apiError('MANUAL_MEAL_ENERGY_REQUIRED','Positive actual energy (kcal > 0) is required for food entries.',{status:400});
   snapshot={name,...(brand?{brand}:{}),values:vals,ingredients:[],is_approximate:isApprox};
  }
 }else{
  const explicitName=p.name;
  const rawName=explicitName==null?'':String(explicitName).trim();
  const name=!rawName&&Number(p.energy)>0?'Quick Add':rawName;
  if(!name||name.length>120)throw apiError('INVALID_MEAL_NAME','Manual meal name must be non-empty and at most 120 characters.',{status:400});
  snapshot={name,values:Object.fromEntries(metrics.map(k=>[k,p[k]==null||p[k]===''?null:String(number(p[k],0,k==='energy'?10000:k==='sodium'?50000:2000,k))])),ingredients:[],is_approximate:true};
  if(snapshot.values.energy==null||Number(snapshot.values.energy)<=0)throw apiError('MANUAL_MEAL_ENERGY_REQUIRED','Positive actual energy (kcal > 0) is required for manual food entries.',{status:400});
 }
 const requestedId=resolveClientId(p.clientId??p.id,p.clientId!==undefined?'clientId':'id');
 if(requestedId&&(s.foodEntries||[]).some(e=>e.id===requestedId))throw apiError('DUPLICATE_CLIENT_ID','An entry with the provided clientId already exists.',{status:409,params:{clientId:requestedId}});
 s.foodEntries.push({id:requestedId||crypto.randomUUID(),date,slot:p.slot,...(displaySlot?{displaySlot}:{}),source:p.source,mealId,planId,...(recipeId?{recipeId,recipeUnit,recipeTotalGrams,recipeServings}:{}),...(barcode?{barcode}:{}),...(fromPantry?{fromPantry:true}:{}),quantity,at:isoNow(),snapshot:freezeSnapshot(snapshot)});
 refreshDay(s,date);
 Object.assign(s.foodLogs.find(d=>d.date===date),{complete:false,completionPolicy:1,confirmedAt:null});
}
export function foodCommand(s,action,p){
 s.foodEntries||=[];
 const tz=s?.profile?.timezone||clockTimeZone();
 if(action==='food_entry'){
  applySingleFoodEntry(s,p,tz);
 }else if(action==='food_entry_batch'){
  const items=p?.items;
  if(!Array.isArray(items)||items.length<1||items.length>15)throw apiError('VALIDATION_ERROR','food_entry_batch requires items array containing 1 to 15 food entries.',{status:400});
  const staged=structuredClone(s);
  for(const item of items){
   if(!item||typeof item!=='object')throw apiError('VALIDATION_ERROR','Each batch entry must be a JSON object.',{status:400});
   applySingleFoodEntry(staged,{...(p.date&&!item.date?{date:p.date}:{}),...(p.slot&&!item.slot?{slot:p.slot}:{}),...(p.displaySlot&&item.displaySlot===undefined?{displaySlot:p.displaySlot}:{}),...item},tz);
  }
  s.foodEntries=staged.foodEntries;
  s.foodLogs=staged.foodLogs;
 }else if(action==='food_switch_to_entries'){
  const date=dateForLog(p.date,tz),previous=s.foodLogs.find(d=>d.date===date);
  if(p.confirm!==true||!previous||previous.source==='entries')throw apiError('CONVERT_DETAILED_CONFIRMATION_REQUIRED','Switching a daily-total log to detailed entries requires confirm: true on a daily-total day.',{status:400});
  s.history.push({kind:'food_diary_mode',at:isoNow(),previous:structuredClone(previous)});
  s.foodLogs=s.foodLogs.filter(d=>d.date!==date);refreshDay(s,date);
 }else if(action==='food_entry_update'){
  const idx=(s.foodEntries||[]).findIndex(e=>e.id===p.id);
  if(idx<0)throw apiError('FOOD_ENTRY_NOT_FOUND','Food log entry not found.',{status:404});
  const existing=s.foodEntries[idx];
  const nextSlot=p.slot!=null?p.slot:existing.slot;
  if(!SLOTS.has(nextSlot))throw apiError('INVALID_MEAL_SLOT','Meal slot must be breakfast, lunch, dinner, or snack.',{status:400});
  let nextDisplaySlot=existing.displaySlot;
  if(p.displaySlot!==undefined){
   nextDisplaySlot=p.displaySlot==null||p.displaySlot===''?undefined:(DISPLAY_SLOTS.has(String(p.displaySlot))?String(p.displaySlot):(()=>{throw apiError('INVALID_MEAL_SLOT','Invalid displaySlot value.',{status:400});})());
  }
  let nextQuantity=existing.quantity,nextSnapshot=existing.snapshot,nextRecipeUnit=existing.recipeUnit;
  if(existing.source==='planned'){
   const hasCustomIngredients=Array.isArray(p.ingredientOverrides)||Array.isArray(p.addedIngredients);
   if(hasCustomIngredients){
    let baseSnap=existing.snapshot;
    if(existing.mealId){
     try{baseSnap=plannedMeal(s,existing.mealId).meal.snapshot;}catch{baseSnap=existing.snapshot;}
    }
    const priorAdded=(existing.snapshot?.ingredients||[]).filter(i=>i.user_added);
    const mergedBase=Array.isArray(p.addedIngredients)
     ?baseSnap
     :{...baseSnap,ingredients:[...(baseSnap.ingredients||[]),...priorAdded]};
    nextQuantity=1;
    nextSnapshot=freezeSnapshot(applyIngredientCustomization(mergedBase,p.ingredientOverrides,p.addedIngredients,{replaceAdded:Array.isArray(p.addedIngredients)}));
   }else{
    nextQuantity=p.quantity!=null?number(p.quantity,.1,10,'quantity'):existing.quantity;
    if(nextQuantity!==existing.quantity){
     const factor=nextQuantity/(Number(existing.quantity)||1);
     nextSnapshot=freezeSnapshot(rescaleSnapshotDirect(existing.snapshot,factor));
    }
   }
  }else if(existing.source==='ingredient'||existing.source==='barcode'){
   const firstIng=existing.snapshot?.ingredients?.[0];
   const isRef=existing.source==='ingredient'&&(p.unit==='reference'||(p.unit==null&&firstIng?.unit==='reference'));
   if(isRef){
    nextQuantity=p.quantity!=null?number(p.quantity,.1,20,'quantity'):existing.quantity;
   }else{
    nextQuantity=p.grams!=null?number(p.grams,1,5000,'grams'):(p.quantity!=null?number(p.quantity,1,5000,'grams'):existing.quantity);
   }
   if(nextQuantity!==existing.quantity){
    if(firstIng?.values_per_100g&&!isRef){
     const vp=firstIng.values_per_100g;
     const nextVals=Object.fromEntries(metrics.map(k=>[k,vp[k]==null?null:String(Math.round(Number(vp[k])*nextQuantity/100*100)/100)]));
     nextSnapshot=freezeSnapshot({...existing.snapshot,values:nextVals,ingredients:[{...firstIng,grams:String(nextQuantity)}]});
    }else if(firstIng?.values_per_100g&&isRef){
     const vp=firstIng.values_per_100g;
     const nextVals=Object.fromEntries(metrics.map(k=>[k,vp[k]==null?null:String(Math.round(Number(vp[k])*nextQuantity*100)/100)]));
     nextSnapshot=freezeSnapshot({...existing.snapshot,values:nextVals,ingredients:[{...firstIng,quantity:String(nextQuantity)}]});
    }else{
     const factor=nextQuantity/(Number(existing.quantity)||1);
     nextSnapshot=freezeSnapshot(rescaleSnapshotDirect(existing.snapshot,factor));
    }
   }
  }else if(existing.source==='recipe'){
   const rec=(s.customRecipes||[]).find(r=>r.id===existing.recipeId)||null;
   if(p.grams!=null&&p.grams!==''){
    const prevTotalGrams=(existing.recipeUnit==='grams'?Number(existing.quantity):(existing.recipeTotalGrams?(Number(existing.recipeTotalGrams)/Math.max(0.5,Number(existing.recipeServings||1)))*Number(existing.quantity||1):0))||((existing.snapshot?.ingredients||[]).reduce((sum,i)=>sum+Number(i.grams||0),0)||Number(existing.quantity||100));
    nextQuantity=number(p.grams,1,5000,'grams');
    nextRecipeUnit='grams';
    if(rec){
     const ratio=nextQuantity/(Number(rec.totalGrams)||100);
     const vals=Object.fromEntries(metrics.map(k=>[k,rec.totals?.[k]==null?null:String(Math.round(Number(rec.totals[k])*ratio*100)/100)]));
     nextSnapshot=freezeSnapshot({...existing.snapshot,values:vals,ingredients:(rec.ingredients||[]).map(ing=>({...ing,grams:String(Math.round(Number(ing.grams)*ratio*10)/10)}))});
    }else{
     nextSnapshot=freezeSnapshot(rescaleSnapshotDirect(existing.snapshot,nextQuantity/(prevTotalGrams||1)));
    }
   }else if(p.servings!=null||p.quantity!=null){
    nextQuantity=number(p.servings??p.quantity,.1,20,'quantity');
    nextRecipeUnit='servings';
    if(rec){
     const ratio=nextQuantity/(Number(rec.servings)||1);
     const vals=Object.fromEntries(metrics.map(k=>[k,rec.totals?.[k]==null?null:String(Math.round(Number(rec.totals[k])*ratio*100)/100)]));
     nextSnapshot=freezeSnapshot({...existing.snapshot,values:vals,ingredients:(rec.ingredients||[]).map(ing=>({...ing,grams:String(Math.round(Number(ing.grams)*ratio*10)/10)}))});
    }else{
     const baseTotalG=existing.recipeTotalGrams||((existing.snapshot?.ingredients||[]).reduce((sum,i)=>sum+Number(i.grams||0),0)||(Number(existing.quantity)||100));
     const baseServ=existing.recipeServings||1;
     const prevServings=existing.recipeUnit==='grams'?(Number(existing.quantity)/Math.max(1,baseTotalG))*baseServ:(Number(existing.quantity)||1);
     nextSnapshot=freezeSnapshot(rescaleSnapshotDirect(existing.snapshot,nextQuantity/Math.max(0.01,prevServings)));
    }
   }
  }else{
   const nextName=p.name!=null?String(p.name).trim():existing.snapshot?.name||'';
   if(!nextName||nextName.length>120)throw apiError('INVALID_MEAL_NAME','Manual meal name must be non-empty and at most 120 characters.',{status:400});
   const prevVals=existing.snapshot?.values||{};
   const nextVals=Object.fromEntries(metrics.map(k=>{
    if(p[k]!==undefined)return [k,p[k]==null||p[k]===''?null:String(number(p[k],0,k==='energy'?10000:k==='sodium'?50000:2000,k))];
    return [k,prevVals[k]??null];
   }));
   if(nextVals.energy==null||Number(nextVals.energy)<=0)throw apiError('MANUAL_MEAL_ENERGY_REQUIRED','Positive actual energy (kcal > 0) is required for manual food entries.',{status:400});
   nextSnapshot=freezeSnapshot({...existing.snapshot,name:nextName,values:nextVals});
  }
  const updatedEntry={...existing,slot:nextSlot,quantity:nextQuantity,...(nextRecipeUnit?{recipeUnit:nextRecipeUnit}:{}),snapshot:nextSnapshot,updatedAt:isoNow()};
  if(nextDisplaySlot!==undefined)updatedEntry.displaySlot=nextDisplaySlot;else delete updatedEntry.displaySlot;
  s.foodEntries[idx]=updatedEntry;
  refreshDay(s,existing.date);
  Object.assign(s.foodLogs.find(d=>d.date===existing.date),{complete:false,confirmedAt:null,completionPolicy:1});
 }else if(action==='food_delete'){
  const entry=s.foodEntries.find(e=>e.id===p.id);if(!entry)throw apiError('FOOD_ENTRY_NOT_FOUND','Food log entry not found.',{status:404});s.foodEntries=s.foodEntries.filter(e=>e.id!==p.id);refreshDay(s,entry.date);
  Object.assign(s.foodLogs.find(d=>d.date===entry.date),{complete:false,confirmedAt:null,completionPolicy:1});
 }else if(action==='food_complete'){
  const date=dateForLog(p.date,tz);if(typeof p.complete!=='boolean')throw apiError('FOOD_COMPLETE_FLAG_REQUIRED','Boolean complete field is required.',{status:400});
  if(!s.foodEntries.some(e=>e.date===date))throw apiError('FOOD_LOG_REQUIRED_BEFORE_COMPLETE','Log at least one meal before closing the day.',{status:400});
  refreshDay(s,date);Object.assign(s.foodLogs.find(d=>d.date===date),{complete:p.complete,completionPolicy:1,confirmedAt:p.complete?isoNow():null});
 }else throw apiError('INVALID_FOOD_ACTION','Unknown food command action.',{status:400});
 return s;
}
export function mealAlternatives(s,mealId,limit=6,templateFilter=null){
 const {plan,day,meal}=plannedMeal(s,mealId);
 const raw=alternatives(meal,s.preferences,library,limit,s.profile,a=>{
  try{const snapshots=day.meals.map(m=>m.id===mealId?a.snapshot:m.snapshot);assertDietDay(snapshots,s.preferences.diet,day.targets||plan.targets,s.profile);return !nutritionQualityIssues(sumSnapshots(snapshots),day.targets||plan.targets).length;}catch{return false;}
 },templateFilter);
 return raw.map(a=>{
  if(!a?.snapshot)return a;
  const enrichedIngs=enrichMealIngredientsForRead(a.snapshot.ingredients,library);
  const resolvedNameEn=a.snapshot.name_en||buildNaturalMealTitleEn(enrichedIngs,library)||null;
  return {...a,snapshot:{...a.snapshot,...(resolvedNameEn?{name_en:resolvedNameEn}:{}),ingredients:enrichedIngs}};
 });
}
export function migratePlanGroceryChecks(s,fromPlanId,toPlanId,fallbackTimestamp){
 if(!s?.groceryChecks||!fromPlanId||!toPlanId)return;
 const prefix=fromPlanId+':';
 for(const [k,v] of Object.entries(s.groceryChecks)){
  if(k.startsWith(prefix)&&v?.checked){
   const canonKey=canonicalGroceryKey(k.slice(prefix.length));
   if(!canonKey)continue;
   s.groceryChecks[`${toPlanId}:${canonKey}`]={planId:toPlanId,ingredientKey:canonKey,checked:true,updatedAt:v.updatedAt||fallbackTimestamp};
  }
 }
}
export function replaceMeal(s,p){
 const tz=s?.profile?.timezone||clockTimeZone();
 const {plan,day,meal}=plannedMeal(s,p.mealId);
 if(day.date<localDate(clockNow(),tz))throw apiError('PAST_DAY_PLAN_IMMUTABLE','Past plan days cannot be modified.',{status:400});
 if((s.foodEntries||[]).some(e=>e.mealId===meal.id))throw apiError('MEAL_ALREADY_CONSUMED','Cannot replace a meal that has already been logged as consumed.',{status:400});
 const targetTemplate=p.templateId||p.alternativeId;
 // Validate the target template directly against the full eligible alternative pool without fitting unrelated templates.
 const alternative=targetTemplate?mealAlternatives(s,p.mealId,1,t=>t.id===targetTemplate)[0]:null;if(!alternative)throw apiError('MEAL_ALTERNATIVE_UNAVAILABLE','Selected meal alternative is no longer valid under your current constraints.',{status:400});
 const next=structuredClone(plan);next.id='plan-'+crypto.randomUUID();next.parent_id=plan.id;next.created_at=isoNow();next.changeReason='Meal replaced by user selection';
 const updated=next.days.find(d=>d.date===day.date);const updatedMeal=updated.meals.find(m=>m.id===meal.id);updatedMeal.snapshot={...alternative.snapshot,user_modified:true};updatedMeal.userModified=true;updated.userModified=true;if(p.fromPantry===true)updatedMeal.fromPantry=true;
 updated.summary=sumSnapshots(updated.meals.map(m=>m.snapshot));next.warnings=next.days.flatMap(d=>{const messages=assessDay(d.summary,d.targets||next.targets,{userModified:Boolean(d.userModified),diet:s.preferences?.diet||next.preferences?.diet,conditions:d.targets?.medical_conditions||s.profile?.diseases});return messages.length?[{date:d.date,messages}]:[];});
 migratePlanGroceryChecks(s,plan.id,next.id,next.created_at);
  s.plans.push(next);s.active_plan_id=next.id;return s;
}
function resolveMealComponentAlternatives(s,mealId,componentKey,limit=12){
 const cleanKey=typeof componentKey==='string'?componentKey.trim():'';
 if(!cleanKey)throw apiError('VALIDATION_ERROR','componentKey is required.',{status:400,fieldErrors:[{field:'componentKey',code:'VALIDATION_ERROR',message:'componentKey is required.'}]});
 const {plan,day,meal}=plannedMeal(s,mealId);
 const target=(meal.snapshot?.ingredients||[]).find(i=>i.key===cleanKey||i.food_id===cleanKey);
 if(!target)throw apiError('COMPONENT_SWAP_UNAVAILABLE','Selected ingredient swap is unavailable or incompatible with your meal or dietary constraints.',{status:400,params:{fromKey:cleanKey,toKey:''}});
 const oldEnergy=Number(meal.snapshot?.values?.energy||0);
 let baselineDayValid=true;
 try{
  assertDietDay(day.meals.map(m=>m.snapshot),s.preferences.diet,day.targets||plan.targets,s.profile);
 }catch{
  baselineDayValid=false;
 }
 const candidates=computeMealComponentAlternatives({
  meal,
  componentKey:target.key,
  preferences:s.preferences,
  lib:library,
  profile:s.profile,
  ingredientAllowedFn:ingredientAllowed,
  snapshotBuilderFn:snapshotTemplate,
  validateDayFn:nextSnapshot=>{
   try{
    if(baselineDayValid){
     const snapshots=day.meals.map(m=>m.id===mealId?nextSnapshot:m.snapshot);
     assertDietDay(snapshots,s.preferences.diet,day.targets||plan.targets,s.profile);
    }else{
     assertDietDay([nextSnapshot],s.preferences.diet,null,s.profile);
    }
    const nextEnergy=Number(nextSnapshot.values?.energy||0);
    if(oldEnergy>0&&Math.abs(nextEnergy-oldEnergy)>Math.max(220,oldEnergy*0.4))return false;
    return true;
   }catch{
    return false;
   }
  },
  limit
 });
 return {plan,day,meal,target,candidates};
}
export function mealComponentAlternatives(s,mealId,componentKey,limit=12){
 const {day,meal,target,candidates}=resolveMealComponentAlternatives(s,mealId,componentKey,limit);
 const libIng=library.ingredients[target.key];
 const removalCheck=evaluateComponentRemoval({
  meal,
  componentKey:target.key,
  day,
  profile:s.profile||null,
  minDayEnergyFloor:s.profile?minSafeEnergyFloor(s.profile):null,
  lib:library
 });
 return {
  mealId:meal.id,
  slot:meal.slot,
  fromKey:target.key,
  fromNameAr:sanitizeFoodDisplayName(target.name||libIng?.label||target.key,target.key),
  fromNameEn:sanitizeFoodDisplayNameEn(target.name_en||libIng?.source_name||target.key,target.key),
  componentRole:target.component_role||libIng?.role||'dish',
  freeUnlimited:true,
  removable:removalCheck.allowed,
  removalBlockedReason:removalCheck.reasonCode,
  removalEnergyDelta:removalCheck.allowed?removalCheck.energyDelta:null,
  items:candidates.map(({snapshot,...pub})=>pub)
 };
}
export function replaceMealComponent(s,p){
 const tz=s?.profile?.timezone||clockTimeZone();
 const mealId=typeof p?.mealId==='string'?p.mealId.trim():'';
 const fromKey=typeof p?.fromKey==='string'?p.fromKey.trim():(typeof p?.componentKey==='string'?p.componentKey.trim():'');
 const toKey=typeof p?.toKey==='string'?p.toKey.trim():(typeof p?.alternativeKey==='string'?p.alternativeKey.trim():'');
 if(!mealId||!fromKey||!toKey){
  throw apiError('COMPONENT_SWAP_UNAVAILABLE','Selected ingredient swap is unavailable or incompatible with your meal or dietary constraints.',{status:400,params:{fromKey,toKey}});
 }
 const {plan,day,meal,candidates}=resolveMealComponentAlternatives(s,mealId,fromKey,50);
 if(day.date<localDate(clockNow(),tz))throw apiError('PAST_DAY_PLAN_IMMUTABLE','Past plan days cannot be modified.',{status:400});
 if((s.foodEntries||[]).some(e=>e.mealId===meal.id))throw apiError('MEAL_ALREADY_CONSUMED','Cannot replace a meal that has already been logged as consumed.',{status:400});
 const alternative=candidates.find(c=>c.toKey===toKey);
 if(!alternative)throw apiError('COMPONENT_SWAP_UNAVAILABLE','Selected ingredient swap is unavailable or incompatible with your meal or dietary constraints.',{status:400,params:{fromKey,toKey}});
 const next=structuredClone(plan);
 next.id='plan-'+crypto.randomUUID();
 next.parent_id=plan.id;
 next.created_at=isoNow();
 next.changeReason='Meal component swapped by user selection';
 const updated=next.days.find(d=>d.date===day.date);
 const updatedMeal=updated.meals.find(m=>m.id===meal.id);
 updatedMeal.snapshot={...alternative.snapshot,user_modified:true};
 updatedMeal.userModified=true;
 updated.userModified=true;
 updated.summary=sumSnapshots(updated.meals.map(m=>m.snapshot));
 next.warnings=next.days.flatMap(d=>{const messages=assessDay(d.summary,d.targets||next.targets,{userModified:Boolean(d.userModified),diet:s.preferences?.diet||next.preferences?.diet,conditions:d.targets?.medical_conditions||s.profile?.diseases});return messages.length?[{date:d.date,messages}]:[];});
 migratePlanGroceryChecks(s,plan.id,next.id,next.created_at);
 s.plans.push(next);s.active_plan_id=next.id;return s;
}
export function removeMealComponent(s,p){
 const tz=s?.profile?.timezone||clockTimeZone();
 const mealId=typeof p?.mealId==='string'?p.mealId.trim():'';
 const componentKey=typeof p?.componentKey==='string'?p.componentKey.trim():(typeof p?.fromKey==='string'?p.fromKey.trim():(typeof p?.key==='string'?p.key.trim():''));
 if(!mealId||!componentKey){
  throw apiError('COMPONENT_REMOVAL_UNAVAILABLE','This ingredient cannot be removed without breaking your meal balance or minimum nutrition targets.',{status:400,params:{ingredientKey:componentKey,reasonCode:'INVALID_REQUEST'}});
 }
 const {plan,day,meal}=plannedMeal(s,mealId);
 if(day.date<localDate(clockNow(),tz))throw apiError('PAST_DAY_PLAN_IMMUTABLE','Past plan days cannot be modified.',{status:400});
 if((s.foodEntries||[]).some(e=>e.mealId===meal.id))throw apiError('MEAL_ALREADY_CONSUMED','Cannot modify a meal that has already been logged as consumed.',{status:400});
 const check=evaluateComponentRemoval({
  meal,
  componentKey,
  day,
  profile:s.profile||null,
  minDayEnergyFloor:s.profile?minSafeEnergyFloor(s.profile):null,
  lib:library,
  snapshotBuilderFn:snapshotTemplate
 });
 if(!check.allowed||!check.nextSnapshot){
  throw apiError('COMPONENT_REMOVAL_UNAVAILABLE','This ingredient cannot be removed without breaking your meal balance or minimum nutrition targets.',{status:400,params:{ingredientKey:componentKey,reasonCode:check.reasonCode||'BLOCKED'}});
 }
 const next=structuredClone(plan);
 next.id='plan-'+crypto.randomUUID();
 next.parent_id=plan.id;
 next.created_at=isoNow();
 next.changeReason='Meal component removed by user selection';
 const updated=next.days.find(d=>d.date===day.date);
 const updatedMeal=updated.meals.find(m=>m.id===meal.id);
 updatedMeal.snapshot={...check.nextSnapshot,user_modified:true};
 updatedMeal.userModified=true;
 updated.userModified=true;
 updated.summary=sumSnapshots(updated.meals.map(m=>m.snapshot));
 next.warnings=next.days.flatMap(d=>{const messages=assessDay(d.summary,d.targets||next.targets,{userModified:Boolean(d.userModified),diet:s.preferences?.diet||next.preferences?.diet,conditions:d.targets?.medical_conditions||s.profile?.diseases});return messages.length?[{date:d.date,messages}]:[];});
 migratePlanGroceryChecks(s,plan.id,next.id,next.created_at);
 s.plans.push(next);s.active_plan_id=next.id;return s;
}
