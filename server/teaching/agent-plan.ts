import {Graph,alg} from '@dagrejs/graphlib';
import {fail} from './context.ts';

type Node={key:string;parent?:string};

// Only the server builds edges. Check the entire graph before allowing a
// single tool to run. Use graphlib's cycle detection and topological order.
export function agentOrder<T extends Node>(nodes:T[],maxSteps=24){
 if(!Number.isSafeInteger(maxSteps)||maxSteps<0||nodes.length>Math.min(maxSteps,24))
  fail(413,'本次任务超过工具调用步数预算，请减少选中的资源。');
 const graph=new Graph({directed:true});
 const steps=new Map(nodes.map(node=>[node.key,node]));
 if(steps.size!==nodes.length)fail(409,'工具步骤重复。');
 for(const {key,parent} of nodes){
  graph.setNode(key);
  if(parent!==undefined){
   if(!steps.has(parent))fail(409,'委派来源不存在。');
   graph.setEdge(parent,key);
  }
 }
 try{
  const depth=new Map<string,number>();
  return alg.topsort(graph).map(key=>{
   const step=steps.get(key)!;
   const level=step.parent===undefined?1:depth.get(step.parent)!+1;
   if(level>3)fail(413,'本次任务超过委派层数预算。');
   depth.set(key,level);
   return step;
  });
 }catch(error){
  if(error instanceof alg.CycleException)fail(409,'工具委派存在循环，已终止本次任务。');
  throw error;
 }
}
