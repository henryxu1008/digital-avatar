export type Actor={iss:string;sub:string;role:'学生端'|'教师端';courseIds:number[]};

export class TeachingError extends Error{
 readonly status:number;
 constructor(status:number,message:string){
  super(message);
  this.status=status;
 }
}
export function fail(status:number,message:string):never{throw new TeachingError(status,message)}
