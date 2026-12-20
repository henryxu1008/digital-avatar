import type {StudentSkill} from './student-skills.ts';
import {packageRuntimeText} from './skill-package.ts';
export const isInstructionSkill=(skill:Pick<StudentSkill,'kind'>)=>skill.kind==='builtin'||skill.kind==='prompt';
export function grsaiSkillInstruction(skill:(Pick<StudentSkill,'id'|'name'|'description'|'kind'|'config'> & Partial<Pick<StudentSkill,'skillPackage'>>)|undefined,query?:string){
 if(!skill||!isInstructionSkill(skill))return '';
 if(skill.skillPackage){const text=packageRuntimeText(skill.skillPackage,query);return text?skill.name+'：'+text:''}
 if(skill.config&&skill.config!=='平台内置样例')return skill.name+'：'+skill.config;
 if(skill.id==='builtin-outline')return '学习提纲整理：根据用户主题整理学习目标、核心知识点、学习顺序和练习建议。信息不足时说明需要补充的内容。';
 return skill.name+'：'+skill.description;
}
