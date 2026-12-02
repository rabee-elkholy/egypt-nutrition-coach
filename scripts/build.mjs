import {build} from 'esbuild';
import {mkdir,rm,cp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';

const RUNTIME_EVIDENCE_IDS=new Set(['fdc:1092','fdc:1091','fdc:1089']);

const slimRuntimeJsonPlugin={
 name:'slim-runtime-nutrition-json',
 setup(b){
  b.onLoad({filter:/planning-library\.json$/},async args=>{
   const raw=JSON.parse(await readFile(args.path,'utf8'));
   for(const ing of Object.values(raw.ingredients||{})){
    if(ing.nutrient_evidence){
     const slimEv={};
     for(const id of RUNTIME_EVIDENCE_IDS){
      if(ing.nutrient_evidence[id]?.value!=null)slimEv[id]={value:ing.nutrient_evidence[id].value};
     }
     ing.nutrient_evidence=slimEv;
    }
    delete ing.notes;
    delete ing.regional_basis;
   }
   return {contents:JSON.stringify(raw),loader:'json'};
  });
  b.onLoad({filter:/[\\/]data[\\/]index\.json$/},async args=>{
   const raw=JSON.parse(await readFile(args.path,'utf8'));
   const slim=raw.map(item=>({
    id:item.id,
    name:item.name,
    english:item.english,
    names:item.names,
    name_presentation:item.name_presentation?{display_name:item.name_presentation.display_name,source_title:item.name_presentation.source_title}:undefined,
    status:item.status,
    source:item.source,
    kind:item.kind,
    beverage:item.beverage,
    state:item.state,
    categories:item.categories,
    consumer_categories:item.consumer_categories,
    basis:item.basis,
    basis_label:item.basis_label,
    quantity_basis:item.quantity_basis,
    volume_evidence:item.volume_evidence,
    portion_units:item.portion_units,
    macros:item.macros,
    is_noisy_usda:item.is_noisy_usda
   }));
   return {contents:JSON.stringify(slim),loader:'json'};
  });
  b.onLoad({filter:/[\\/]data[\\/]recipe_estimates\.json$/},async args=>{
   const raw=JSON.parse(await readFile(args.path,'utf8'));
   const slim=raw.map(e=>({
    id:e.id,
    name_ar:e.name_ar,
    aliases:e.aliases,
    preparation:e.preparation,
    servings:e.servings,
    approval:e.approval,
    quality:e.quality,
    review_scope:e.review_scope,
    assumptions:e.assumptions,
    quantity_basis:e.quantity_basis,
    calculation:e.calculation?.nutrients?{
     nutrients:{
      'fdc:1079':e.calculation.nutrients['fdc:1079']??null,
      'fdc:1258':e.calculation.nutrients['fdc:1258']??null,
      'fdc:1093':e.calculation.nutrients['fdc:1093']??null,
      'fdc:2000':e.calculation.nutrients['fdc:2000']??null
     }
    }:undefined,
    ingredients:e.ingredients?.map(i=>({
     key:i.key,
     food_id:i.food_id,
     name_ar:i.name_ar,
     grams:i.grams,
     state:i.state,
     source_id:i.source_id
    }))
   }));
   return {contents:JSON.stringify(slim),loader:'json'};
  });
 }
};

await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});
await build({entryPoints:['server/worker.mjs'],outfile:'dist/server/index.js',bundle:true,format:'esm',platform:'browser',external:['node:async_hooks'],target:'es2022',charset:'utf8',minify:true,plugins:[slimRuntimeJsonPlugin]});
await build({entryPoints:['server/cloudflare-entry.mjs'],outfile:'dist/server/cloudflare.js',bundle:true,format:'esm',platform:'browser',external:['node:async_hooks'],target:'es2022',charset:'utf8',minify:true,plugins:[slimRuntimeJsonPlugin]});
await cp('drizzle','dist/drizzle',{recursive:true});
await writeFile('dist/server/wrangler.json',JSON.stringify({name:'curafit-api',main:'index.js',compatibility_date:'2025-10-11',compatibility_flags:['nodejs_als'],d1_databases:[{binding:'DB',database_name:'coaching',database_id:'local',migrations_dir:'../drizzle'}]}));
console.log('Built CuraFit KMM API Worker and schema migrations (slimmed nutrition JSON runtime).');
