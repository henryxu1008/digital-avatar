import type {Store} from './identity';

export const defaultSoul={identity:'学习伙伴',values:'准确、尊重、独立思考',style:'清晰、循序渐进',boundaries:'尊重隐私；不伪造事实或代替本人完成考核。'};
export type AvatarPersonality=typeof defaultSoul;
export type PersonalitySnapshot=AvatarPersonality&{version:string};

export function personalitySnapshot(a:Partial<AvatarPersonality>):PersonalitySnapshot{
 const soul={identity:a.identity?.trim()||defaultSoul.identity,values:a.values?.trim()||defaultSoul.values,style:a.style?.trim()||defaultSoul.style,boundaries:a.boundaries?.trim()||defaultSoul.boundaries};
 // The full fields are retained for review and equality checks.
 let hash=2166136261;
 for(const ch of JSON.stringify(soul)){hash^=ch.codePointAt(0)!;hash=Math.imul(hash,16777619)}
 return {...soul,version:(hash>>>0).toString(16).padStart(8,'0')};
}
export function validPersonality(p:PersonalitySnapshot|undefined){
 return !!p&&Object.keys(defaultSoul).every(k=>typeof p[k as keyof AvatarPersonality]==='string'&&!!p[k as keyof AvatarPersonality].trim()&&p[k as keyof AvatarPersonality].length<=1000)&&personalitySnapshot(p).version===p.version;
}
export function samePersonality(a:PersonalitySnapshot,b:PersonalitySnapshot){
 return a.identity===b.identity&&a.values===b.values&&a.style===b.style&&a.boundaries===b.boundaries;
}
export function personalityInstruction(p:AvatarPersonality){
 return ['身份设定：'+p.identity,'价值观：'+p.values,'沟通风格：'+p.style,'行为边界：'+p.boundaries].join('\n');
}
export function productPersonality(s:Store,ownerId:string,product:{avatarId:number;personality?:PersonalitySnapshot}){
 return product.personality||personalitySnapshot(s.personal[ownerId]?.avatars.find(a=>a.id===product.avatarId)||{});
}
