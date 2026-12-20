export type SkillScriptResult={logs:string[];value:string};
export const scriptLimits={characters:20000,inputCharacters:8000,timeoutMs:10000};
/** Run only after an explicit user action. Each invocation gets a fresh worker and VM. */
export function runSkillScript(script:string,input:string,signal?:AbortSignal):Promise<SkillScriptResult>{
 if(!script.trim()||script.length>scriptLimits.characters||input.length>scriptLimits.inputCharacters)return Promise.reject(Error('脚本或输入超过限制'));
 try{const value=JSON.parse(input);if(!value||typeof value!=='object'||Array.isArray(value))throw Error()}catch{return Promise.reject(Error('测试输入必须为 JSON 对象'))}
 if(signal?.aborted)return Promise.reject(Error('已停止试运行'));
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./skill-script-worker.ts',import.meta.url),{type:'module'});
  const finish=(error?:Error,result?:SkillScriptResult)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();if(error)reject(error);else resolve(result!)};
  const abort=()=>finish(Error('已停止试运行'));
  const timer=setTimeout(()=>finish(Error('试运行超时，已停止隔离实例')),scriptLimits.timeoutMs);
  signal?.addEventListener('abort',abort,{once:true});
  worker.onerror=()=>finish(Error('隔离运行环境加载失败'));
  worker.onmessage=({data})=>{
   if(data?.ok===true&&Array.isArray(data.logs)&&data.logs.length<=100&&data.logs.every((x:unknown)=>typeof x==='string'&&x.length<=1000)&&typeof data.value==='string'&&data.value.length<=8000)finish(undefined,{logs:data.logs,value:data.value});
   else finish(Error(typeof data?.error==='string'?data.error.slice(0,400):'隔离运行回执无效'));
  };
  worker.postMessage({script,input});
 });
}
