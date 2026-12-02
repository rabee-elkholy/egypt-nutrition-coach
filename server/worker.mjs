import {present,presentBootstrap,presentReceipt} from './presentation.mjs';
import {requestJson,cursor,paginateDateCollection,wantsMinimalResponse} from './http.mjs';
import {coachingInbox,reconcileCoaching} from '../coaching-journey.mjs';
import {clockNow,isoNow} from './clock.mjs';

import {command,review,evaluateEligibility,progressSummary,previewPlan,dailyWaterTarget} from './coaching.mjs';
import {catalog,exerciseAlternatives,regionForMuscle,workoutSafetyIssues} from './workouts.mjs';
import {enrichExercise,matchesExerciseQuery,enrichMuscleCatalog,computeWorkoutPrs} from './workouts-insights.mjs';
import {enrichWorkoutPlan,composeActiveRecoverySession} from './workout-sessions-composer.mjs';
import {accountRecovery} from './recovery.mjs';
import {splitReview} from '../split-review.mjs';
import {getPantryCatalog,getPantryAlternatives,getPlanGroceryList,lookupBarcode,submitBarcode,getFastingState} from './nutrition-tools.mjs';
import {listCustomRecipes,listCardioLogs,computeCycleState} from './wellness-tools.mjs';
import {computeProgressAnalytics,computeWeeklyWrapped,buildWidgetSnapshot,computeStreakAndEngagement} from './progress-analytics.mjs';
import {authenticateSocialOAuth,linkOAuthProvider,unlinkOAuthProvider,listLinkedProviders,revokeAppleTokenOnDelete} from './oauth.mjs';
import {handleSignedMediaRequest,signAvatarUrlIfNeeded,uploadProfileAvatar,deleteProfileAvatar,createProgressPhotoUploadUrl,confirmProgressPhoto,listProgressPhotos,deleteProgressPhoto,exportSignedMediaRefs,collectUserMediaKeys,purgeMediaKeys} from './media.mjs';
import {resolveEntitlements,requireProOrConsumeQuota,checkProOrQuotaAvailable,incrementQuotaUsage,getSubscriptionOfferings,verifyStoreSubscription,restoreStoreSubscriptions,handleStoreWebhook,isoWeekKeyForDate,recordTrialTombstones,applyDevSandboxEntitlement} from './subscriptions.mjs';
import {registerPushToken,deletePushToken,deleteAllPushTokens} from './push.mjs';
import {getDiningOutOptions,applyDiningOutLog} from './dining-out.mjs';
import {computeProImpactLedger,recordRetentionIntent,buildClinicalSummaryReport} from './retention.mjs';
import {syncAndEvaluateBadges,acknowledgeBadges} from './badges.mjs';
import {listPublicChallenges,joinPublicChallenge,getPublicChallengeProgress,createFriendChallenge,joinFriendChallenge,listFriendChallenges,getFriendChallengeDetail,cheerFriendChallenge,leaveFriendChallenge,blockFriendChallengeUser,createPrivateCircle,joinPrivateCircle,listPrivateCircles,getPrivateCircleFeed,cheerPrivateCircle,leavePrivateCircle,blockPrivateCircleUser,resolveActiveChallengeForWidget,getOrCreateReferralCode,redeemReferralCode} from './social-challenges.mjs';
import {createTodaySessionOverride,computeMuscleRecoveryHeatmap} from './workouts-adaptive-sessions.mjs';
import {validateCustomWorkoutPlan} from './custom-workout-builder.mjs';
import {buildCustomHybridMealPlan} from './custom-meal-builder.mjs';
import {parseMealCapture,consultSpecialistTeam,listConsultationHistory} from './specialist-care.mjs';
import {analyzeProgressPhotoDiff,listPhotoAnalyses,deletePhotoAnalysis} from './photo-analysis.mjs';

import {loadAccount,saveAccount,deriveSyncDeltas,canonicalCommandDigest,exportFullAccountData,deleteFullAccountData,backfillAccountToNormalizedTables,sha256Hex} from './store.mjs';
import {mealAlternatives,mealComponentAlternatives,dayTotals,enrichNutritionPlan,enrichDiaryEntryForRead} from './food.mjs';
import {searchFoodCatalog,getFoodCatalogItem,getFoodCatalogManifest,calculatePreparedBeverageOrRecipe} from './food-catalog.mjs';
import {authenticateRequest,checkRateLimit} from './auth.mjs';
import {refreshUserSession,logoutUserSession,revokeRefreshTokensForSession} from './native-auth.mjs';
import {formatSuccessBody,formatErrorBody,createApiError,logEvent} from './logger.mjs';
import {personalBrief} from '../personal-brief.mjs';
import {evaluateProactiveSpecialistNote} from '../proactive-notes.mjs';
import {localDate,dateOffset,integer,validDate,SUPPORTED_REGIONS,countryToRegion} from '../coaching-shared.mjs';

const hasPushConfigured=env=>Boolean(env?.FCM_SERVICE_ACCOUNT_JSON||(env?.APNS_KEY_ID&&env?.APNS_TEAM_ID&&env?.APNS_PRIVATE_KEY&&env?.APNS_BUNDLE_ID));

const SECURITY_HEADERS={
 'Cache-Control':'no-store',
 'X-Content-Type-Options':'nosniff',
 'X-Frame-Options':'DENY',
 'Referrer-Policy':'no-referrer'
};

const rawJson=(payload,status=200,headers={},requestId=null)=>Response.json(payload,{
 status,
 headers:{
  ...SECURITY_HEADERS,
  ...(requestId?{'X-Request-Id':requestId}:{}),
  ...headers
 }
});

const json=(data,status=200,headers={},requestId=null,metaExtra={})=>rawJson(
 formatSuccessBody(data,requestId,metaExtra),
 status,
 headers,
 requestId
);

const errorJson=(message,status=400,requestId=null,options={},headers={})=>rawJson(
 formatErrorBody(message,status,requestId,options),
 status,
 headers,
 requestId
);

function compareSemver(a,b){
 const pa=String(a||'0.0.0').split('.').map(n=>Number(n)||0);
 const pb=String(b||'0.0.0').split('.').map(n=>Number(n)||0);
 for(let i=0;i<3;i++){if(pa[i]!==pb[i])return pa[i]-pb[i];}
 return 0;
}

async function listUserConsents(db,userId){
 try{
  const rows=await db.prepare('SELECT consent_type,version,accepted,at FROM coaching_account_consents WHERE user_id=? ORDER BY consent_type').bind(userId).all();
  return (rows?.results||[]).map(r=>({consentType:r.consent_type,version:r.version,accepted:Boolean(r.accepted),at:r.at,recordedAt:r.at}));
 }catch(e){
  if(/no such table/i.test(e?.message||''))return [];
  throw e;
 }
}

async function isHealthConsentWithdrawn(db,userId){
 try{
  const row=await db.prepare("SELECT accepted FROM coaching_account_consents WHERE user_id=? AND consent_type='health_data_processing'").bind(userId).first();
  return row!=null&&Number(row.accepted)===0;
 }catch(e){
  if(/no such table/i.test(e?.message||''))return false;
  throw e;
 }
}

async function checkEndpointIdempotency(db,user,reqKey,digest,reqId,statusCode=200){
 if(reqKey==null)return null;
 const trimmed=String(reqKey).trim();
 if(!trimmed||trimmed.length>100)return errorJson('Idempotency-Key header (1..100 characters) is required when provided.',400,reqId,{code:'IDEMPOTENCY_KEY_REQUIRED'});
 const prior=await db.prepare('SELECT digest,response FROM coaching_requests WHERE user_id=? AND request_key=?').bind(user,trimmed).first();
 if(!prior)return null;
 if(prior.digest!==digest)return errorJson('Idempotency-Key was already used with a different request payload.',409,reqId,{code:'IDEMPOTENCY_KEY_REUSED_MISMATCH'});
 return json({...JSON.parse(prior.response),replayed:true},statusCode,{'Idempotency-Replayed':'true'},reqId);
}

async function hydrateAuthPayloadAvatar(payload,origin,env){
 if(!payload?.user?.avatarUrl||!payload?.user?.userId)return payload;
 const signed=await signAvatarUrlIfNeeded(origin,payload.user.avatarUrl,payload.user.userId,env);
 return {...payload,user:{...payload.user,avatarUrl:signed}};
}

const HEALTH_CONSENT_GATED_ACTIONS=new Set(['generate','review','adaptation','renew_plan','comeback_restart','cycle_settings','cycle_log','cycle_gentle_session','post_feast_rebalance','save_custom_workout_plan','commit_custom_meal_plan']);
const AUTO_REVIEW_ACTIONS=new Set(['recovery','weight','food','food_entry','food_entry_batch','food_entry_update','food_complete','food_delete','copy_meal','dining_out_log','session','session_delete','workout','workout_delete','coaching_feedback','renew_plan','comeback_restart','timezone','confirm_health','confirm_schedule']);
const PRESERVE_ADAPTATIONS_ACTIONS=new Set(['water','steps','activity','notification_preferences','voice_coaching_preferences','workout_ui_mode','profile_update','food_favorite','grocery_toggle','grocery_batch_toggle','fasting_log','ramadan_mode','seasonal_flex','cycle_gentle_session','body_measurement','streak_freeze','recipe_save','recipe_delete','cardio_log','cardio_delete','cycle_settings','cycle_log','ad_hoc_exercise','post_feast_rebalance','open_workout_session']);
const REBASE_ADAPTATIONS_ACTIONS=new Set([...PRESERVE_ADAPTATIONS_ACTIONS,'coaching_ack','coaching_decision','coaching_outcome']);
const MAX_BATCH_COMMANDS=25;
const MAX_BATCH_BYTES=262144;
const MAX_SINGLE_COMMAND_BYTES=40000;

async function executeCommandStep(env,user,currentState,action,payload,currDate,healthConsentWithdrawn,pendingQuotas=null){
 if(HEALTH_CONSENT_GATED_ACTIONS.has(action)&&healthConsentWithdrawn){
  throw createApiError('Active health_data_processing consent is required to generate plans or compute coaching reviews.',403,{code:'HEALTH_CONSENT_REQUIRED'});
 }
 if(action==='streak_freeze'&&currentState.profile){
  const {streakSummary}=computeStreakAndEngagement(currentState,clockNow());
  const targetDate=payload?.date||currDate;
  const targetMs=Date.parse(targetDate+'T12:00:00Z');
  if(Number.isFinite(targetMs)&&(streakSummary.autoAppliedFreezes||[]).some(d=>Math.abs(Date.parse(d+'T12:00:00Z')-targetMs)<7*86400000)){
   throw createApiError('Weekly streak freeze allowance has already been used.',409,{code:'STREAK_FREEZE_UNAVAILABLE'});
  }
 }
 const next=command(structuredClone(currentState),action,payload);

 // Server-side Free Quota & Pro Entitlement Enforcement AFTER domain validation succeeds
 // so invalid/rejected or uncommitted commands never burn a Free user's quota (safety actions are ALWAYS 100% Free!)
 if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
  const stageQuota=async opts=>{
   if(!pendingQuotas){
    await requireProOrConsumeQuota(env.DB,currentState,user,opts,env);
    return;
   }
   const alreadyStaged=opts.quotaKey?pendingQuotas.filter(q=>q.quotaKey===opts.quotaKey&&q.windowKey===opts.windowKey).length:0;
   const effectiveLimit=opts.freeLimit!=null?Math.max(0,opts.freeLimit-alreadyStaged):0;
   const check=await checkProOrQuotaAvailable(env.DB,currentState,user,{...opts,freeLimit:effectiveLimit},env);
   if(check.needsConsume&&opts.quotaKey)pendingQuotas.push({quotaKey:opts.quotaKey,windowKey:opts.windowKey});
  };
  const weekKey=isoWeekKeyForDate(currDate);
  const monthKey=currDate.slice(0,7);
  if(action==='replace_meal'){
   await stageQuota({feature:'unlimited_meal_swaps',quotaKey:'meal_swap',windowKey:currDate,freeLimit:2});
  }else if(action==='replace_exercise'){
   const isSafetySwap=workoutSafetyIssues(currentState).some(x=>x.dayIndex===Number(payload?.dayIndex)&&x.exerciseId===payload?.exerciseId);
   if(!isSafetySwap){
    await stageQuota({feature:'unlimited_exercise_swaps',quotaKey:'exercise_swap',windowKey:weekKey,freeLimit:1});
   }
  }else if(action==='renew_plan'&&payload?.earlyRenew===true){
   await stageQuota({feature:'unlimited_plan_renewals'});
  }else if(action==='recipe_save'){
   const existingIds=new Set((currentState.customRecipes||[]).map(r=>r.id));
   const reqRecipeId=payload?.id!=null?String(payload.id).trim():'';
   const isUpdate=Boolean(reqRecipeId&&existingIds.has(reqRecipeId));
   if(!isUpdate&&(currentState.customRecipes||[]).length>=3){
    await stageQuota({feature:'custom_recipes_unlimited'});
   }
  }else if(action==='seasonal_flex'&&payload?.enabled===true){
   await stageQuota({feature:'seasonal_flex'});
  }else if(action==='cycle_gentle_session'&&payload?.enabled===true){
   await stageQuota({feature:'cycle_gentle_session'});
  }else if(action==='streak_freeze'){
   await stageQuota({feature:'weekly_streak_freeze',quotaKey:'streak_freeze',windowKey:monthKey,freeLimit:1});
  }else if(action==='save_custom_workout_plan'&&Array.isArray(payload?.days)&&payload.days.length>1){
   await stageQuota({feature:'custom_workout_plan_builder'});
  }else if(action==='commit_custom_meal_plan'){
   const totalRoutineCombos=Object.values(payload?.slots||{}).reduce((n,arr)=>n+(Array.isArray(arr)?arr.length:0),0);
   if(totalRoutineCombos>1){
    await stageQuota({feature:'custom_meal_plan_builder'});
   }
  }else if(action==='adaptation'&&payload?.accept===true){
   const targetAdapt=(currentState.adaptations||[]).find(a=>a.id===payload?.id&&a.status==='pending');
   if(targetAdapt&&['calories','weekly_volume','maintenance'].includes(targetAdapt.kind)){
    await stageQuota({feature:'adaptive_calorie_volume'});
   }
  }else if(action==='post_feast_rebalance'&&payload?.mode==='gentle_spread'){
   await stageQuota({feature:'gentle_spread_rebalance'});
  }else if(action==='dining_out_log'&&payload?.rebalanceRestOfDay===true){
   await stageQuota({feature:'dining_out_concierge'});
  }else if(action==='profile_update'&&payload?.batchPrepMode===true){
   await stageQuota({feature:'batch_prep_mode'});
  }
 }

 if(AUTO_REVIEW_ACTIONS.has(action)){
  review(next);
  if(next.lastReview)next.lastReview.auto=true;
 }
 if(action==='review'||action==='coaching_feedback'){
  next.lastWeeklyCheckinAt=next.lastReview?.at||isoNow();
 }
 reconcileCoaching(next,clockNow());
 if(PRESERVE_ADAPTATIONS_ACTIONS.has(action))next.adaptations=structuredClone(currentState.adaptations);
 if(REBASE_ADAPTATIONS_ACTIONS.has(action))for(const a of next.adaptations)if(a.status==='pending'&&a.baseRevision===currentState.revision)a.baseRevision=currentState.revision+1;
 next.revision=currentState.revision+1;
 return next;
}

