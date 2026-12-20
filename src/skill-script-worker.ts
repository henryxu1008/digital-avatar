import {newQuickJSWASMModuleFromVariant} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-browser-release-sync';

// The VM receives no host functions, filesystem, network or module loader.
const scope=self as unknown as {onmessage:(e:MessageEvent)=>void;postMessage:(value:unknown)=>void};
scope.onmessage=async ({data})=>{
 try{
  if(!data||typeof data.script!=='string'||data.script.length>20000||typeof data.input!=='string'||data.input.length>8000)throw Error('输入无效');
  JSON.parse(data.input);
  const QuickJS=await newQuickJSWASMModuleFromVariant(variant),runtime=QuickJS.newRuntime();
  runtime.setMemoryLimit(16*1024*1024);runtime.setMaxStackSize(256*1024);
  const deadline=Date.now()+1000;runtime.setInterruptHandler(()=>Date.now()>deadline);
  const vm=runtime.newContext();
  try{
   const source=`(() => {
    const stringify=JSON.stringify, toString=String, logs=[];
    const format=v=>{try{return typeof v==='string'?v:stringify(v)??toString(v)}catch{return '[无法转换]'}};
    globalThis.console={log:(...args)=>{if(logs.length<100)logs.push(args.map(format).join(' ').slice(0,1000))},error:(...args)=>{if(logs.length<100)logs.push(args.map(format).join(' ').slice(0,1000))},warn:(...args)=>{if(logs.length<100)logs.push(args.map(format).join(' ').slice(0,1000))}};
    const result=(function(input){ 'use strict';\n${data.script}\n})(JSON.parse(${JSON.stringify(data.input)}));
    const value=result===undefined?'':format(result).slice(0,8000);
    return stringify({logs,value});
   })()`;
   const result=vm.evalCode(source,'skill.js',{type:'global'});
   if(result.error){let message='脚本执行失败或超过时间、内存限制';try{const err=vm.dump(result.error);if(err&&typeof err.message==='string')message+='：'+err.message.slice(0,300)}catch{}result.error.dispose();throw Error(message)}
   const raw=vm.getString(result.value);result.value.dispose();
   if(raw.length>120000)throw Error('输出超过限制');
   const output=JSON.parse(raw);scope.postMessage({ok:true,logs:Array.isArray(output.logs)?output.logs.slice(0,100).map((x:unknown)=>String(x).slice(0,1000)):[],value:String(output.value||'').slice(0,8000)});
  }finally{vm.dispose();runtime.dispose()}
 }catch(e){scope.postMessage({ok:false,error:e instanceof Error?e.message.slice(0,400):'脚本执行失败'})}
};
