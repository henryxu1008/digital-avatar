export type GuideSection='steps'|'references'|'criteria'|'notes';
export type GuideFields={guide:string;references:string;acceptance:string};
export type GuideStep={title:string;body:string};

const headings:Record<string,GuideSection>={'实验步骤':'steps','实验指导':'steps','参考资料':'references','验收标准':'criteria','完成奖励':'notes'};
/** Preserve free-form instructions while separating headings pasted into a single field. */
export function splitGuideSections(fields:GuideFields):Record<GuideSection,string>{
 const sections:Record<GuideSection,string[]>={steps:[],references:[],criteria:[],notes:[]};
 for(const [initial,text] of [['steps',fields.guide],['references',fields.references],['criteria',fields.acceptance]] as const){
  let current:GuideSection=initial,lines:string[]=[];
  const flush=()=>{const value=lines.join('\n').trim();if(value&&!sections[current].some(v=>v===value||v.includes(value)))sections[current].push(value);lines=[]};
  for(const line of (text||'').split(/\r?\n/)){
   const key=line.trim().replace(/^#{1,6}\s*/,'').replace(/[：:]$/,'');
   if(Object.hasOwn(headings,key)){flush();current=headings[key]}else lines.push(line);
  }
  flush();
 }
 return {steps:sections.steps.join('\n\n'),references:sections.references.join('\n\n'),criteria:sections.criteria.join('\n\n'),notes:sections.notes.join('\n\n')};
}
/** Only promote explicit numbered headings; keep all other text in its original order. */
export function guideSteps(text:string):GuideStep[]{
 const lines=text.split(/\r?\n/),steps:GuideStep[]=[];
 let body:string[]=[];
 const flush=()=>{if(steps.length)steps[steps.length-1].body=body.join('\n').trim();body=[]};
 for(const line of lines){
  const match=line.trim().match(/^(?:[一二三四五六七八九十]+[、．.]|\d+[、．.]\s*)(.+)$/);
  if(match){flush();steps.push({title:match[1].trim(),body:''})}
  else if(steps.length)body.push(line);
  else if(line.trim())return [];
 }
 flush();return steps;
}