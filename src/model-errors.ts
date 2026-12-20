export class ModelRequestError extends Error {
 retryable:boolean;reason:string;
 constructor(message:string,retryable=false,reason='服务异常'){super(message);this.name='ModelRequestError';this.retryable=retryable;this.reason=reason}
}
export const retryableStatus=(status:number)=>[429,500,502,503,504].includes(status);
