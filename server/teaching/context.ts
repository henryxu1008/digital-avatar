export type Actor={iss:string;sub:string;role:'学生端'|'教师端'|'管理端';courseIds:number[];permissions?:string[]};

export function experimentAdmin(actor:Pick<Actor,'role'|'permissions'>){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&
  actor.permissions.includes('experiments:manage')&&actor.permissions.includes('experiments:finalize');
}

export function knowledgeAdmin(actor:Actor){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.includes('knowledge:manage');
}

export function marketAdmin(actor:Actor){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&
  actor.permissions.some(p=>['products:manage','products:operate','ops:read'].includes(p));
}

export function coursesReader(actor:Actor){return actor.role==='管理端'&&actor.permissions?.includes('courses:read')===true}
export function directoryReader(actor:Actor){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.includes('directory:read');
}

// This admits only the workspace identity read, never an academic operation.
export function workspaceAdmin(actor:Actor){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&
  actor.permissions.some(p=>['content:review','safety:manage','models:manage','open:manage','directory:read','courses:read','memory:manage','voice:manage','payments:manage','payments:finance','skills:manage','mcp:manage','sandbox:manage'].includes(p));
}

export function creditAdmin(actor:Actor){
 return actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.includes('credits:manage');
}

// A private Studio result was received but locally rejected before the
// wallet commit. This in-process proof is never decoded from provider or
// HTTP error text. The queue must still match the originally fenced task.
export class PersonalStudioOutputRejected extends Error{
 readonly status=502;
 readonly taskId:string;
 readonly digest:string;
 constructor(taskId:string,digest:string){
  super('个人学习成果未通过结构或个人原文校验，不扣平台积分。');
  this.taskId=taskId;
  this.digest=digest;
 }
}

// Only a definite, local pre-debit rejection (never a transport/unknown).
export class ImageOutputRejected extends Error{
 readonly taskId:string;readonly digest:string;
 constructor(taskId:string,digest:string){super('原图或授权未通过校验，未扣平台积分。');this.taskId=taskId;this.digest=digest}
}
// Only emitted by the trusted gateway before a settlement/outbox write.
export class PersonaOutputRejected extends Error{
 readonly status=502;
 readonly taskId:string;
 readonly digest:string;
 constructor(taskId:string,digest:string){
  super('模型没有给出可核验的分身知识原文，未返回模型草稿，不扣平台积分。');
  this.taskId=taskId;this.digest=digest;
 }
}

export class TeachingError extends Error{
 readonly status:number;
 constructor(status:number,message:string){
  super(message);
  this.status=status;
 }
}
export function fail(status:number,message:string):never{throw new TeachingError(status,message)}
