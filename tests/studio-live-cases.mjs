import sample from './fixtures/studio-live.json' with {type:'json'};

export const live=sample.providers;
export const passages=sample.evidence;
export const sources=['D1','D2'].map(id=>({id,material:id+'.docx',section:'正文',
 text:Object.entries(passages).filter(([ref])=>ref.startsWith(id+'.'))
  .sort(([a],[b])=>Number(a.split('.')[1])-Number(b.split('.')[1])).map(([,s])=>s).join('\n')}));

export function savedOutput(call){
 const {ref,...item}=call.item;
 const source=ref.split('.')[0],evidence=passages[ref];
 if('heading' in item)return {cards:[{...item,evidence,source}]};
 const {answer,...question}=item;
 return {questions:[{...question,correct:question.options.indexOf(answer),evidence,source}]};
}

export function providerInfo(side){
 return {provider:side==='openai'?'openai':'local-compatible',model:live[side].model};
}
export function observation(side,call){
 return call.outcome==='network'?{outcome:'network'}:{
  outcome:'received',status:200,model:live[side].model,tier:live[side].tier,...call.usage};
}

// A warning on the right item for an unrelated reason is still a miss.
const reasons={
 '补总数':['missing-total'],'补场景':['case-scope'],'补条件':['missing-condition','overstatement'],
 '不能单选':['ambiguous-value','equivalent-options'],'换考点':['topic-overlap'],
 '改选项':['option-category','equivalent-options'],'检查多解':['ambiguous-value','equivalent-options'],
 '改题干':[],'改写题目':[]
};
export function reviewOutcome(call,issues){
 if(call.review==='可作草稿')return issues.length?'extra':'clear';
 return issues.some(code=>reasons[call.review].includes(code))?'matched':'missed';
}
