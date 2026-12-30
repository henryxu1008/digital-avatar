import {v5} from 'uuid';

// Lessons use the deck storage and billing format, but have a distinct
// publication ID. Keep the original format for records without a marker.
export const publishedFormats={
 '思维导图':{kind:'思维导图',teaching:undefined,layered:undefined},
 '课件PPT':{kind:'课件PPT',teaching:undefined,layered:undefined},
 '教学讲解':{kind:'课件PPT',teaching:1,layered:undefined},
 '分层讲解':{kind:'课件PPT',teaching:1,layered:1}
} as const;
export type DocumentKind=keyof typeof publishedFormats;
const kinds=Object.keys(publishedFormats) as DocumentKind[];
export function publishedKind(kind:string,teaching?:unknown,layered?:unknown){
 return kinds.find(key=>{
  const format=publishedFormats[key];
  return format.kind===kind&&format.teaching===teaching&&format.layered===layered;
 });
}

// Stable across browser sessions. The scope is the same as teaching /me.
export function publishedId(school:string,userId:string,role:string,courseId:number,revision:number,digest:string,part:number,kind:string){
 return v5(JSON.stringify(['published-studio-v1',school,userId,role,courseId,revision,digest,part,kind]),v5.URL);
}
