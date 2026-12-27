import assert from 'node:assert/strict';
import test from 'node:test';
import {studioItem,studioStep,courseUsageUnits} from '../shared/studio-batch.mjs';
import {studioResponse,studioReferenceIssue} from '../server/studio-response.mjs';
import {screenStudioItem} from '../shared/studio-quality.mjs';
import {studioPrice} from '../server/teaching/studio-cost.ts';
import {classifyStudio,studioJudge} from '../server/studio-review.mjs';
import {studioTopics} from '../server/studio-topics.mjs';
import sample from './fixtures/studio-reviewed.json' with {type:'json'};
import postgres from './fixtures/studio-postgres.json' with {type:'json'};
import python from './fixtures/studio-python.json' with {type:'json'};
import {live,savedOutput,sources,reviewOutcome} from './studio-live-cases.mjs';

const courses={pg:postgres,py:python};
const stored=(name,id)=>sample.runs[name].find(r=>r.id===String(id)).verdict;
const provider={kind:'cloud-compatible',model:sample.generator,inputRate:'0.1',outputRate:'0.2'};
const stepItem=(row,lesson)=>{
 const [id,n]=row.ref.split('.');
 const evidence=lesson.sources.find(s=>s.id===id).text.split('\n')[Number(n)-1];
 assert.ok(evidence);
 const {ref,...raw}=row.raw;
 return row.options?{question:raw.question,explanation:raw.explanation,answer:raw.answer,options:row.options,evidence}:
  {heading:raw.heading,text:raw.text,evidence};
};

// No live calls. Only the original Python queue capture contains the blind
// option index. Never infer an index from a stored high-level judgment.
test('Both real courses replay all sixteen items in order, with original answers, evidence and history',async()=>{
 for(const [side,{entries,units,rubric}] of Object.entries(sample.courses)){
  let prior=[],points=0;
  const lesson=courses[side];
  assert.equal(entries.length,8);
  for(let batch=1;batch<=4;batch++){
   const kind=batch%2?'自测题':'记忆闪卡',titles=[];
   const plan={id:'task-'+batch,count:2,kind,sources:lesson.sources,goal:'',avoidQuestion:''};
   const completed=[];
   const rows=entries.filter(r=>r.batch===batch);
   assert.deepEqual(rows.map(r=>r.step),[1,2]);
   for(const row of rows){
    const history=studioTopics(prior.filter(r=>Number(r.batch.slice(5))%2===batch%2),plan);
    assert.equal(history.prior.length,row.history);
    assert.equal(row.history,batch<3?0:2);
    const input=studioStep(plan,titles);
    const structured=studioResponse({STUDIO_BATCH_SCHEMA_MODEL_IDS:'9'},provider,9,input,
     {plan,openAI:true,earlierTopics:history.prompt});
    assert.deepEqual(JSON.parse(structured.input).earlierTopics??[],history.prompt);
    const key=row.options?'questions':'cards';
    const raw=structured.normalize(JSON.stringify({[key]:[row.raw]}));
    assert.ok(raw);
    assert.equal(studioReferenceIssue(JSON.parse(raw),!row.options),undefined);
    const parsed=studioItem(input,raw),item=stepItem(row,lesson);
    assert.equal(parsed.evidence,item.evidence);
    if(row.options){
     assert.equal(parsed.answer,item.answer);
     assert.deepEqual(parsed.options.sort(),[...row.options].sort());
    }else assert.equal(parsed.text,item.text);
    assert.equal(history.repeats(item),false);
    if(rubric===4){
     const verdict=await classifyStudio(item,history.prior,async request=>{
      const payload=JSON.parse(request.input[1].content);
      if(row.options){
       assert.deepEqual(payload.candidate,{question:item.question,options:item.options});
       assert.ok(!('evidence' in payload));
      }
      return {status:'completed',model:studioJudge,output:[{type:'function_call',name:'select_choice',
       arguments:JSON.stringify({choice:row.choice})}]};
     });
     assert.equal(verdict,row.review);
    }
    assert.equal(courseUsageUnits(provider,row.generation.input,row.generation.output),row.units);
    points+=row.units;
    titles.push(item.question??item.heading);
    completed.push(studioTopics([],plan).append(item)[0]);
   }
   prior.push(...completed);
  }
  assert.equal(points,units);
 }
});

