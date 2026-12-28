// A change of question ID or display order must not hide an answer that is
// already available. Keep distinct symbols, numbers and source material apart.
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const ordered=(values?:string[]|null)=>(values??[]).map(normalize).sort();

export function questionIdentity(q:{
 question:string;options?:string[]|null;matchingLeft?:string[];matchingRight?:string[];materialText?:string
}):string{
 return JSON.stringify([normalize(q.question),ordered(q.options),ordered(q.matchingLeft),
  ordered(q.matchingRight),normalize(q.materialText??'')]);
}