export default {async fetch(request,env){
 const url=new URL(request.url);
 const reqId=request.headers.get('X-Request-Id')||crypto.randomUUID();
 if(!url.pathname.startsWith('/v1/'))return errorJson('API endpoint not found.',404,reqId,{code:'ROUTE_NOT_FOUND'});

 if(request.method==='OPTIONS'){
  const origin=request.headers.get('Origin')||url.origin;
  return new Response(null,{status:204,headers:{...SECURITY_HEADERS,'X-Request-Id':reqId,'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization, Idempotency-Key, Prefer, If-None-Match, X-Request-Id, X-Client-Device-Id, X-Client-Platform, X-Client-Version, X-Webhook-Secret'}});
 }

 if(url.pathname==='/v1/health'&&request.method!=='GET')return errorJson('Only GET is allowed for /v1/health.',405,reqId,{code:'METHOD_NOT_ALLOWED',params:{allowedMethod:'GET'}},{Allow:'GET'});
 if(url.pathname==='/v1/health'){
  if(env?.DB){
   try{await env.DB.prepare('SELECT 1').first();}
   catch{return errorJson('Database binding is temporarily unavailable.',503,reqId,{code:'DATABASE_UNAVAILABLE',retryable:true});}
  }
  return json({status:'ok',apiVersion:'1',engineVersion:'0.14.0',requestId:reqId},200,{},reqId);
 }

 if(url.pathname==='/v1/capabilities'&&request.method==='GET'){
  const maintenanceActive=env?.MAINTENANCE_MODE==='true';
  const maintenanceMessage=maintenanceActive?(env?.MAINTENANCE_MESSAGE||'Scheduled maintenance in progress.'):null;
  const minAndroid=env?.MIN_ANDROID_VERSION||'1.0.0';
  const minIos=env?.MIN_IOS_VERSION||'1.0.0';
  const latestAndroid=env?.LATEST_ANDROID_VERSION||minAndroid;
  const latestIos=env?.LATEST_IOS_VERSION||minIos;
  const rawCountry=String(request.cf?.country||request.headers.get('CF-IPCountry')||'').trim().toUpperCase();
  const detectedCountry=/^[A-Z]{2}$/.test(rawCountry)&&rawCountry!=='XX'&&rawCountry!=='T1'?rawCountry:null;
  return json({
   apiVersion:'1',
   schemaVersion:3,
   engineVersion:'0.14.0',
   coachingCodesVersion:'1.0.0',
   catalogVersion:catalog.manifest.version,
   foodCatalogVersion:getFoodCatalogManifest().version,
   serverTime:isoNow(),
   requestId:reqId,
   minAndroidVersion:minAndroid,
   minIosVersion:minIos,
   latestAndroidVersion:latestAndroid,
   latestIosVersion:latestIos,
   maintenanceMessage,
   minSupportedVersion:{android:minAndroid,ios:minIos},
   maintenanceMode:{active:maintenanceActive,message:maintenanceMessage},
   devEntitlementSandboxEnabled:env?.ALLOW_DEV_ENTITLEMENT_SANDBOX==='true',
   auth:{provider:'cloudflare_d1_native_and_oidc',configured:Boolean(env?.AUTH_JWT_SECRET)},
   features:[
    'adaptive_nutrition','adaptive_workouts','recovery_readiness','eligibility_screening',
    'progress_summary','kmm_bootstrap','delta_receipts','offline_sync','arabic_food_catalog',
    'multi_timezone','account_export_delete','coaching_agreements','coaching_feedback',
    'automatic_evidence_review','native_cloudflare_auth','social_oauth','pantry_finder',
    'grocery_list','barcode_lookup','ramadan_fasting','body_measurements','progress_photos_r2',
    'store_subscriptions','push_notifications','widgets_snapshot','english_canonical_coaching_codes',
    'custom_recipes','cardio_tracking','cycle_awareness','seasonal_flex',
    'meal_capture','specialist_consultation','dining_out_concierge','batch_prep_mode',
    'post_feast_rebalance','pro_impact','retention_pause','clinical_summary_pdf',
    'public_challenges','friend_challenges','private_circles','badges_vault_24',
    'referrals','travel_session_override','open_workout_session','muscle_heatmap',
    'visual_photo_diff','command_batch','client_generated_ids',
    'anatomy_2d_explorer','custom_workout_plan_builder','custom_meal_plan_builder','catalog_bundle_metadata',
    'movekit_voice_coaching_cues','active_recovery_composer','direct_indirect_volume','modular_component_swaps'
   ],
   deferredFeatures:[],
   catalogBundle:{
    catalogVersion:catalog.manifest.version,
    foodCatalogVersion:getFoodCatalogManifest().version,
    sqliteBundleUrl:env?.CATALOG_SQLITE_BUNDLE_URL||null,
    sha256:env?.CATALOG_SQLITE_BUNDLE_SHA256||null,
    sizeBytes:env?.CATALOG_SQLITE_BUNDLE_SIZE_BYTES?Number(env.CATALOG_SQLITE_BUNDLE_SIZE_BYTES):null
   },
   supportedRegions:[...SUPPORTED_REGIONS],
   detectedGeo:{
    countryCode:detectedCountry,
    region:detectedCountry?countryToRegion(detectedCountry):null,
    source:detectedCountry?'cloudflare_edge_ip':'unknown'
   }
  },200,{},reqId);
 }

 // Client version & maintenance gates (except health/capabilities/webhooks/signed media)
 const isWebhook=url.pathname==='/v1/webhooks/apple'||url.pathname==='/v1/webhooks/google-play';
 const isSignedMedia=url.pathname.startsWith('/v1/media/signed/');
 if(!isWebhook&&!isSignedMedia){
  if(env?.MAINTENANCE_MODE==='true')return errorJson('Service is temporarily in maintenance mode; offline logging remains active.',503,reqId,{code:'MAINTENANCE_MODE',retryable:true});
  const clientPlatform=(request.headers.get('X-Client-Platform')||'').toLowerCase();
  const clientVersion=request.headers.get('X-Client-Version');
  if(clientVersion&&(clientPlatform==='android'||clientPlatform==='ios')){
   const minVer=clientPlatform==='android'?env?.MIN_ANDROID_VERSION:env?.MIN_IOS_VERSION;
   if(minVer&&compareSemver(clientVersion,minVer)<0){
    return errorJson('Please update CuraFit to the latest version to continue syncing.',426,reqId,{code:'CLIENT_UPDATE_REQUIRED',params:{minVersion:minVer}});
   }
  }
 }

 try{
  // Signed R2 media proxy (HMAC-verified, no Bearer needed)
  if(isSignedMedia){
   const token=decodeURIComponent(url.pathname.slice('/v1/media/signed/'.length));
   return await handleSignedMediaRequest(request,env,token);
  }

  // Public Store Webhooks (Apple App Store Server Notifications & Google Play RTDN)
  if(isWebhook){
   if(request.method!=='POST')return errorJson('Only POST is allowed for this endpoint.',405,reqId,{code:'METHOD_NOT_ALLOWED',params:{allowedMethod:'POST'}},{Allow:'POST'});
   if(!env.DB)return errorJson('Database binding is temporarily unavailable.',503,reqId,{code:'DATABASE_UNAVAILABLE',retryable:true});
   const provider=url.pathname==='/v1/webhooks/apple'?'apple':'google';
   return json(await handleStoreWebhook(env.DB,env,provider,request),200,{},reqId);
  }

  // Stateless Onboarding Summary Preview (Public, IP rate-limited)
  if(url.pathname==='/v1/plans/preview'){
   if(request.method!=='POST')return errorJson('Only POST is allowed for /v1/plans/preview.',405,reqId,{code:'METHOD_NOT_ALLOWED',params:{allowedMethod:'POST'}},{Allow:'POST'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const previewKey='preview:'+(request.headers.get('CF-Connecting-IP')||request.headers.get('X-Forwarded-For')||'local');
   checkRateLimit(previewKey,'read',env);
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(previewPlan(body),200,{},reqId);
  }

  // Stateless Eligibility Pre-Screening (Public, IP rate-limited)
  if(url.pathname==='/v1/eligibility'){
   if(request.method!=='POST')return errorJson('Only POST is allowed for /v1/eligibility.',405,reqId,{code:'METHOD_NOT_ALLOWED',params:{allowedMethod:'POST'}},{Allow:'POST'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const eligKey='elig:'+(request.headers.get('CF-Connecting-IP')||request.headers.get('X-Forwarded-For')||'local');
   checkRateLimit(eligKey,'read',env);
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(evaluateEligibility(body),200,{},reqId);
  }

  // First-Party Cloudflare Workers + D1 Session Refresh & Direct Google/Apple OIDC Sign-In
  if(url.pathname==='/v1/auth/refresh'||((url.pathname==='/v1/auth/oauth/google'||url.pathname==='/v1/auth/oauth/apple')&&request.method!=='DELETE')){
   if(request.method!=='POST')return errorJson('Only POST is allowed for this endpoint.',405,reqId,{code:'METHOD_NOT_ALLOWED',params:{allowedMethod:'POST'}},{Allow:'POST'});
   if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)throw createApiError('Cross-origin write requests are forbidden.',403,{code:'ORIGIN_FORBIDDEN'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   if(!env.DB)return errorJson('Database binding is temporarily unavailable.',503,reqId,{code:'DATABASE_UNAVAILABLE',retryable:true});
   const clientKey='auth:'+(request.headers.get('CF-Connecting-IP')||request.headers.get('X-Forwarded-For')||'local');
   checkRateLimit(clientKey,'auth',env);
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   if(url.pathname==='/v1/auth/refresh')return json(await hydrateAuthPayloadAvatar(await refreshUserSession(env.DB,env,body,request),url.origin,env),200,{},reqId);
   const provider=url.pathname.endsWith('/google')?'google':'apple';
   const oauthRes=await authenticateSocialOAuth(env.DB,env,provider,body,request);
   return json(await hydrateAuthPayloadAvatar(oauthRes.data,url.origin,env),oauthRes.status,{},reqId);
  }

  const auth=await authenticateRequest(request,env);
  const identity=auth.userId;
  checkRateLimit(identity,request.method==='GET'?'read':'write',env);
  const user=identity;

  if(!env.DB)return errorJson('Database binding is temporarily unavailable.',503,reqId,{code:'DATABASE_UNAVAILABLE',retryable:true});
  if(request.method!=='GET'&&request.method!=='OPTIONS'&&request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)throw createApiError('Cross-origin write requests are forbidden.',403,{code:'ORIGIN_FORBIDDEN'});
  if(!auth.scopes.includes(request.method==='GET'?'coach:read':'coach:write'))throw createApiError('Token lacks required authorization scope.',403,{code:'AUTH_SCOPE_REQUIRED'});

  // Catalog Reads (require auth; ETag + Cache-Control for low-friction edge & mobile caching)
  const staticCacheHeaders=tag=>({ETag:tag,'Cache-Control':'private, max-age=300'});
  if(request.method==='GET'&&url.pathname==='/v1/catalog/manifest'){
   const mTag=`W/"cat-manifest-${catalog.manifest.version}-${getFoodCatalogManifest().version}"`;
   if(request.headers.get('If-None-Match')===mTag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,...staticCacheHeaders(mTag),'X-Request-Id':reqId}});
   return json({...catalog.manifest,foodCatalog:getFoodCatalogManifest()},200,staticCacheHeaders(mTag),reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/catalog/muscles'){
   const mTag=`W/"cat-muscles-${catalog.manifest.version}-v2"`;
   if(request.headers.get('If-None-Match')===mTag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,...staticCacheHeaders(mTag),'X-Request-Id':reqId}});
   return json(enrichMuscleCatalog(),200,staticCacheHeaders(mTag),reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/exercises'){
   const q=(url.searchParams.get('q')||'').toLowerCase().slice(0,100),muscle=url.searchParams.get('muscle'),equipment=url.searchParams.get('equipment');
   const modality=url.searchParams.get('modality')||'',difficulty=url.searchParams.get('difficulty')||'';
   const implementsMaxRaw=url.searchParams.get('implementsMax');
   const implementsMax=implementsMaxRaw!=null&&implementsMaxRaw!==''?integer(implementsMaxRaw,1,2,'implementsMax'):null;
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const eKey=await sha256Hex(`${catalog.manifest.version}|${q}|${muscle||''}|${equipment||''}|${modality}|${difficulty}|${implementsMax??''}|${offset}`);
   const eTag=`W/"cat-ex-${eKey.slice(0,16)}"`;
   if(request.headers.get('If-None-Match')===eTag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,...staticCacheHeaders(eTag),'X-Request-Id':reqId}});
   const found=catalog.exercises.filter(e=>
    matchesExerciseQuery(e,q)&&
    (!muscle||e.muscles.some(m=>m.muscle_id===muscle||regionForMuscle(m.muscle_id)===muscle))&&
    (!equipment||e.equipment.some(x=>x.equipment_id===equipment))&&
    (!modality||e.modality===modality)&&
    (!difficulty||e.difficulty===difficulty)&&
    (implementsMax==null||(e.implementsNeeded??0)<=implementsMax)
   );
   return json({total:found.length,items:found.slice(offset,offset+30).map(enrichExercise),nextOffset:offset+30<found.length?offset+30:null},200,staticCacheHeaders(eTag),reqId);
  }
  if(request.method==='GET'&&url.pathname.startsWith('/v1/exercises/')){
   const e=catalog.exercises.find(e=>e.id===decodeURIComponent(url.pathname.slice(14)));
   return e?json(enrichExercise(e),200,staticCacheHeaders(`W/"cat-ex-id-${catalog.manifest.version}-${e.id}"`),reqId):errorJson('Exercise not found in catalog.',404,reqId,{code:'EXERCISE_NOT_FOUND'});
  }
  if(request.method==='GET'&&url.pathname==='/v1/pantry/catalog'){
   const pTag=`W/"cat-pantry-${getFoodCatalogManifest().version}"`;
   if(request.headers.get('If-None-Match')===pTag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,...staticCacheHeaders(pTag),'X-Request-Id':reqId}});
   return json(getPantryCatalog(),200,staticCacheHeaders(pTag),reqId);
  }

  // IMPORTANT: Register specific /v1/foods/* routes BEFORE generic /v1/foods/{id}
  if(request.method==='GET'&&url.pathname==='/v1/foods/recent'){
   const acc=await loadAccount(env.DB,user);
   const tzAcc=acc.profile?.timezone||'Africa/Cairo';
   const todayAcc=localDate(clockNow(),tzAcc);
   const daysWindow=url.searchParams.get('days')==null?14:integer(url.searchParams.get('days'),1,90,'days');
   const limit=url.searchParams.get('limit')==null?30:integer(url.searchParams.get('limit'),1,100,'limit');
   const sinceDate=dateOffset(todayAcc,-(daysWindow-1));
   const dedup=new Map();
   const recentEntries=(acc.foodEntries||[]).filter(e=>e.date&&e.date>=sinceDate&&e.date<=todayAcc).slice().sort((a,b)=>String(b.at||b.date).localeCompare(String(a.at||a.date)));
   for(const e of recentEntries){
    const enrichedEntry=enrichDiaryEntryForRead(e);
    const firstIng=enrichedEntry.snapshot?.ingredients?.[0];
    const dedupKey=e.barcode?`barcode:${e.barcode}`:e.recipeId?`recipe:${e.recipeId}`:firstIng?.key?`ing:${firstIng.key}`:e.mealId?`meal:${enrichedEntry.snapshot?.name||e.mealId}`:`manual:${String(enrichedEntry.snapshot?.name||'').toLowerCase()}`;
    const existing=dedup.get(dedupKey);
    if(existing){
     existing.logCount+=1;
     continue;
    }
    const isGrams=e.source==='ingredient'&&firstIng?.unit!=='reference'||(e.source==='recipe'&&e.recipeUnit==='grams')||e.source==='barcode';
    const isServings=(e.source==='ingredient'&&firstIng?.unit==='reference')||(e.source==='recipe'&&e.recipeUnit!=='grams')||e.source==='planned';
    dedup.set(dedupKey,{
     foodId:firstIng?.food_id||firstIng?.key||null,
     key:firstIng?.key||null,
     barcode:e.barcode||null,
     recipeId:e.recipeId||null,
     name:enrichedEntry.snapshot?.name||'',
     ...(enrichedEntry.snapshot?.name_en?{nameEn:enrichedEntry.snapshot.name_en}:{}),
     source:e.source,
     grams:isGrams&&e.quantity!=null?Number(e.quantity):null,
     servings:isServings&&e.quantity!=null?Number(e.quantity):null,
     lastLoggedDate:e.date,
     lastLoggedAt:e.at||`${e.date}T12:00:00.000Z`,
     lastSlot:e.slot,
     lastQuantity:e.quantity,
     logCount:1,
     snapshot:enrichedEntry.snapshot,
     macroSnapshot:enrichedEntry.snapshot
    });
   }
   const items=[...dedup.values()].sort((a,b)=>b.logCount-a.logCount||String(b.lastLoggedAt).localeCompare(String(a.lastLoggedAt))).slice(0,limit);
   return json({total:items.length,days:daysWindow,items},200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/foods/favorites'){
   const acc=await loadAccount(env.DB,user);
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const limit=url.searchParams.get('limit')==null?40:integer(url.searchParams.get('limit'),1,100,'limit');
   const all=acc.foodFavorites||[];
   return json({total:all.length,offset,limit,nextOffset:offset+limit<all.length?offset+limit:null,items:all.slice(offset,offset+limit)},200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname.startsWith('/v1/foods/barcode/')){
   const ean=decodeURIComponent(url.pathname.slice('/v1/foods/barcode/'.length));
   let barcodeQuotaWeek=null,shouldConsumeQuota=false;
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    const acc=await loadAccount(env.DB,user);
    barcodeQuotaWeek=isoWeekKeyForDate(localDate(clockNow(),acc?.profile?.timezone||'Africa/Cairo'));
    const qCheck=await checkProOrQuotaAvailable(env.DB,acc,user,{feature:'barcode_scanner',quotaKey:'barcode_scan',windowKey:barcodeQuotaWeek,freeLimit:3},env);
    shouldConsumeQuota=qCheck.needsConsume;
   }
   const result=await lookupBarcode(env.DB,env,ean);
   if(shouldConsumeQuota&&barcodeQuotaWeek){
    await incrementQuotaUsage(env.DB,user,'barcode_scan',barcodeQuotaWeek);
   }
   return json(result,200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/foods/barcode'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   let barcodeQuotaWeek=null,shouldConsumeQuota=false;
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    const acc=await loadAccount(env.DB,user);
    barcodeQuotaWeek=isoWeekKeyForDate(localDate(clockNow(),acc?.profile?.timezone||'Africa/Cairo'));
    const qCheck=await checkProOrQuotaAvailable(env.DB,acc,user,{feature:'barcode_scanner',quotaKey:'barcode_scan',windowKey:barcodeQuotaWeek,freeLimit:3},env);
    shouldConsumeQuota=qCheck.needsConsume;
   }
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   const created=await submitBarcode(env.DB,user,body);
   if(shouldConsumeQuota&&barcodeQuotaWeek){
    await incrementQuotaUsage(env.DB,user,'barcode_scan',barcodeQuotaWeek);
   }
   return json(created,201,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/foods'){
   const q=(url.searchParams.get('q')||'').trim().slice(0,100);
   const scope=url.searchParams.get('scope')||'all';
   const includeEstimated=url.searchParams.get('includeEstimated')==='true'||url.searchParams.get('status')==='published';
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const limit=url.searchParams.get('limit')==null?40:integer(url.searchParams.get('limit'),1,100,'limit');
   const kind=url.searchParams.get('kind')||null;
   const category=url.searchParams.get('category')||null;
   const region=url.searchParams.get('region')||null;
   const res=searchFoodCatalog({q,scope,includeEstimated,offset,limit,kind,category,region});
   return json(res,200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/foods/calculate'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(calculatePreparedBeverageOrRecipe(body),200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname.startsWith('/v1/foods/')){
   const id=decodeURIComponent(url.pathname.slice(10));
   const region=url.searchParams.get('region')||null;
   const item=getFoodCatalogItem(id,{region});
   return item?json(item,200,{},reqId):errorJson('Food item not found.',404,reqId,{code:'FOOD_NOT_FOUND'});
  }
  if(request.method==='GET'&&url.pathname==='/v1/beverages'){
   const q=(url.searchParams.get('q')||'').trim().slice(0,100);
   const includeEstimated=url.searchParams.get('includeEstimated')==='true';
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const limit=url.searchParams.get('limit')==null?40:integer(url.searchParams.get('limit'),1,100,'limit');
   const region=url.searchParams.get('region')||null;
   const res=searchFoodCatalog({q,scope:'beverages',includeEstimated,offset,limit,region});
   return json(res,200,{},reqId);
  }

  // Auth, Session & OAuth Linking Endpoints
  if(request.method==='GET'&&url.pathname==='/v1/auth/session'){
   return json({
    userId:auth.userId,subject:auth.subject,sessionId:auth.sessionId,deviceId:auth.deviceId,
    authMethod:auth.authMethod,isAnonymous:auth.isAnonymous,scopes:auth.scopes,
    entitlement:auth.entitlement,issuedAt:auth.issuedAt,expiresAt:auth.expiresAt
   },200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/auth/oauth/providers'){
   return json({items:await listLinkedProviders(env.DB,identity)},200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/auth/oauth/link'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(await linkOAuthProvider(env.DB,env,identity,body.provider,body),200,{},reqId);
  }
  if(request.method==='DELETE'&&url.pathname.startsWith('/v1/auth/oauth/')){
   const provider=decodeURIComponent(url.pathname.slice('/v1/auth/oauth/'.length));
   return json(await unlinkOAuthProvider(env.DB,identity,provider),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/auth/revoke'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   const targetSession=body?.allDevices===true?'__all__':(body?.sessionId||auth.sessionId);
   if(body?.allDevices!==true&&(typeof targetSession!=='string'||!targetSession||targetSession.length>200||targetSession.startsWith('__')))throw createApiError('Invalid sessionId parameter.',400,{code:'INVALID_SESSION_ID'});
   const nowIso=new Date().toISOString();
   await env.DB.prepare('INSERT OR REPLACE INTO coaching_auth_sessions(user_id,session_id,device_id,created_at,expires_at,revoked_at) VALUES(?,?,?,?,?,?)').bind(identity,String(targetSession),auth.deviceId||'manual',nowIso,null,nowIso).run();
   await revokeRefreshTokensForSession(env.DB,identity,targetSession,nowIso);
   if(body?.allDevices===true)await deleteAllPushTokens(env.DB,identity);
   return json({revoked:true,sessionId:targetSession,revokedAt:nowIso},200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/auth/logout'){
   const rawBody=request.body?await requestJson(request).catch(e=>{if(e?.code==='EMPTY_BODY')return '';throw e;}):'';
   if(rawBody.trim()&&!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=rawBody.trim()?JSON.parse(rawBody):{};
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(await logoutUserSession(env.DB,auth,body),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/auth/claim-anonymous'){
   if(auth.isAnonymous)throw createApiError('Sign in with a verified account to claim an anonymous session.',403,{code:'CLAIM_REQUIRES_VERIFIED_ACCOUNT'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||body.consent!==true||typeof body.anonymousUserId!=='string'||!body.anonymousUserId.startsWith('anon:'))throw createApiError('Explicit consent and a valid anon: user ID are required to claim data.',400,{code:'INVALID_CLAIM_REQUEST'});
   const anonId=body.anonymousUserId;
   if(request.headers.get('x-anonymous-cookie-uid')!==anonId)throw createApiError('Proof of ownership for the anonymous session cookie is required.',403,{code:'ANONYMOUS_OWNERSHIP_REQUIRED'});
   const claimedCheck=await env.DB.prepare('SELECT revoked_at FROM coaching_auth_sessions WHERE user_id=? AND session_id=?').bind(anonId,'__claimed__').first();
   if(claimedCheck?.revoked_at)throw createApiError('Anonymous session has already been claimed.',409,{code:'ANONYMOUS_ALREADY_CLAIMED'});
   const anonRow=await env.DB.prepare('SELECT revision,body FROM coaching_accounts WHERE user_id=?').bind(anonId).first();
   if(!anonRow)throw createApiError('No stored account data found for the specified anonymous session.',404,{code:'ANONYMOUS_ACCOUNT_NOT_FOUND'});
   const targetRow=await env.DB.prepare('SELECT revision,body FROM coaching_accounts WHERE user_id=?').bind(identity).first();
   if(targetRow&&JSON.parse(targetRow.body)?.profile)throw createApiError('Authenticated account already has a profile; specify a merge policy.',409,{code:'TARGET_ACCOUNT_NOT_EMPTY'});
   const anonState=await loadAccount(env.DB,anonId);
   anonState.revision=(targetRow?.revision||0)+1;
   await saveAccount(env.DB,identity,anonState,targetRow?.revision||0,{key:'claim-'+anonId,digest:'claim',action:'claim_anonymous',claimSource:{userId:anonId,revision:anonRow.revision}});
   const clearSecure = url.protocol === 'https:' ? '; Secure' : '';
   return json({claimed:true,fromAnonymousId:anonId,toUserId:identity,revision:anonState.revision},200,{'Set-Cookie':`coach_uid=; Path=/; Max-Age=0; HttpOnly${clearSecure}; SameSite=Lax`},reqId);
  }

  // Push Token Management
  if(request.method==='POST'&&url.pathname==='/v1/devices/push-token'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await registerPushToken(env.DB,user,body),200,{},reqId);
  }
  if(request.method==='DELETE'&&url.pathname==='/v1/devices/push-token'){
   const qDeviceId=url.searchParams.get('deviceId');
   let body={deviceId:qDeviceId};
   if(!qDeviceId){
    const rawBody=await request.text();
    if(rawBody.trim())body=JSON.parse(rawBody);
   }
   return json(await deletePushToken(env.DB,user,body),200,{},reqId);
  }

  // Support Feedback
  if(request.method==='POST'&&url.pathname==='/v1/support/feedback'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   const category=String(body?.category||'').trim().slice(0,60);
   const message=String(body?.message||'').trim();
   if(!category||!message||message.length>2000)throw createApiError('Support feedback requires a valid category and message (1..2000 characters).',400,{code:'INVALID_SUPPORT_FEEDBACK'});
   const ticketId=`tkt_${crypto.randomUUID()}`;
   const now=isoNow();
   const diagnostics=body?.includeDiagnostics?{foodOrExerciseId:body.foodOrExerciseId||null,appVersion:body.appVersion||null,platform:body.platform||null,locale:body.locale||null,engineVersion:body.engineVersion||'0.14.0',lastRequestId:body.lastRequestId||null}:null;
   await env.DB.prepare('INSERT INTO coaching_support_tickets(ticket_id,user_id,category,message,diagnostics_json,created_at) VALUES(?,?,?,?,?,?)').bind(ticketId,user,category,message,diagnostics?JSON.stringify(diagnostics):null,now).run();
   return json({ticketId,receivedAt:now},201,{},reqId);
  }

  // Profile Avatar (binary/multipart bypasses 40KB JSON cap)
  if(request.method==='POST'&&url.pathname==='/v1/profile/avatar'){
   return json(await uploadProfileAvatar(request,env,env.DB,user,url.origin),200,{},reqId);
  }
  if(request.method==='DELETE'&&url.pathname==='/v1/profile/avatar'){
   return json(await deleteProfileAvatar(env,env.DB,user),200,{},reqId);
  }

  // Account Privacy, Consents, Export & Deletion Endpoints
  if(request.method==='GET'&&url.pathname==='/v1/account/consents'){
   return json({items:await listUserConsents(env.DB,user)},200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/account/export'){
   const [mediaRefs,entitlements]=await Promise.all([
    exportSignedMediaRefs(env.DB,env,user,url.origin),
    resolveEntitlements(env.DB,null,user,null,env)
   ]);
   const exported=await exportFullAccountData(env.DB,user,{
    signedAvatarUrl:mediaRefs.avatarUrl,
    signedProgressPhotos:mediaRefs.progressPhotos,
    entitlements
   });
   return json(exported,200,{},reqId);
  }
  if((request.method==='POST'||request.method==='DELETE')&&url.pathname==='/v1/account/delete'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(body?.confirm!==true)throw createApiError('Permanent account deletion requires confirm: true.',400,{code:'DELETE_CONFIRMATION_REQUIRED'});
   // Safe deletion order: (1) Snapshot R2 keys, Apple token & anonymized trial tombstones -> (2) Atomic D1 deletion -> (3) Best-effort R2 & Apple cleanup
   const mediaKeys=await collectUserMediaKeys(env.DB,user);
   let appleEnc=null;
   try{
    const row=await env.DB.prepare("SELECT apple_refresh_token_enc FROM coaching_oauth_identities WHERE user_id=? AND provider='apple' AND apple_refresh_token_enc IS NOT NULL LIMIT 1").bind(user).first();
    appleEnc=row?.apple_refresh_token_enc||null;
   }catch{}
   await recordTrialTombstones(env.DB,user);
   const res=await deleteFullAccountData(env.DB,user);
   const [mediaPurge,appleRevoke]=await Promise.all([
    purgeMediaKeys(env,mediaKeys),
    revokeAppleTokenOnDelete(null,env,user,appleEnc)
   ]);
   return json({...res,appleTokenRevoked:appleRevoke.revoked,mediaObjectsDeleted:mediaPurge.objectsDeleted},200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/account/consents'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   const nowIso=new Date().toISOString();
   if(Array.isArray(body?.items)){
    if(body.items.length<1||body.items.length>10)throw createApiError('Consent items batch must contain between 1 and 10 entries.',400,{code:'INVALID_CONSENT_PAYLOAD'});
    const stmts=[];
    const recorded=[];
    for(const item of body.items){
     if(!item||typeof item.consentType!=='string'||typeof item.version!=='string'||typeof item.accepted!=='boolean')throw createApiError('Consent payload requires string consentType, string version, and boolean accepted.',400,{code:'INVALID_CONSENT_PAYLOAD'});
     const ct=item.consentType.slice(0,60),ver=item.version.slice(0,30);
     stmts.push(env.DB.prepare('INSERT OR REPLACE INTO coaching_account_consents(user_id,consent_type,version,accepted,at) VALUES(?,?,?,?,?)').bind(user,ct,ver,item.accepted?1:0,nowIso));
     recorded.push({consentType:ct,version:ver,accepted:item.accepted,at:nowIso,recordedAt:nowIso});
    }
    await env.DB.batch(stmts);
    return json({items:recorded,consents:recorded,recordedAt:nowIso},200,{},reqId);
   }
   if(!body||typeof body.consentType!=='string'||typeof body.version!=='string'||typeof body.accepted!=='boolean')throw createApiError('Consent payload requires string consentType, string version, and boolean accepted.',400,{code:'INVALID_CONSENT_PAYLOAD'});
   await env.DB.prepare('INSERT OR REPLACE INTO coaching_account_consents(user_id,consent_type,version,accepted,at) VALUES(?,?,?,?,?)').bind(user,body.consentType.slice(0,60),body.version.slice(0,30),body.accepted?1:0,nowIso).run();
   return json({consentType:body.consentType,version:body.version,accepted:body.accepted,at:nowIso,recordedAt:nowIso},200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/account/backfill'){
   const res=await backfillAccountToNormalizedTables(env.DB,user);
   return json(res,200,{},reqId);
  }

  const s=await loadAccount(env.DB,user);
  const tz=s.profile?.timezone||'Africa/Cairo';
  const currDate=localDate(clockNow(),tz);
  const etag=`W/"rev-${s.revision}-${currDate}"`;

  // Visual Photo Difference Analysis (KAN-122) — registered BEFORE wildcard /v1/progress/photos/{photoId}
  if(request.method==='POST'&&url.pathname==='/v1/progress/photos/analyze-diff'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for personalized progress photo analysis.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(await analyzeProgressPhotoDiff(env.DB,env,s,user,body,clockNow()),201,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/progress/photos/analyses'){
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const limit=url.searchParams.get('limit')==null?20:integer(url.searchParams.get('limit'),1,100,'limit');
   return json(await listPhotoAnalyses(env.DB,user,{offset,limit}),200,{},reqId);
  }
  if(request.method==='DELETE'&&url.pathname.startsWith('/v1/progress/photos/analyses/')){
   const analysisId=decodeURIComponent(url.pathname.slice('/v1/progress/photos/analyses/'.length));
   return json(await deletePhotoAnalysis(env.DB,user,analysisId),200,{},reqId);
  }

  // Progress Photos (R2-backed; GET & DELETE remain accessible for downgraded Free users, only upload-url is Pro-gated)
  if(request.method==='GET'&&url.pathname==='/v1/progress/photos'){
   const offset=cursor(url.searchParams.get('offset'),'offset');
   const limit=url.searchParams.get('limit')==null?30:integer(url.searchParams.get('limit'),1,100,'limit');
   return json(await listProgressPhotos(env.DB,env,user,url.origin,{offset,limit}),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/progress/photos/upload-url'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    await requireProOrConsumeQuota(env.DB,s,user,{feature:'progress_photos_cloud'},env);
   }
   const body=JSON.parse(await requestJson(request));
   return json(await createProgressPhotoUploadUrl(env,user,url.origin,body),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/progress/photos/confirm'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await confirmProgressPhoto(env.DB,env,user,url.origin,body),201,{},reqId);
  }
  if(request.method==='DELETE'&&url.pathname.startsWith('/v1/progress/photos/')){
   const photoId=decodeURIComponent(url.pathname.slice('/v1/progress/photos/'.length));
   return json(await deleteProgressPhoto(env.DB,env,user,photoId),200,{},reqId);
  }

  // Subscriptions & Offerings
  if(request.method==='GET'&&url.pathname==='/v1/subscriptions/offerings'){
   const ent=await resolveEntitlements(env.DB,s,user,currDate,env);
   return json(getSubscriptionOfferings(url.searchParams.get('platform')||'android',url.searchParams.get('region')||s.preferences?.region||'egypt',ent.trialEligible),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/subscriptions/verify'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await verifyStoreSubscription(env.DB,env,s,user,body),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/subscriptions/restore'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await restoreStoreSubscriptions(env.DB,env,s,user,body),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/subscriptions/dev-sandbox'){
   if(env?.ALLOW_DEV_ENTITLEMENT_SANDBOX!=='true')return errorJson('API endpoint not found.',404,reqId,{code:'ROUTE_NOT_FOUND'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await applyDevSandboxEntitlement(env.DB,env,s,user,body,currDate),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/subscriptions/retention-intent'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   const retDigest=await canonicalCommandDigest({action:'retention_intent',payload:body});
   const headerRetKey=request.headers.get('Idempotency-Key');
   const retReplay=await checkEndpointIdempotency(env.DB,user,headerRetKey,retDigest,reqId,200);
   if(retReplay)return retReplay;
   const next=structuredClone(s);
   const retRes=await recordRetentionIntent(env.DB,next,user,body,env);
   for(const a of next.adaptations||[])if(a.status==='pending'&&a.baseRevision===s.revision)a.baseRevision=s.revision+1;
   next.revision=s.revision+1;
   const retKey=(headerRetKey&&headerRetKey.trim())||`retention-${retRes.intentId}`;
   const retResp={...retRes,revision:next.revision};
   await saveAccount(env.DB,user,next,s.revision,{key:retKey,digest:retDigest,action:'retention_intent',payload:body,previousState:s,responseOverride:retResp});
   return json(retResp,200,{},reqId);
  }

  // CuraFit Specialist Meal Capture (KAN-61) — JSON (up to 2.5 MB) or multipart/form-data
  if(request.method==='POST'&&(url.pathname==='/v1/nutrition/meal-parse'||url.pathname==='/v1/nutrition/ai-parse')){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for personalized meal analysis.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   const ct=request.headers.get('Content-Type')||'';
   let parsedBody=null;
   if(/^application\/json(?:\s*;|$)/i.test(ct)){
    parsedBody=JSON.parse(await requestJson(request,2_600_000));
   }else if(!/^multipart\/form-data/i.test(ct)){
    return errorJson('Content-Type must be application/json or multipart/form-data.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   }
   return json(await parseMealCapture(env.DB,env,s,user,request,parsedBody,clockNow()),200,{},reqId);
  }

  // 3-Specialist Interactive Care Room (KAN-84)
  if(request.method==='POST'&&(url.pathname==='/v1/coaching/consultation'||url.pathname==='/v1/coaching/chat')){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for specialist care consultations.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   return json(await consultSpecialistTeam(env.DB,env,s,user,body,clockNow()),200,{},reqId);
  }
  if(request.method==='GET'&&(url.pathname==='/v1/coaching/consultation/history'||url.pathname==='/v1/coaching/chat/history')){
   const threadId=url.searchParams.get('threadId')||'default';
   const limit=url.searchParams.get('limit')==null?50:integer(url.searchParams.get('limit'),1,100,'limit');
   const before=url.searchParams.get('before')||null;
   return json(await listConsultationHistory(env.DB,user,{threadId,limit,before}),200,{},reqId);
  }

  // Dining-Out Concierge (KAN-119)
  if(request.method==='GET'&&url.pathname==='/v1/nutrition/dining-out-options'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for clinical dining-out guidance.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   const ent=await resolveEntitlements(env.DB,s,user,currDate,env);
   return json(getDiningOutOptions(s,{
    date:url.searchParams.get('date')||currDate,
    category:url.searchParams.get('category')||'grill',
    isPro:ent.tier==='pro',
    enforcePro:env?.ENFORCE_PRO_ENTITLEMENTS==='true'
   }),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/nutrition/dining-out-log'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for clinical dining-out logging and rebalancing.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   const dDigest=await canonicalCommandDigest({action:'dining_out_log',payload:body});
   const headerDKey=request.headers.get('Idempotency-Key');
   const dReplay=await checkEndpointIdempotency(env.DB,user,headerDKey,dDigest,reqId,201);
   if(dReplay)return dReplay;
   const next=structuredClone(s);
   const logged=applyDiningOutLog(next,body);
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'&&body.rebalanceRestOfDay===true){
    await requireProOrConsumeQuota(env.DB,s,user,{feature:'dining_out_concierge'},env);
   }
   review(next);
   if(next.lastReview)next.lastReview.auto=true;
   reconcileCoaching(next,clockNow());
   next.revision=s.revision+1;
   const dKey=(headerDKey&&headerDKey.trim())||`dining-${crypto.randomUUID()}`;
   const baseResp={revision:next.revision,...logged};
   await saveAccount(env.DB,user,next,s.revision,{key:dKey,digest:dDigest,action:'dining_out_log',payload:body,previousState:s,responseOverride:{...baseResp,newlyUnlockedBadges:[]}});
   const badgeEval=await syncAndEvaluateBadges(env.DB,next,user,clockNow()).catch(()=>({newlyUnlockedBadges:[]}));
   return json({...baseResp,newlyUnlockedBadges:badgeEval.newlyUnlockedBadges},201,{},reqId);
  }

  // KAN-121: Pro Impact Ledger & Clinical Summary DTO
  if(request.method==='GET'&&url.pathname==='/v1/progress/pro-impact'){
   return json(await computeProImpactLedger(env.DB,s,user,env,clockNow()),200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/account/clinical-summary'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required to generate clinical summary reports.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    await requireProOrConsumeQuota(env.DB,s,user,{feature:'clinical_summary_pdf'},env);
   }
   const periodDays=url.searchParams.get('periodDays')==null?30:Number(url.searchParams.get('periodDays'));
   const locale=url.searchParams.get('locale')||s.profile?.locale||'en';
   return json(buildClinicalSummaryReport(s,{periodDays,locale},clockNow()),200,{},reqId);
  }

  // KAN-123: 24-Badge Discipline Mastery Vault & Mastery Rank
  if(request.method==='GET'&&url.pathname==='/v1/badges'){
   return json(await syncAndEvaluateBadges(env.DB,s,user,clockNow()),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/badges/ack'){
   const rawAck=request.body?await requestJson(request).catch(e=>{if(e?.code==='EMPTY_BODY')return '';throw e;}):'';
   if(rawAck.trim()&&!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=rawAck.trim()?JSON.parse(rawAck):{};
   return json(await acknowledgeBadges(env.DB,user,body?.badgeIds||null),200,{},reqId);
  }

  // KAN-123: Friend Challenges (registered BEFORE wildcard /v1/challenges/{id}/*)
  if(request.method==='POST'&&url.pathname==='/v1/challenges/friends'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await createFriendChallenge(env.DB,env,s,user,body,clockNow()),201,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/challenges/friends/join'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await joinFriendChallenge(env.DB,user,body),200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/challenges/friends'){
   return json(await listFriendChallenges(env.DB,user),200,{},reqId);
  }
  if(url.pathname.startsWith('/v1/challenges/friends/')){
   const fcRest=url.pathname.slice('/v1/challenges/friends/'.length);
   const fcActionMatch=fcRest.match(/^([^/]+)\/(cheer|leave|block)$/);
   if(fcActionMatch&&request.method==='POST'){
    const fcId=decodeURIComponent(fcActionMatch[1]);
    const fcOp=fcActionMatch[2];
    if(fcOp==='leave')return json(await leaveFriendChallenge(env.DB,user,fcId),200,{},reqId);
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
    const body=JSON.parse(await requestJson(request));
    if(fcOp==='cheer')return json(await cheerFriendChallenge(env.DB,env,s,user,fcId,body,clockNow()),200,{},reqId);
    return json(await blockFriendChallengeUser(env.DB,user,fcId,body),200,{},reqId);
   }
   if(request.method==='GET'&&!fcRest.includes('/')){
    return json(await getFriendChallengeDetail(env.DB,env,url.origin,user,decodeURIComponent(fcRest),clockNow()),200,{},reqId);
   }
  }

  // KAN-123: Public Community Challenges
  if(request.method==='GET'&&url.pathname==='/v1/challenges/public'){
   return json(await listPublicChallenges(env.DB,s,user,clockNow()),200,{},reqId);
  }
  if(url.pathname.startsWith('/v1/challenges/')){
   const pubRest=url.pathname.slice('/v1/challenges/'.length);
   const joinMatch=pubRest.match(/^([^/]+)\/join$/);
   const progMatch=pubRest.match(/^([^/]+)\/progress$/);
   if(joinMatch&&request.method==='POST'){
    const rawJ=request.body?await requestJson(request).catch(e=>{if(e?.code==='EMPTY_BODY')return '';throw e;}):'';
    const body=rawJ.trim()?JSON.parse(rawJ):{};
    return json(await joinPublicChallenge(env.DB,s,user,decodeURIComponent(joinMatch[1]),body,clockNow()),201,{},reqId);
   }
   if(progMatch&&request.method==='GET'){
    return json(await getPublicChallengeProgress(env.DB,s,user,decodeURIComponent(progMatch[1]),clockNow()),200,{},reqId);
   }
  }

  // KAN-120: Opt-In Private Accountability Circles (Max 8 Members, Strict Zero-PII)
  if(request.method==='POST'&&url.pathname==='/v1/circles'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await createPrivateCircle(env.DB,user,body),201,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/circles/join'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await joinPrivateCircle(env.DB,user,body),200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/circles'){
   return json(await listPrivateCircles(env.DB,user),200,{},reqId);
  }
  if(url.pathname.startsWith('/v1/circles/')){
   const cirRest=url.pathname.slice('/v1/circles/'.length);
   const cirMatch=cirRest.match(/^([^/]+)\/(feed|cheer|leave|block)$/);
   if(cirMatch){
    const cirId=decodeURIComponent(cirMatch[1]);
    const cirOp=cirMatch[2];
    if(cirOp==='feed'&&request.method==='GET')return json(await getPrivateCircleFeed(env.DB,env,url.origin,user,cirId,clockNow()),200,{},reqId);
    if(cirOp==='leave'&&request.method==='POST')return json(await leavePrivateCircle(env.DB,user,cirId),200,{},reqId);
    if((cirOp==='cheer'||cirOp==='block')&&request.method==='POST'){
     if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
     const body=JSON.parse(await requestJson(request));
     if(cirOp==='cheer')return json(await cheerPrivateCircle(env.DB,env,s,user,cirId,body,clockNow()),200,{},reqId);
     return json(await blockPrivateCircleUser(env.DB,user,cirId,body),200,{},reqId);
    }
   }
  }

  // KAN-123: Anti-Abuse Friend Referrals
  if(request.method==='GET'&&url.pathname==='/v1/referrals/code'){
   return json(await getOrCreateReferralCode(env.DB,user),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/referrals/redeem'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   return json(await redeemReferralCode(env.DB,s,user,auth,body),200,{},reqId);
  }

  // KAN-124: 1-Tap Travel/Hotel Session Override & Muscle Recovery Heatmap
  if(request.method==='POST'&&url.pathname==='/v1/workouts/session-override-today'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for personalized workout session overrides.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   if(!body||typeof body!=='object'||Array.isArray(body))return errorJson('Request body must be a JSON object.',400,reqId,{code:'INVALID_REQUEST_BODY'});
   const oDigest=await canonicalCommandDigest({action:'session_override_today',payload:body});
   const headerOKey=request.headers.get('Idempotency-Key');
   const oReplay=await checkEndpointIdempotency(env.DB,user,headerOKey,oDigest,reqId,200);
   if(oReplay)return oReplay;
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    await requireProOrConsumeQuota(env.DB,s,user,{feature:'travel_session_override'},env);
   }
   const next=structuredClone(s);
   const override=createTodaySessionOverride(next,body,clockNow());
   for(const a of next.adaptations||[])if(a.status==='pending'&&a.baseRevision===s.revision)a.baseRevision=s.revision+1;
   next.revision=s.revision+1;
   const oKey=(headerOKey&&headerOKey.trim())||`override-${override.id}`;
   const overrideResp={...override,revision:next.revision};
   await saveAccount(env.DB,user,next,s.revision,{key:oKey,digest:oDigest,action:'session_override_today',payload:body,previousState:s,responseOverride:overrideResp});
   return json(overrideResp,200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/workout-plans/custom/validate'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required to validate custom workout plans.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   const body=JSON.parse(await requestJson(request));
   return json(validateCustomWorkoutPlan(s,body),200,{},reqId);
  }
  if(request.method==='POST'&&url.pathname==='/v1/plans/custom-builder/preview'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required to preview custom meal plans.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   const body=JSON.parse(await requestJson(request));
   let previewOnly=false;
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    const ent=await resolveEntitlements(env.DB,s,user,currDate,env);
    const totalRoutineCombos=Object.values(body?.slots||{}).reduce((n,arr)=>n+(Array.isArray(arr)?arr.length:0),0);
    previewOnly=ent.tier!=='pro'&&totalRoutineCombos>1;
   }
   return json(buildCustomHybridMealPlan(s,body,{previewOnly,now:clockNow()}),200,{},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/workouts/muscle-status'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for personalized muscle recovery status.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    await requireProOrConsumeQuota(env.DB,s,user,{feature:'muscle_heatmap'},env);
   }
   return json(computeMuscleRecoveryHeatmap(s,url.searchParams.get('date')||null,clockNow()),200,{ETag:etag},reqId);
  }
  if(request.method==='GET'&&url.pathname==='/v1/workouts/active-recovery'){
   if(await isHealthConsentWithdrawn(env.DB,user))return errorJson('Active health_data_processing consent is required for personalized active recovery sessions.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
   return json(composeActiveRecoverySession(s,clockNow()),200,{ETag:etag},reqId);
  }

  // Pantry Alternatives (Sustainable Freemium v2: 2/week Free, unlimited Pro; empty/invalid never burns quota)
  if(request.method==='POST'&&url.pathname==='/v1/pantry/alternatives'){
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const body=JSON.parse(await requestJson(request));
   let pantryWeekKey=null,shouldConsumePantry=false;
   if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'){
    pantryWeekKey=isoWeekKeyForDate(currDate);
    const pCheck=await checkProOrQuotaAvailable(env.DB,s,user,{feature:'pantry_finder_unlimited',quotaKey:'pantry_query',windowKey:pantryWeekKey,freeLimit:2},env);
    shouldConsumePantry=pCheck.needsConsume;
   }
   const pantryResult=getPantryAlternatives(s,body);
   if(shouldConsumePantry&&pantryWeekKey&&Array.isArray(pantryResult.items)&&pantryResult.items.length>0){
    await incrementQuotaUsage(env.DB,user,'pantry_query',pantryWeekKey);
   }
   return json(pantryResult,200,{},reqId);
  }

  if(request.method==='GET'){
   if(url.pathname==='/v1/bootstrap'){
    const [consents,entitlements,userRow,badgeEval]=await Promise.all([
     listUserConsents(env.DB,user),
     resolveEntitlements(env.DB,s,user,currDate,env),
     env.DB.prepare('SELECT avatar_url FROM coaching_users WHERE user_id=?').bind(user).first().catch(()=>null),
     syncAndEvaluateBadges(env.DB,s,user,clockNow()).catch(()=>({newlyUnlockedBadges:[]}))
    ]);
    const rawAvatar=userRow?.avatar_url??s.profile?.avatarUrl??null;
    const signedAvatarUrl=await signAvatarUrlIfNeeded(url.origin,rawAvatar,user,env);
    const bootPayload=presentBootstrap(s,{consents,entitlements,signedAvatarUrl,pushConfigured:hasPushConfigured(env),newlyUnlockedBadges:badgeEval.newlyUnlockedBadges});
    const fp=await sha256Hex(JSON.stringify([
     s.revision,currDate,entitlements.tier,entitlements.status,entitlements.updatedAt,
     consents.map(c=>`${c.consentType}:${c.accepted}:${c.at}`),
     rawAvatar||'',bootPayload.todaySummary?.recovery?.status||'',
     bootPayload.todaySummary?.fastingState?.phase||'',
     bootPayload.todaySummary?.seasonalContext?.mode||'standard',
     bootPayload.pendingAdaptations?.length||0,
     bootPayload.unreadCoachingInboxCount||0,
     bootPayload.newlyUnlockedBadges?.length||0,
     bootPayload.voiceCoaching?.enabled,
     bootPayload.voiceCoaching?.resolvedDialect||'',
     s.coachingPause?.pauseUntil||''
    ]));
    const bootEtag=`W/"boot-${s.revision}-${currDate}-${fp.slice(0,12)}"`;
    if(request.headers.get('If-None-Match')===bootEtag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,ETag:bootEtag,'X-Request-Id':reqId}});
    return json(bootPayload,200,{ETag:bootEtag},reqId);
   }
   if(url.pathname==='/v1/state'){
    if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,ETag:etag,'X-Request-Id':reqId}});
    return json(present(s),200,{ETag:etag},reqId);
   }
   if(url.pathname==='/v1/progress/summary')return json(progressSummary(s),200,{ETag:etag},reqId);
   if(url.pathname==='/v1/progress/analytics'){
    const rangeParam=url.searchParams.get('range')||'30d';
    if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'&&(rangeParam==='90d'||rangeParam==='all')){
     await requireProOrConsumeQuota(env.DB,s,user,{feature:'advanced_analytics'},env);
    }
    return json(computeProgressAnalytics(s,{range:rangeParam,exerciseId:url.searchParams.get('exerciseId')||null},clockNow()),200,{ETag:etag},reqId);
   }
   if(url.pathname==='/v1/progress/weekly-wrapped')return json(computeWeeklyWrapped(s,url.searchParams.get('weekEnd')||null,clockNow()),200,{ETag:etag},reqId);
   if(url.pathname==='/v1/widgets/snapshot'){
    const snapFasting=getFastingState(s,clockNow());
    const activeChallenge=await resolveActiveChallengeForWidget(env.DB,s,user,clockNow());
    const widgetEtag=`W/"rev-${s.revision}-${currDate}-${snapFasting.phase}-${snapFasting.seasonalContext?.mode||'standard'}-${activeChallenge?.id||'none'}-${activeChallenge?.progressPct??0}"`;
    if(request.headers.get('If-None-Match')===widgetEtag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,ETag:widgetEtag,'X-Request-Id':reqId}});
    return json(buildWidgetSnapshot(s,clockNow(),{activeChallenge}),200,{ETag:widgetEtag},reqId);
   }
   if(url.pathname==='/v1/measurements')return json(paginateDateCollection(s.bodyMeasurements||[],url),200,{},reqId);
   if(url.pathname==='/v1/recipes')return json(listCustomRecipes(s,{offset:url.searchParams.get('offset'),limit:url.searchParams.get('limit'),q:url.searchParams.get('q')}),200,{},reqId);
   if(url.pathname==='/v1/cardio-logs')return json(listCardioLogs(s,{from:url.searchParams.get('from'),to:url.searchParams.get('to'),offset:url.searchParams.get('offset'),limit:url.searchParams.get('limit')}),200,{},reqId);
   if(url.pathname==='/v1/cycle/state')return json(computeCycleState(s,clockNow()),200,{},reqId);
   if(url.pathname==='/v1/workouts/prs')return json(computeWorkoutPrs(s,{since:url.searchParams.get('since')||null,exerciseId:url.searchParams.get('exerciseId')||null}),200,{},reqId);
   if(url.pathname==='/v1/workouts/split-review'){
    const readyState=accountRecovery(s,clockNow(),tz);
    const reviewRes=splitReview({...s,recovery:readyState},currDate);
    return json(reviewRes?{due:true,...reviewRes}:{due:false,kind:'not_due',code:'SPLIT_REVIEW_NOT_DUE',params:{},text:'8-week Full Body split review is available after 8 weeks and 16+ completed workouts on a 4+ day Full Body program.'},200,{},reqId);
   }
   if(url.pathname==='/v1/nutrition/fasting-state')return json(getFastingState(s,clockNow()),200,{},reqId);
   if(url.pathname==='/v1/coaching/inbox')return json(coachingInbox(s,clockNow(),{pushConfigured:hasPushConfigured(env)}),200,{},reqId);
   if(url.pathname==='/v1/coaching/history')return json(paginateDateCollection(s.coachingCases||[],url),200,{},reqId);
   if(url.pathname==='/v1/coaching/brief'){
    const snapshot=present(s),notes=s.profile?personalBrief(snapshot,currDate):[];
    const recentPrs=s.profile&&s.onboarding?.serviceTrack!=='nutrition_only'?computeWorkoutPrs(s,{since:dateOffset(currDate,-1)}).items:[];
    const proactiveRaw=s.profile?evaluateProactiveSpecialistNote(snapshot,currDate,clockNow(),{recentPrs}):null;
    const briefEtag=`W/"brief-${await sha256Hex(JSON.stringify([user,s.revision,currDate,notes,proactiveRaw]))}"`;
    if(request.headers.get('If-None-Match')===briefEtag)return new Response(null,{status:304,headers:{...SECURITY_HEADERS,ETag:briefEtag,'X-Request-Id':reqId}});
    const enrichNote=async(note,isProactive=false)=>{
     const idKey=isProactive?[user,currDate,'proactive',note.key]:[user,currDate,note.role];
     const id=await sha256Hex(JSON.stringify(idKey));
     return {...note,id:'brief-'+id,basedOnRevision:s.revision,relatedPlanId:note.role==='nutrition'?s.active_plan_id||null:note.role==='training'?s.workoutPlan?.id||null:null,status:'GENERATED',deliveryStatus:'NOT_MEASURED',renderingStatus:'NOT_MEASURED'};
    };
    const items=await Promise.all(notes.map(n=>enrichNote(n,false)));
    const proactiveMicroNote=proactiveRaw?await enrichNote(proactiveRaw,true):null;
    return json({apiVersion:'1',viewKind:'on_demand_coaching_brief',date:currDate,timezone:tz,revision:s.revision,generatedAt:snapshot.serverNow,requiresOnboarding:!s.profile,proactiveMicroNote,notes:items,requestId:reqId},200,{ETag:briefEtag},reqId);
   }
   if(url.pathname==='/v1/food-diary'){
    const from=url.searchParams.get('from');
    const to=url.searchParams.get('to');
    if(from||to){
     const startDate=from||dateOffset(to||currDate,-6);
     const endDate=to||currDate;
     if(!validDate(startDate)||!validDate(endDate)||startDate>endDate)throw createApiError('Invalid date range query parameters; expected from <= to in YYYY-MM-DD.',400,{code:'INVALID_DATE_RANGE',params:{field:'from'}});
     const spanDays=Math.floor((Date.parse(`${endDate}T12:00:00Z`)-Date.parse(`${startDate}T12:00:00Z`))/86400000)+1;
     if(spanDays>62)throw createApiError('Food diary range queries are capped at 62 days.',400,{code:'INVALID_DATE_RANGE',params:{field:'to'}});
     const days=[];
     for(let d=startDate;d<=endDate;d=dateOffset(d,1))days.push(dayTotals(s,d));
     return json({from:startDate,to:endDate,days},200,{},reqId);
    }
    const date=url.searchParams.get('date')||currDate;
    if(!validDate(date))throw createApiError('Invalid calendar date format; expected YYYY-MM-DD.',400,{code:'INVALID_DATE',params:{field:'date'}});
    return json(dayTotals(s,date),200,{},reqId);
   }
   if(url.pathname==='/v1/water-logs'){
    const paged=paginateDateCollection(s.waterLogs,url);
    const fromQ=url.searchParams.get('from');
    const toQ=url.searchParams.get('to');
    const singleDate=(fromQ&&fromQ===toQ&&validDate(fromQ))?fromQ:(url.searchParams.get('date')&&validDate(url.searchParams.get('date'))?url.searchParams.get('date'):null);
    return json(singleDate?{...paged,dateTarget:dailyWaterTarget(s,singleDate)}:paged,200,{},reqId);
   }
   if(url.pathname==='/v1/weight-logs')return json(paginateDateCollection(s.weights,url),200,{},reqId);
   if(url.pathname==='/v1/workout-logs'){
    const exFilter=url.searchParams.get('exerciseId');
    const filteredLogs=exFilter?(s.workoutLogs||[]).filter(l=>l.exerciseId===exFilter):s.workoutLogs;
    return json(paginateDateCollection(filteredLogs,url),200,{},reqId);
   }
   if(url.pathname==='/v1/sessions')return json(paginateDateCollection(s.sessions,url),200,{},reqId);
   if(url.pathname==='/v1/checkins')return json(paginateDateCollection(s.checkins,url),200,{},reqId);
   if(url.pathname==='/v1/activity-logs')return json(paginateDateCollection(s.activityLogs,url),200,{},reqId);
   if(url.pathname==='/v1/notifications/preferences')return json({preferredWorkoutTime:null,...(s.notificationPreferences||{})},200,{},reqId);
   if(url.pathname==='/v1/entitlements')return json(await resolveEntitlements(env.DB,s,user,currDate,env),200,{},reqId);
   if(url.pathname==='/v1/meal-alternatives')return json({items:mealAlternatives(s,url.searchParams.get('mealId'))},200,{},reqId);
   if(url.pathname==='/v1/meal-component-alternatives'){
    const mealId=url.searchParams.get('mealId');
    const componentKey=url.searchParams.get('componentKey')||url.searchParams.get('key');
    const limit=url.searchParams.get('limit')==null?12:integer(url.searchParams.get('limit'),1,30,'limit');
    return json(mealComponentAlternatives(s,mealId,componentKey,limit),200,{},reqId);
   }
   if(url.pathname==='/v1/exercise-alternatives')return json({items:exerciseAlternatives(s,url.searchParams.get('dayIndex'),url.searchParams.get('exerciseId')).map(enrichExercise)},200,{},reqId);
   if(url.pathname==='/v1/plans')return json({items:s.planRefs||[]},200,{},reqId);
   if(url.pathname.startsWith('/v1/plans/')){
    const rest=url.pathname.slice(10);
    const groceryMatch=rest.match(/^([^/]+)\/grocery-list$/);
    const dayMatch=rest.match(/^([^/]+)\/days\/(\d{4}-\d{2}-\d{2})$/);
    const id=decodeURIComponent(groceryMatch?groceryMatch[1]:(dayMatch?dayMatch[1]:rest));
    let plan=s.plans.find(p=>p.id===id);
    if(!plan){
     const row=await env.DB.prepare('SELECT body FROM coaching_plans WHERE user_id=? AND plan_id=?').bind(user,id).first();
     if(row)plan=JSON.parse(row.body);
    }
    if(!plan)return errorJson('Nutrition plan not found.',404,reqId,{code:'PLAN_NOT_FOUND'});
    if(groceryMatch){
     const isPreview=url.searchParams.get('preview')==='true';
     if(env?.ENFORCE_PRO_ENTITLEMENTS==='true'&&!isPreview){
      await requireProOrConsumeQuota(env.DB,s,user,{feature:'grocery_list'},env);
     }
     const daysScope=url.searchParams.get('days')||'all';
     return json(getPlanGroceryList(s,plan,daysScope,currDate,{preview:isPreview}),200,{},reqId);
    }
    plan=enrichNutritionPlan(plan,s.profile||null);
    if(dayMatch){
     const day=plan.days.find(d=>d.date===dayMatch[2]);
     return day?json({planId:plan.id,targets:day.targets||plan.targets,day},200,{},reqId):errorJson('Specified calendar day not found in nutrition plan.',404,reqId,{code:'PLAN_DAY_NOT_FOUND'});
    }
    return json(plan,200,{},reqId);
   }
   if(url.pathname==='/v1/workout-plans')return json({items:s.workoutPlanRefs||[]},200,{},reqId);
   if(url.pathname.startsWith('/v1/workout-plans/')){
    const id=decodeURIComponent(url.pathname.slice(18));
    const enrichCtx={prefs:s.onboarding?.workoutPrefs||{},profile:s.profile||{},goal:s.profile?.goal||'maintain'};
    if(s.workoutPlan?.id===id)return json(enrichWorkoutPlan(s.workoutPlan,enrichCtx),200,{},reqId);
    const row=await env.DB.prepare('SELECT body FROM coaching_workout_plans WHERE user_id=? AND plan_id=?').bind(user,id).first();
    return row?json(enrichWorkoutPlan(JSON.parse(row.body),enrichCtx),200,{},reqId):errorJson('Workout plan not found.',404,reqId,{code:'WORKOUT_PLAN_NOT_FOUND'});
   }
   if(url.pathname==='/v1/sync/changes'){
    const after=cursor(url.searchParams.get('after'),'after');
    const afterSeq=url.searchParams.get('afterSeq')==null?null:cursor(url.searchParams.get('afterSeq'),'afterSeq');
    const useSeqFilter=afterSeq!=null&&afterSeq>0;
    const rows=await env.DB.prepare('SELECT revision,action,at FROM coaching_changes WHERE user_id=? AND revision>? ORDER BY revision LIMIT 100').bind(user,after).all();
    let deltas=[];
    let nextSeqCursor=afterSeq||0;
    let hasMoreDeltas=false;
    try{
     const outboxSql='SELECT seq,revision,entity_type,entity_id,op,at,payload FROM coaching_sync_outbox WHERE user_id=? AND '+(useSeqFilter?'seq>?':'revision>?')+' ORDER BY seq LIMIT 100';
     const outboxRows=await env.DB.prepare(outboxSql).bind(user,useSeqFilter?afterSeq:after).all();
     deltas=(outboxRows?.results||[]).map(r=>({
      seq:r.seq,revision:r.revision,entityType:r.entity_type,entityId:r.entity_id,op:r.op,at:r.at,payload:JSON.parse(r.payload)
     }));
     if(deltas.length)nextSeqCursor=deltas.at(-1).seq;
     hasMoreDeltas=deltas.length===100;
    }catch(error){if(!/no such table/i.test(error.message||''))throw error;}
    return json({
     items:rows.results,deltas,currentRevision:s.revision,
     nextCursor:rows.results.at(-1)?.revision||after,nextSeqCursor,
     hasMore:rows.results.length===100||hasMoreDeltas,resyncRequired:after>s.revision
    },200,{},reqId);
   }
  }

  if(request.method==='POST'&&url.pathname==='/v1/wearables/ingest'){
   if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return errorJson('Cross-origin write requests are forbidden.',403,reqId,{code:'ORIGIN_FORBIDDEN'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});
   const raw=await requestJson(request);
   const body=JSON.parse(raw);
   const key=request.headers.get('Idempotency-Key')||`wearable-${await canonicalCommandDigest(body)}`;
   if(!body||typeof body!=='object'||!Array.isArray(body.records)||body.records.length>100)return errorJson('Wearables payload must contain a records array with at most 100 items.',400,reqId,{code:'INVALID_WEARABLES_BATCH'});
   const digest=await canonicalCommandDigest(body);
   const prior=await env.DB.prepare('SELECT digest,response FROM coaching_requests WHERE user_id=? AND request_key=?').bind(user,key).first();
   if(prior){if(prior.digest!==digest)throw createApiError('Idempotency-Key was already used with a different request payload.',409,{code:'IDEMPOTENCY_KEY_REUSED_MISMATCH'});return json({...JSON.parse(prior.response),replayed:true},200,{'Idempotency-Replayed':'true'},reqId);}
   let next=structuredClone(s);
   let ingested=0;
   const skippedRecords=[];
   for(let i=0;i<body.records.length;i++){
    const rec=body.records[i];
    try{
     if(rec.type==='weight'){
      next=command(next,'weight',{date:rec.date,kg:rec.kg,source:rec.source||'wearable',externalRecordId:rec.externalRecordId||null,protectManual:true});
      if(!next._weightSkipped)ingested++;
      else skippedRecords.push({index:i,type:'weight',reason:'manual_or_duplicate_protected'});
     }else if(rec.type==='steps'||rec.type==='activity'){
      const beforeCount=(next.activityLogs||[]).length;
      const alreadyHad=rec.externalRecordId&&(next.activityLogs||[]).some(x=>x.externalRecordId===rec.externalRecordId);
      if(!alreadyHad){
       next=command(next,'activity',{date:rec.date,steps:rec.steps,activeEnergyKcal:rec.activeEnergyKcal,source:rec.source||'wearable',externalRecordId:rec.externalRecordId,preservePending:true});
       if((next.activityLogs||[]).length>=beforeCount)ingested++;
      }else{
       skippedRecords.push({index:i,type:rec.type,reason:'duplicate_external_record_id'});
      }
     }else if(rec.type==='cardio'){
      const alreadyHad=rec.externalRecordId&&(next.cardioLogs||[]).some(x=>x.externalRecordId===rec.externalRecordId);
      if(!alreadyHad){
       next=command(next,'cardio_log',{date:rec.date,modality:rec.modality,durationMinutes:rec.durationMinutes,intensity:rec.intensity||'moderate',distanceKm:rec.distanceKm,caloriesKcal:rec.caloriesKcal,notes:rec.notes,source:rec.source==='apple_health'?'apple_health':'health_connect',externalRecordId:rec.externalRecordId||null});
       ingested++;
      }else{
       skippedRecords.push({index:i,type:'cardio',reason:'duplicate_external_record_id'});
      }
     }
    }catch(recErr){
     skippedRecords.push({index:i,type:rec?.type||'unknown',code:recErr?.code||'VALIDATION_ERROR',reason:recErr?.message||'Record skipped'});
    }
   }
   if(ingested>0){
    // Preserve pending Coach adaptations across background wearable syncs so user approvals never fail with 409
    next.adaptations=structuredClone(s.adaptations||[]);
    for(const a of next.adaptations)if(a.status==='pending'&&a.baseRevision===s.revision)a.baseRevision=s.revision+1;
    next.revision=s.revision+1;
    await saveAccount(env.DB,user,next,s.revision,{key,digest,action:'wearable_ingest',payload:{count:ingested},previousState:s});
   }
   return json({revision:ingested>0?next.revision:s.revision,ingested,skippedCount:skippedRecords.length,skippedRecords},200,{},reqId);
  }

  if(request.method==='POST'&&url.pathname==='/v1/commands/batch'){
   if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return errorJson('Cross-origin write requests are forbidden.',403,reqId,{code:'ORIGIN_FORBIDDEN'});
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});

   const raw=await requestJson(request,MAX_BATCH_BYTES);
   const body=JSON.parse(raw);
   if(!body||Array.isArray(body)||!Number.isSafeInteger(body.baseRevision)||body.baseRevision<0||!Array.isArray(body.commands)||body.commands.length<1||body.commands.length>MAX_BATCH_COMMANDS){
    return errorJson('Batch command body must include integer baseRevision >= 0 and commands array (1 to 25 items).',400,reqId,{code:'INVALID_BATCH_ENVELOPE'});
   }

   const encoder=new TextEncoder();
   const prepared=[];
   for(let i=0;i<body.commands.length;i++){
    const item=body.commands[i];
    if(!item||Array.isArray(item)||typeof item!=='object'){
     return errorJson('Each batch command must be a JSON object with idempotencyKey, action, and payload.',400,reqId,{code:'INVALID_BATCH_ENVELOPE',fieldErrors:[{field:`commands[${i}]`,code:'INVALID_BATCH_ENVELOPE',message:'Batch command must be an object.'}]});
    }
    const itemKey=typeof item.idempotencyKey==='string'?item.idempotencyKey.trim():'';
    if(!itemKey||itemKey.length>100){
     return errorJson('Each batch command requires idempotencyKey (1..100 characters).',400,reqId,{code:'INVALID_BATCH_ENVELOPE',fieldErrors:[{field:`commands[${i}].idempotencyKey`,code:'IDEMPOTENCY_KEY_REQUIRED',message:'idempotencyKey (1..100 characters) is required.'}]});
    }
    if(typeof item.action!=='string'||!item.action.trim()||!item.payload||typeof item.payload!=='object'||Array.isArray(item.payload)){
     return errorJson('Each batch command requires string action and object payload.',400,reqId,{code:'INVALID_BATCH_ENVELOPE',fieldErrors:[{field:`commands[${i}]`,code:'INVALID_COMMAND_ENVELOPE',message:'String action and object payload are required.'}]});
    }
    const action=item.action.trim();
    const itemBytes=encoder.encode(JSON.stringify({action,payload:item.payload})).length;
    if(itemBytes>MAX_SINGLE_COMMAND_BYTES){
     return errorJson('Individual batch command exceeds the 40 KB limit.',413,reqId,{code:'PAYLOAD_TOO_LARGE',fieldErrors:[{field:`commands[${i}]`,code:'PAYLOAD_TOO_LARGE',message:'Command exceeds 40 KB limit.'}]});
    }
    const intentDigest=await canonicalCommandDigest({action,payload:item.payload});
    prepared.push({index:i,key:itemKey,action,payload:item.payload,intentDigest});
   }

   const uniqueKeys=[...new Set(prepared.map(p=>p.key))];
   const placeholders=uniqueKeys.map(()=>'?').join(',');
   const existingRows=await env.DB.prepare(`SELECT request_key,digest,response FROM coaching_requests WHERE user_id=? AND request_key IN (${placeholders})`).bind(user,...uniqueKeys).all();
   const existingByKey=new Map();
   for(const row of existingRows?.results||[]){
    existingByKey.set(row.request_key,{digest:row.digest,parsed:JSON.parse(row.response)});
   }

   // Fast full-batch timeout replay: if every command already committed with matching digest, return 200 immediately without a 409 round-trip.
   if(prepared.every(item=>{const prior=existingByKey.get(item.key);return prior&&prior.digest===item.intentDigest;})){
    const replayedResults=prepared.map(item=>{
     const prior=existingByKey.get(item.key).parsed;
     const affected=prior.affected||[];
     const primaryEntityId=affected.find(d=>d.entityType!=='coaching_review'&&d.entityType!=='food_day')?.entityId??affected[0]?.entityId??null;
     return {index:item.index,idempotencyKey:item.key,action:item.action,status:'replayed',revision:prior.revision,...(primaryEntityId!=null?{entityId:String(primaryEntityId)}:{}),affected};
    });
    const tz=s.profile?.timezone||'Africa/Cairo';
    return json({baseRevision:body.baseRevision,finalRevision:s.revision,serverNow:isoNow(),serverDate:currDate,timezone:tz,results:replayedResults,newlyUnlockedBadges:[]},200,{'Idempotency-Replayed':'true',ETag:`W/"rev-${s.revision}"`},reqId);
   }

   if(body.baseRevision!==s.revision){
    return errorJson('Account state has changed; sync and retry with the latest revision.',409,reqId,{
     code:'REVISION_CONFLICT',
     params:{expectedRevision:body.baseRevision,currentRevision:s.revision},
     currentRevision:s.revision,
     mergeHints:{
      expectedRevision:body.baseRevision,
      serverRevision:s.revision,
      syncChangesEndpoint:`/v1/sync/changes?after=${body.baseRevision}`,
      resolutionPolicy:'fetch_sync_deltas_then_rebase_or_retry'
     }
    });
   }

   const healthConsentWithdrawn=await isHealthConsentWithdrawn(env.DB,user);
   let workingState=structuredClone(s);
   const seenInBatch=new Map();
   const batchEntries=[];
   const pendingQuotas=[];
   const results=[];
   let profileNameUpdated=false;
   let pushMetaUpdated=false;

   for(const item of prepared){
    const priorDb=existingByKey.get(item.key);
    if(priorDb){
     if(priorDb.digest!==item.intentDigest){
      results.push({index:item.index,idempotencyKey:item.key,action:item.action,status:'failed_terminal',error:{code:'IDEMPOTENCY_KEY_REUSED_MISMATCH',message:'Idempotency-Key was already used with a different request payload.',params:{},retryable:false}});
     }else{
      const parsed=priorDb.parsed;
      const affected=parsed.affected||[];
      const primaryEntityId=affected.find(d=>d.entityType!=='coaching_review'&&d.entityType!=='food_day')?.entityId??affected[0]?.entityId??null;
      results.push({index:item.index,idempotencyKey:item.key,action:item.action,status:'replayed',revision:parsed.revision,...(primaryEntityId!=null?{entityId:String(primaryEntityId)}:{}),affected});
     }
     continue;
    }
    const priorBatch=seenInBatch.get(item.key);
    if(priorBatch){
     if(priorBatch.digest!==item.intentDigest){
      results.push({index:item.index,idempotencyKey:item.key,action:item.action,status:'failed_terminal',error:{code:'IDEMPOTENCY_KEY_REUSED_MISMATCH',message:'Idempotency-Key was already used with a different request payload.',params:{},retryable:false}});
     }else{
      results.push({index:item.index,idempotencyKey:item.key,action:item.action,status:'replayed',revision:priorBatch.revision,...(priorBatch.entityId!=null?{entityId:priorBatch.entityId}:{}),affected:priorBatch.affected});
     }
     continue;
    }

    try{
     const stepDate=localDate(clockNow(),workingState.profile?.timezone||s.profile?.timezone||'Africa/Cairo');
     const nextState=await executeCommandStep(env,user,workingState,item.action,item.payload,stepDate,healthConsentWithdrawn,pendingQuotas);
     const itemAt=isoNow();
     const itemDeltas=deriveSyncDeltas(nextState,item.action,item.payload,itemAt,workingState);
     const primaryEntityId=itemDeltas.find(d=>d.entityType!=='coaching_review'&&d.entityType!=='food_day')?.entityId??itemDeltas[0]?.entityId??null;
     const entityIdStr=primaryEntityId!=null?String(primaryEntityId):null;
     batchEntries.push({key:item.key,digest:item.intentDigest,action:item.action,payload:item.payload,revision:nextState.revision,at:itemAt,deltas:itemDeltas});
     seenInBatch.set(item.key,{digest:item.intentDigest,revision:nextState.revision,entityId:entityIdStr,affected:itemDeltas});
     results.push({index:item.index,idempotencyKey:item.key,action:item.action,status:'applied',revision:nextState.revision,...(entityIdStr!=null?{entityId:entityIdStr}:{}),affected:itemDeltas});
     if(item.action==='profile_update'&&item.payload?.name!==undefined&&nextState.profile?.name)profileNameUpdated=true;
     if(['timezone','generate','profile_update'].includes(item.action)&&nextState.profile?.timezone)pushMetaUpdated=true;
     workingState=nextState;
    }catch(err){
     if((!err.status&&(err instanceof TypeError||err instanceof ReferenceError))||/D1_ERROR|SQLITE|no such table/i.test(err.message||'')||(err.status&&err.status>=500)||err.retryable===true){
      throw err;
     }
     results.push({
      index:item.index,
      idempotencyKey:item.key,
      action:item.action,
      status:'failed_terminal',
      error:{
       code:err.code||'VALIDATION_ERROR',
       message:err.message||'The request payload failed validation.',
       params:err.params||{},
       ...(err.fieldErrors?{fieldErrors:err.fieldErrors}:{}),
       retryable:false
      }
     });
    }
   }

   let badgeEval={newlyUnlockedBadges:[]};
   if(batchEntries.length>0){
    try{
     await saveAccount(env.DB,user,workingState,s.revision,{batchEntries,previousState:s});
    }catch(saveErr){
     if(saveErr?.code==='CONFLICT'){
      const fresh=await loadAccount(env.DB,user);
      return errorJson('Account state has changed; sync and retry with the latest revision.',409,reqId,{
       code:'REVISION_CONFLICT',
       params:{expectedRevision:body.baseRevision,currentRevision:fresh.revision},
       currentRevision:fresh.revision,
       mergeHints:{
        expectedRevision:body.baseRevision,
        serverRevision:fresh.revision,
        syncChangesEndpoint:`/v1/sync/changes?after=${body.baseRevision}`,
        resolutionPolicy:'fetch_sync_deltas_then_rebase_or_retry'
       }
      });
     }
     throw saveErr;
    }
    if(profileNameUpdated&&workingState.profile?.name){
     await env.DB.prepare('UPDATE coaching_users SET display_name=?, updated_at=? WHERE user_id=?').bind(workingState.profile.name,isoNow(),user).run().catch(()=>{});
    }
    if(pushMetaUpdated&&workingState.profile?.timezone){
     await env.DB.prepare('UPDATE coaching_push_tokens SET timezone=?, locale=COALESCE(?,locale), updated_at=? WHERE user_id=?').bind(workingState.profile.timezone,workingState.profile.locale||null,isoNow(),user).run().catch(()=>{});
    }
    for(const q of pendingQuotas)await incrementQuotaUsage(env.DB,user,q.quotaKey,q.windowKey).catch(()=>{});
    badgeEval=await syncAndEvaluateBadges(env.DB,workingState,user,clockNow()).catch(()=>({newlyUnlockedBadges:[]}));
   }

   const tz=workingState.profile?.timezone||s.profile?.timezone||'Africa/Cairo';
   return json({
    baseRevision:body.baseRevision,
    finalRevision:workingState.revision,
    serverNow:isoNow(),
    serverDate:localDate(clockNow(),tz),
    timezone:tz,
    results,
    newlyUnlockedBadges:badgeEval.newlyUnlockedBadges
   },200,{ETag:`W/"rev-${workingState.revision}"`},reqId);
  }

  if(request.method!=='POST'||url.pathname!=='/v1/commands')return errorJson('API endpoint not found.',404,reqId,{code:'ROUTE_NOT_FOUND'});
  if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return errorJson('Cross-origin write requests are forbidden.',403,reqId,{code:'ORIGIN_FORBIDDEN'});
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return errorJson('Content-Type must be application/json.',415,reqId,{code:'UNSUPPORTED_MEDIA_TYPE'});

  const raw=await requestJson(request);
  const body=JSON.parse(raw),key=request.headers.get('Idempotency-Key');
  if(!body||Array.isArray(body)||typeof body.action!=='string'||!Number.isSafeInteger(body.revision)||body.revision<0||!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))return errorJson('Command body must include integer revision >= 0, string action, and object payload.',400,reqId,{code:'INVALID_COMMAND_ENVELOPE'});
  if(!key||key.length>100)return errorJson('Idempotency-Key header (1..100 characters) is required.',400,reqId,{code:'IDEMPOTENCY_KEY_REQUIRED'});

  // Enforce withdrawn health_data_processing consent lock on personalized calculation & cycle health commands
  const healthConsentWithdrawn=HEALTH_CONSENT_GATED_ACTIONS.has(body.action)&&await isHealthConsentWithdrawn(env.DB,user);
  if(healthConsentWithdrawn){
   return errorJson('Active health_data_processing consent is required to generate plans or compute coaching reviews.',403,reqId,{code:'HEALTH_CONSENT_REQUIRED'});
  }

  // Idempotency digest excludes `revision` so timeout + rebase replay succeeds cleanly while still recognizing legacy digests.
  const rawDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const legacyCanonDigest=await canonicalCommandDigest(body);
  const intentDigest=await canonicalCommandDigest({action:body.action,payload:body.payload});

  const previous=await env.DB.prepare('SELECT digest,response FROM coaching_requests WHERE user_id=? AND request_key=?').bind(user,key).first();
  if(previous){
   if(previous.digest!==intentDigest&&previous.digest!==rawDigest&&previous.digest!==legacyCanonDigest){
    return errorJson('Idempotency-Key was already used with a different request payload.',409,reqId,{code:'IDEMPOTENCY_KEY_REUSED_MISMATCH',currentRevision:s.revision});
   }
   const latestState=await loadAccount(env.DB,user);
   const parsedReceipt=JSON.parse(previous.response);
   if(wantsMinimalResponse(request,url)){
    return json({
     ...presentReceipt({...latestState,_lastReceipt:{...parsedReceipt,affected:parsedReceipt.affected||[]}},body.action,body.payload,true),
     commandReceipt:{revision:parsedReceipt.revision,action:body.action,replayed:true,at:parsedReceipt.at}
    },200,{'Idempotency-Replayed':'true'},reqId);
   }
   return json({...present(latestState),commandReceipt:{revision:parsedReceipt.revision,replayed:true}},200,{'Idempotency-Replayed':'true'},reqId);
  }

  if(body.revision!==s.revision){
   return errorJson('Account state has changed; sync and retry with the latest revision.',409,reqId,{
    code:'REVISION_CONFLICT',
    params:{expectedRevision:body.revision,currentRevision:s.revision},
    currentRevision:s.revision,
    mergeHints:{
     expectedRevision:body.revision,
     serverRevision:s.revision,
     syncChangesEndpoint:`/v1/sync/changes?after=${body.revision}`,
     resolutionPolicy:'fetch_sync_deltas_then_rebase_or_retry'
    }
   });
  }

  const singleQuotas=[];
  const next=await executeCommandStep(env,user,s,body.action,body.payload,currDate,false,singleQuotas);
  await saveAccount(env.DB,user,next,s.revision,{key,digest:intentDigest,action:body.action,payload:body.payload,previousState:s});
  for(const q of singleQuotas)await incrementQuotaUsage(env.DB,user,q.quotaKey,q.windowKey).catch(()=>{});
  if(body.action==='profile_update'&&body.payload?.name!==undefined&&next.profile?.name){
   await env.DB.prepare('UPDATE coaching_users SET display_name=?, updated_at=? WHERE user_id=?').bind(next.profile.name,isoNow(),user).run().catch(()=>{});
  }
  if(['timezone','generate','profile_update'].includes(body.action)&&next.profile?.timezone){
   await env.DB.prepare('UPDATE coaching_push_tokens SET timezone=?, locale=COALESCE(?,locale), updated_at=? WHERE user_id=?').bind(next.profile.timezone,next.profile.locale||null,isoNow(),user).run().catch(()=>{});
  }
  const badgeEval=await syncAndEvaluateBadges(env.DB,next,user,clockNow()).catch(()=>({newlyUnlockedBadges:[]}));

  if(wantsMinimalResponse(request,url)){
   return json(presentReceipt(next,body.action,body.payload,false,{newlyUnlockedBadges:badgeEval.newlyUnlockedBadges}),200,{ETag:`W/"rev-${next.revision}"`},reqId);
  }
  return json({...present({...next,plans:next.plans.filter(p=>p.id===next.active_plan_id)}),newlyUnlockedBadges:badgeEval.newlyUnlockedBadges},200,{ETag:`W/"rev-${next.revision}"`},reqId);
 }catch(error){
  if(!error.status&&(error instanceof TypeError||error instanceof ReferenceError)){
   logEvent('error','unhandled_runtime_error',{requestId:reqId,path:url.pathname,method:request.method,status:500,details:{name:error.name}});
   return errorJson('Unexpected internal server error; retry shortly.',500,reqId,{code:'INTERNAL_ERROR',retryable:true});
  }
  if(/D1_ERROR|SQLITE|no such table/i.test(error.message||'')){
   logEvent('error','database_operation_failed',{requestId:reqId,path:url.pathname,method:request.method,status:503});
   return errorJson('Unable to persist data right now; retry shortly.',503,reqId,{code:'DATABASE_ERROR',retryable:true});
  }
  const status=error.status||400;
  const msg=error instanceof SyntaxError?'Malformed JSON request body.':error.message||'The request payload failed validation.';
  const extraHeaders=status===429&&error.params?.retryAfterSeconds?{'Retry-After':String(error.params.retryAfterSeconds)}:{};
  return errorJson(msg,status,reqId,{
   code:error.code||(error instanceof SyntaxError?'INVALID_JSON':undefined),
   params:error.params,
   fieldErrors:error.fieldErrors,
   retryable:error.retryable,
   details:error.details,
   currentRevision:error.currentRevision,
   mergeHints:error.mergeHints
  },extraHeaders);
 }
}};
