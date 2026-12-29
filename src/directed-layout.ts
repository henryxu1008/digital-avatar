import {Graph,layout} from '@dagrejs/dagre';
import type {EdgeLabel,GraphLabel,NodeLabel} from '@dagrejs/dagre';

type Card={id:string;width:number;height:number};
type Link={source:string;target:string;label?:EdgeLabel};

// Dagre writes positions into labels. Keep the models immutable and avoid
// interpreting material names or application IDs as internal graph keys.
export function directedLayout(nodes:Card[],edges:Link[],options:GraphLabel,config?:Parameters<typeof layout>[1]){
 const graph=new Graph<GraphLabel,NodeLabel,EdgeLabel>().setGraph({...options});
 const keys=new Map(nodes.map(({id},i)=>[id,String(i)]));
 for(const {id,width,height} of nodes)graph.setNode(keys.get(id)!,{width,height});
 const links=edges.map(({source,target,label})=>{
  const edge={v:keys.get(source)!,w:keys.get(target)!};
  graph.setEdge(edge,{...label});
  return edge;
 });
 layout(graph,config);
 const points=new Map<string,{id:string;x:number;y:number}>();
 for(const [id,key] of keys){
  const {x,y}=graph.node(key);
  points.set(id,{id,x:x!,y:y!});
 }
 return {points,width:graph.graph().width!,height:graph.graph().height!,routes:links.map(edge=>graph.edge(edge))};
}
