export class ModelRequestError extends Error {
 retryable:boolean;reason:string;
 constructor(message:string,retryable=false,reason='服务异常'){super(message);this.name='ModelRequestError';this.retryable=retryable;this.reason=reason}
}
export const retryableStatus=(status:number)=>[429,500,502,503,504].includes(status);
export function requestInterruption(signal:AbortSignal|undefined,timeout:AbortSignal):Error|undefined{
 if(signal?.aborted)return Error('已停止等待。服务可能已处理请求。');
 if(timeout.aborted)return new ModelRequestError('请求超时。服务可能已处理请求。',true,'请求超时');
}
