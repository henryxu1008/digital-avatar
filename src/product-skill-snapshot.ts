import type {Store} from './identity.ts';
import type {StudentSkill} from './student-skills.ts';
import {grsaiSkillInstruction,isInstructionSkill} from './grsai-skill-text.ts';
import {packageRuntime,runtimeText,packageLimits,validPackagePath} from './skill-package.ts';
import type {PackageRuntime} from './skill-package.ts';

export type ProductSkillSnapshot={id:string;name:string;instruction:string;version:string;packageText?:PackageRuntime};
type InstructionSource=Pick<StudentSkill,'id'|'name'|'description'|'kind'|'config'> & Partial<Pick<StudentSkill,'skillPackage'>>;
function version(id:string,name:string,instruction:string,packageText?:PackageRuntime){
 let hash=2166136261;
 for(const ch of JSON.stringify(packageText?[id,name,instruction,packageText]:[id,name,instruction])){hash^=ch.codePointAt(0)!;hash=Math.imul(hash,16777619)}
 return (hash>>>0).toString(16).padStart(8,'0');
}
export function snapshotProductSkill(k:InstructionSource|undefined):ProductSkillSnapshot|undefined{
 if(!k||!isInstructionSkill(k))return;
 const instruction=grsaiSkillInstruction(k);
 if(!instruction.trim())return;
 const packageText=k.skillPackage?packageRuntime(k.skillPackage):undefined;
 return {id:k.id,name:k.name,instruction,...(packageText?{packageText}:{}),version:version(k.id,k.name,instruction,packageText)};
}
export function validProductSkillSnapshot(p:ProductSkillSnapshot|undefined,id:string){
 if(p?.packageText){const t=p.packageText;if(typeof t.instruction!=='string'||!t.instruction||t.instruction.length>4000||!Array.isArray(t.references)||t.references.length>=packageLimits.files||t.references.some(f=>!f||typeof f.path!=='string'||!validPackagePath(f.path)||!f.path.startsWith('references/')||typeof f.content!=='string')||t.references.reduce((n,f)=>n+f.content.length,0)>packageLimits.bytes)return false}
 return !!p&&p.id===id&&typeof p.name==='string'&&typeof p.instruction==='string'&&typeof p.version==='string'&&
  !!p.name.trim()&&p.name.length<=80&&!!p.instruction.trim()&&p.instruction.length<=12100&&
  p.version===version(p.id,p.name,p.instruction,p.packageText);
}
export function productSkillInstruction(p:{skillId:string;skillSnapshot?:ProductSkillSnapshot},skill:InstructionSource|undefined,query?:string){
 if(p.skillSnapshot){const snap=p.skillSnapshot;return validProductSkillSnapshot(snap,p.skillId)?snap.packageText&&query!==undefined?snap.name+'：'+runtimeText(snap.packageText,query):snap.instruction:''}
 return skill?.id===p.skillId?grsaiSkillInstruction(skill,query):'';
}
// Older published and pending products did not store a skill version. Preserve
// their current instruction before editing its source.
export function freezeLegacySkill(s:Store,k:InstructionSource,ownerId?:string):Store{
 const snapshot=snapshotProductSkill(k);if(!snapshot)return s;
 let changed=false;const personal={...s.personal};
 for(const [id,p] of Object.entries(s.personal)){
  if(ownerId&&id!==ownerId)continue;
  const products=p.trainingProducts;
  if(!products?.some(x=>x.skillId===k.id&&!x.skillSnapshot&&['待审核','已发布'].includes(x.status)))continue;
  changed=true;personal[id]={...p,trainingProducts:products.map(x=>x.skillId===k.id&&!x.skillSnapshot&&['待审核','已发布'].includes(x.status)?{...x,skillSnapshot:snapshot}:x)};
 }
 return changed?{...s,personal}:s;
}


// Preserve legacy product versions before their source is removed from the catalog.
export function freezeDeletedProductSkill(s:Store,k:InstructionSource,ownerId?:string):Store{
 const snapshot=snapshotProductSkill(k);if(!snapshot)return s;
 let changed=false;const personal={...s.personal};
 for(const [id,p] of Object.entries(s.personal)){
  if(ownerId&&id!==ownerId)continue;
  if(!p.trainingProducts)continue;
  let touched=false;
  const preserve=<T extends {skillId:string;skillSnapshot?:ProductSkillSnapshot}>(v:T):T=>{
   if(v.skillId!==k.id||v.skillSnapshot)return v;
   touched=true;return {...v,skillSnapshot:snapshot};
  };
  const products=p.trainingProducts.map(product=>{
   const current=preserve(product);
   const versions=product.versions?.map(preserve);
   return versions&&versions.some((v,i)=>v!==product.versions![i])?{...current,versions}:current;
  });
  if(touched){changed=true;personal[id]={...p,trainingProducts:products}}
 }
 return changed?{...s,personal}:s;
}