test('Captured PostgreSQL control results and untouched Python controls are distinct from free generation',t=>{
 for(const [name,lesson] of Object.entries(courses)){
  const rows=sample.runs[name+'-judgments-v4'];
  assert.equal(rows.length,12);
  assert.equal(rows.length,lesson.controls.length);
  // The calibration subset ran before the remaining examples. Match by
  // sample ID, independently of dispatch order, and reject any gap.
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  lesson.controls.forEach((control,i)=>assert.equal(stored(name+'-judgments-v4',i+1),control.expected));
  t.diagnostic(name+' | recorded rubric matches 12/12');
 }
 // Preserve the historical miss as well as the actual subsequent result.
 assert.equal(sample.courses.pg.entries[0].review,'pass');
 assert.equal(stored('pg-recheck-v3',1),'pass');
 assert.equal(stored('pg-recheck-v4',1),'ambiguous');
 assert.equal(stored('pg-judgments-v3',3),'pass');
 assert.equal(stored('pg-judgments-v4',3),'missing');
 const item=stepItem(sample.courses.py.entries[0],python);
 assert.ok(screenStudioItem(item).issues.includes('option-category'));
 assert.ok(!screenStudioItem({...item,question:'哪种操作与拷贝和排序有关？'}).issues.includes('option-category'));
});

test('Blind review complements the original checks without turning an unrelated flag into a match',()=>{
 const seen=new Map(),missed=[],extra=[];
 let original=0,matched=0;
 for(const c of live.openai.calls.filter(c=>c.item)){
  const raw=savedOutput(c),earlier=seen.get(c.batch)??[];
  const item=studioItem({sources,kind:raw.cards?'记忆闪卡':'自测题'},JSON.stringify(raw));
  const verdict=stored('calibration-v4',c.n);
  const check=reviewOutcome(c,screenStudioItem(item,earlier,sources).issues);
  earlier.push(item);seen.set(c.batch,earlier);
  if(c.review==='可作草稿'){
   if(verdict!=='pass'||check==='extra')extra.push(c.n);
   continue;
  }
  if(check==='matched')original++;
  const semantic=({10:'ambiguous',11:'misaligned',14:'misaligned',17:'ambiguous'})[c.n];
  if(check==='matched'||semantic===verdict)matched++;
  else missed.push(c.n);
 }
 assert.deepEqual({original,matched,missed,extra},{original:8,matched:10,missed:[11,14],extra:[]});
 assert.equal(stored('calibration-v4','26-2'),'cross-batch-topic');
 assert.equal(stored('calibration-v4','28-21'),'cross-batch-topic');
 assert.equal(stored('calibration-v4','6-21'),'pass');
});

test('All 204 paid OpenAI attempts reconcile without recharging, estimating a missing count or billing a review to students',()=>{
 assert.equal(studioJudge,sample.judge);
 let total=0,op=0,count=0,reviews=0;
 function account(row,model){
  const price=studioPrice({provider:'openai',model},{...row,model,tier:'default',outcome:'received'});
  assert.equal(price.pricing,'estimated');assert.equal(price.nanoUSD,row.nanoUSD);
  total+=price.nanoUSD;count++;
  if(model===studioJudge)reviews++;
 }
 for(const batch of Object.values(sample.runs))for(const r of batch)account(r,studioJudge);
 assert.equal(count,172);
 for(const {entries} of Object.values(sample.courses))for(const c of entries){
  account(c.generation,sample.generator);account(c.assessment,studioJudge);
  op+=c.generation.nanoUSD+c.assessment.nanoUSD;
 }
 assert.deepEqual([count,reviews,total,op],[204,188,596393250,66458250]);
});
