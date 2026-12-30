import {createHash} from 'node:crypto';
import {z} from 'zod';

const hash=value=>createHash('sha256').update(value).digest('hex');
const windowMs=7*86400000,limit=40;
const index=z.array(z.strictObject({
 batch:z.string(),at:z.number().int(),title:z.string().max(500)
})).max(limit);
const titleKey=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ').replace(/[。?！!]+$/u,'').toLowerCase();

// The same handouts can arrive in a different order. A changed excerpt,
// different user, role, course, model revision or activity starts fresh.
export function topicKey(actor,plan){
 const sources=plan.sources.map(s=>JSON.stringify([s.material,s.section,s.text])).sort();
 return 'studio:topics:v1:'+hash(JSON.stringify([
  actor.iss,actor.sub,actor.role,plan.courseId,plan.modelId,plan.revision,plan.kind,sources,
  // Earlier titles can reflect private notes or a skill that has since
  // been withdrawn. Keep grounded history local to its authorized job.
  ...(plan.grounding?[plan.id]:[])
 ]));
}

export function studioTopics(saved,plan,now=Date.now()){
 const recent=index.parse(saved).filter(row=>row.at>now-windowMs&&row.at<=now);
 const prior=recent.filter(row=>row.batch!==plan.id).slice(0,20)
  .map(({title})=>({title}));
 return {
  prior,
  prompt:prior.map(row=>row.title.slice(0,160)),
  repeats(item){return prior.some(row=>titleKey(row.title)===titleKey(item.question??item.heading))},
  append(item){
   const entry={batch:plan.id,at:now,title:item.question??item.heading};
   return index.parse([entry,...recent].slice(0,limit));
  }
 };
}
