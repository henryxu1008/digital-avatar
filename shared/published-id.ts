import {v5} from 'uuid';

// Lessons use the deck storage and billing format, but have a distinct
// publication ID. Keep the original format for records without a marker.
export const publishedFormats={
 '思维导图':{kind:'思维导图',teaching:undefined},
 '课件PPT':{kind:'课件PPT',teaching:undefined},
 '教学讲解':{kind:'课件PPT',teaching:1}
} as const;
export type DocumentKind=keyof typeof publishedFormats;
const kinds=Object.keys(publishedFormats) as DocumentKind[];
export function publishedKind(kind:string,teaching?:unknown){
 return kinds.find(key=>publishedFormats[key].kind===kind&&publishedFormats[key].teaching===teaching);
}

// Stable across browser sessions. The scope is the same as teaching /me.
export function publishedId(school:string,userId:string,role:string,courseId:number,revision:number,digest:string,part:number,kind:string){
 return v5(JSON.stringify(['published-studio-v1',school,userId,role,courseId,revision,digest,part,kind]),v5.URL);
}
