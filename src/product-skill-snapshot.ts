import type {Store} from './identity.ts';
import type {StudentSkill} from './student-skills.ts';
import {grsaiSkillInstruction,isInstructionSkill} from './grsai-skill-text.ts';

export type ProductSkillSnapshot={id:string;name:string;instruction:string;version:string};
type InstructionSource=Pick<StudentSkill,'id'|'name'|'description'|'kind'|'config'>;
function version(id:string,name:string,instruction:string){
 let hash=2166136261;
 for(const ch of JSON.stringify([id,name,instruction])){hash^=ch.codePointAt(0)!;hash=Math.imul(hash,16777619)}
 return (hash>>>0).toString(16).padStart(8,'0');
}
export function snapshotProductSkill(k:InstructionSource|undefined):ProductSkillSnapshot|undefined{
 if(!k||!isInstructionSkill(k))return;
 const instruction=grsaiSkillInstruction(k);
 if(!instruction.trim())return;
 return {id:k.id,name:k.name,instruction,version:version(k.id,k.name,instruction)};
}
export function validProductSkillSnapshot(p:ProductSkillSnapshot|undefined,id:string){
 return !!p&&p.id===id&&typeof p.name==='string'&&typeof p.instruction==='string'&&typeof p.version==='string'&&
  !!p.name.trim()&&p.name.length<=80&&!!p.instruction.trim()&&p.instruction.length<=12100&&
  p.version===version(p.id,p.name,p.instruction);
}
export function productSkillInstruction(p:{skillId:string;skillSnapshot?:ProductSkillSnapshot},skill:InstructionSource|undefined){
 if(p.skillSnapshot)return validProductSkillSnapshot(p.skillSnapshot,p.skillId)?p.skillSnapshot.instruction:'';
 return skill?.id===p.skillId?grsaiSkillInstruction(skill):'';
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
