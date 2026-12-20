import type {StudentSkill} from './student-skills.ts';
export function grsaiSkillInstruction(skill:StudentSkill|undefined){
 if(!skill||skill.kind!=='builtin')return '';
 if(skill.config&&skill.config!=='平台内置样例')return skill.name+'：'+skill.config;
 if(skill.id==='builtin-outline')return '学习提纲整理：根据用户主题整理学习目标、核心知识点、学习顺序和练习建议。信息不足时说明需要补充的内容。';
 return skill.name+'：'+skill.description;
}
