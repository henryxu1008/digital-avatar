import {v5} from 'uuid';

// Stable across browser sessions. The scope is the same as teaching /me.
export function publishedId(school:string,userId:string,role:string,courseId:number,revision:number,digest:string,part:number,kind:string){
 return v5(JSON.stringify(['published-studio-v1',school,userId,role,courseId,revision,digest,part,kind]),v5.URL);
}
