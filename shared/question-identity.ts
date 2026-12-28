// A change of question ID or display order must not hide an answer that is
// already available. Keep distinct symbols, numbers and source material apart.
export const normalizeTeachingText=(value:string)=>value.normalize('NFC')
 .replace(/[！-～]/gu,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0))
 .trim().replace(/\s+/gu,' ').replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu,'');
const ordered=(values?:string[]|null)=>(values??[]).map(normalizeTeachingText).sort();

export function questionIdentity(q:{
 question:string;options?:string[]|null;matchingLeft?:string[];matchingRight?:string[];materialText?:string
}):string{
 return JSON.stringify([normalizeTeachingText(q.question),ordered(q.options),ordered(q.matchingLeft),
  ordered(q.matchingRight),normalizeTeachingText(q.materialText??'')]);
}
