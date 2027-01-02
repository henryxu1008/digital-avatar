import type {MaterialAsset} from './course-file-meta.ts';

export type KnowledgeGraphSourceRef={baseId:string;baseName:string;entryId:string;entryTitle:string;sectionLabel?:string};
export type KnowledgeGraphNode={id:string;label:string;kind:'知识库'|'主题'|'知识点';summary:string;sources:KnowledgeGraphSourceRef[];position?:{x:number;y:number}};
export type KnowledgeGraphEdge={id:string;from:string;to:string;label:string;sources:KnowledgeGraphSourceRef[]};
export type AvatarKnowledgeGraph={status:'待审核'|'已启用';generatedAt:string;sourceFingerprint:string;sourceKeys?:string[];layoutVersion?:number;nodes:KnowledgeGraphNode[];edges:KnowledgeGraphEdge[]};
export type KnowledgeGraphSource={id:string;name:string;entries:{id:string;title:string;content:string;enabled:boolean;updatedAt?:string;sections?:{label:string;text:string}[];asset?:MaterialAsset}[]};
export type KnowledgeGraphExtraction={concepts:{source:string;label:string;summary:string}[];relations:{from:{source:string;label:string};to:{source:string;label:string};label:string}[]};

export function knowledgeGraphFingerprint(sources:KnowledgeGraphSource[]){
 return JSON.stringify(sources.map(base=>[base.id,base.name,base.entries.filter(entry=>entry.enabled).map(entry=>[entry.id,entry.title,entry.updatedAt??'',[]]) ]));
}
// Fingerprint versions use stable entry metadata available in the catalog.
// Older graphs carried section labels in a fourth slot, which cannot be
// reconstructed from a compact entry; a body edit updates its version.
export function knowledgeGraphFingerprintMatches(fingerprint:string,sources:KnowledgeGraphSource[]){
 try{
  const normalize=(value:string)=>JSON.stringify(JSON.parse(value).map(([id,name,rows]:[string,string,unknown[][]])=>[id,name,rows.map(row=>row.slice(0,3))]));
  return normalize(fingerprint)===normalize(knowledgeGraphFingerprint(sources))
 }catch{return false}
}
export function knowledgeGraphSourceKey(baseId:string,entryId:string){return JSON.stringify([baseId,entryId])}
export function defaultKnowledgeGraphPositions(nodes:KnowledgeGraphNode[],edges:KnowledgeGraphEdge[]=[]){
 const positions=new Map<string,{x:number;y:number}>(),knowledgeNodes=nodes.filter(node=>node.kind==='知识库'),topicNodes=nodes.filter(node=>node.kind==='主题'),concepts=nodes.filter(node=>node.kind==='知识点'),byId=new Map(nodes.map(node=>[node.id,node]));
 let knowledgeIndex=0,topicIndex=0;
 const branches:{root:string;nodes:Set<string>}[]=[],assigned=new Set<string>(),rootIds=new Set(edges.filter(edge=>topicNodes.some(topic=>topic.id===edge.from)&&byId.get(edge.to)?.kind==='知识点').map(edge=>edge.to));
 const makeBranch=(root:string)=>{const branch={root,nodes:new Set<string>([root])},queue=[root];assigned.add(root);while(queue.length){const parent=queue.shift()!;for(const edge of edges)if(edge.from===parent&&byId.get(edge.to)?.kind==='知识点'&&(edge.to===root||!rootIds.has(edge.to))&&!branch.nodes.has(edge.to)&&!assigned.has(edge.to)){branch.nodes.add(edge.to);assigned.add(edge.to);queue.push(edge.to)}}return branch};
 for(const topic of topicNodes)for(const edge of edges)if(edge.from===topic.id&&byId.get(edge.to)?.kind==='知识点'&&!assigned.has(edge.to))branches.push(makeBranch(edge.to));
 for(const concept of concepts)if(!assigned.has(concept.id))branches.push(makeBranch(concept.id));
 const conceptPositions=new Map<string,{x:number;y:number}>();let cursorY=210;
 for(const branch of branches){
  const levels=new Map<string,number>([[branch.root,0]]),queue=[branch.root];
  while(queue.length){const parent=queue.shift()!,level=levels.get(parent)||0;for(const edge of edges)if(edge.from===parent&&branch.nodes.has(edge.to)&&!levels.has(edge.to)){levels.set(edge.to,level+1);queue.push(edge.to)}}
  const maxLevel=Math.max(0,...[...branch.nodes].map(id=>levels.get(id)||0)),layers=Array.from({length:maxLevel+1},(_,level)=>[...branch.nodes].filter(id=>(levels.get(id)||0)===level).map(id=>byId.get(id)!));
  for(let pass=0;pass<4;pass++){
   for(let level=1;level<layers.length;level++){const previous=new Map(layers[level-1].map((node,index)=>[node.id,index]));layers[level].sort((a,b)=>{const score=(node:KnowledgeGraphNode)=>{const parents=edges.filter(edge=>edge.to===node.id).map(edge=>previous.get(edge.from)).filter((value):value is number=>value!==undefined);return parents.length?parents.reduce((sum,value)=>sum+value,0)/parents.length:Infinity};return score(a)-score(b)})}
   for(let level=layers.length-2;level>=0;level--){const next=new Map(layers[level+1].map((node,index)=>[node.id,index]));layers[level].sort((a,b)=>{const score=(node:KnowledgeGraphNode)=>{const children=edges.filter(edge=>edge.from===node.id).map(edge=>next.get(edge.to)).filter((value):value is number=>value!==undefined);return children.length?children.reduce((sum,value)=>sum+value,0)/children.length:Infinity};return score(a)-score(b)})}
  }
  const rows=Math.max(1,...layers.map(layer=>layer.length)),blockTop=cursorY;
  for(let level=0;level<layers.length;level++){const x=28+(level%3)*245,layer=layers[level],startY=blockTop+Math.floor(level/3)*(rows*84+36)+(rows-layer.length)*42;layer.forEach((node,index)=>conceptPositions.set(node.id,{x,y:startY+index*84}))}
  cursorY+=Math.ceil(layers.length/3)*(rows*84+36);
 }
 for(const node of nodes){
  let x=275,y=24;
  if(node.kind==='知识库'){x=275+(knowledgeIndex-(knowledgeNodes.length-1)/2)*220;knowledgeIndex++}
  else if(node.kind==='主题'){x=275+(topicIndex-(topicNodes.length-1)/2)*220;y=108;topicIndex++}
  else{const point=conceptPositions.get(node.id);x=point?.x??28;y=point?.y??210}
  positions.set(node.id,{x,y});
 }
 return positions;
}

function uniqueStrings(values:string[]){return [...new Map(values.map(value=>[value.normalize('NFKC').trim().replace(/\s+/g,' '),value.trim()])).values()].filter(Boolean)}
function isUsefulConceptLabel(label:string){
 const value=label.normalize('NFKC').replace(/\s+/g,' ').trim();
 if(!value||value.length<2||value.length>48)return false;
 // Ingested documents often split prose into synthetic sections named “正文 · 段 N”.
 if(/^(?:正文|正文\s*[·・-]\s*(?:段|片段)?\s*\d*|内容|原文|摘要|未命名(?:章节|部分)?)$/i.test(value))return false;
 if(/^(?:第\s*\d+\s*段|段\s*\d+)$/i.test(value))return false;
 // Avoid promoting full prose lines to concepts; headings and short bold terms remain eligible.
 if(/[。！？；!?;]/.test(value)||value.split(/[，,、]/).length>3)return false;
 return true;
}
function conceptLabels(entry:KnowledgeGraphSource['entries'][number]){
 const fromSections=(entry.sections||[]).map(section=>section.label).filter(isUsefulConceptLabel);
 const fromContent=entry.content.split(/\r?\n/).flatMap(line=>{
  const text=line.trim(),heading=text.match(/^#{1,5}\s+(.{2,60}?)\s*#*$/)?.[1],numbered=text.match(/^(?:第[一二三四五六七八九十\d]+[章节部分、.．]\s*|[一二三四五六七八九十]+[、.．]\s*|\d+[.)、．]\s*)(.{2,60})$/)?.[1];
  const marked=[...text.matchAll(/\*\*([^*\n]{2,36})\*\*/g)].map(match=>match[1]);
  return [heading,numbered,...marked].filter((value):value is string=>!!value).map(value=>value.replace(/[：:。；;]+$/,'').trim()).filter(isUsefulConceptLabel);
 });
 return uniqueStrings([...fromSections,...fromContent]).filter(label=>label.length<=48).slice(0,8);
}

export function generateAvatarKnowledgeGraph(sources:KnowledgeGraphSource[],extraction?:KnowledgeGraphExtraction):AvatarKnowledgeGraph{
 const nodes:KnowledgeGraphNode[]=[],edges:KnowledgeGraphEdge[]=[],conceptIds=new Map<string,string>();
 const key=(s:string)=>s.trim().normalize('NFKC').toLocaleLowerCase();
 const entries=sources.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>({base,entry})));
 const sourceNos=new Map(entries.map(({base,entry},i)=>[knowledgeGraphSourceKey(base.id,entry.id),'S'+(i+1)]));
 const validConcepts=(extraction?.concepts||[]).filter(c=>c&&typeof c.label==='string'&&c.label.trim()&&typeof c.summary==='string'&&typeof c.source==='string');
 const labelRefs=new Set(validConcepts.map(c=>JSON.stringify([c.source,key(c.label)])));
 const endpoint=(value:{source:string;label:string})=>!!value&&typeof value.source==='string'&&/^S[1-9][0-9]*$/.test(value.source)&&!!entries[Number(value.source.slice(1))-1]&&typeof value.label==='string'&&labelRefs.has(JSON.stringify([value.source,key(value.label)]));
 const relations=(extraction?.relations||[]).filter(r=>r&&typeof r.label==='string'&&r.label.trim()&&endpoint(r.from)&&endpoint(r.to)&&key(r.from.label)!==key(r.to.label));
 const addNode=(node:KnowledgeGraphNode)=>{nodes.push(node);return node.id};
 const addEdge=(from:string,to:string,label:string,source:KnowledgeGraphSourceRef)=>{
  const existing=edges.find(edge=>edge.from===from&&edge.to===to&&edge.label===label);
  if(existing){if(!existing.sources.some(item=>item.baseId===source.baseId&&item.entryId===source.entryId&&item.sectionLabel===source.sectionLabel))existing.sources.push(source);return}
  edges.push({id:crypto.randomUUID(),from,to,label,sources:[source]});
 };
 for(const base of sources){
  const enabled=base.entries.filter(entry=>entry.enabled);if(!enabled.length)continue;
  const baseNodeId=addNode({id:crypto.randomUUID(),label:base.name,kind:'知识库',summary:`${enabled.length} 条启用资料`,sources:[]});
  for(const entry of enabled){
   const source:KnowledgeGraphSourceRef={baseId:base.id,baseName:base.name,entryId:entry.id,entryTitle:entry.title};
   const sourceId=sourceNos.get(knowledgeGraphSourceKey(base.id,entry.id))!;
   const entryNodeId=addNode({id:crypto.randomUUID(),label:entry.title||'未命名资料',kind:'主题',summary:entry.content.slice(0,180).replace(/\s+/g,' ').trim(),sources:[source]});addEdge(baseNodeId,entryNodeId,'收录',source);
   const extracted=validConcepts.filter(concept=>concept.source===sourceId).map(concept=>({label:concept.label.trim(),summary:concept.summary.trim()}))||[];
   for(const {label,summary} of extraction?extracted:conceptLabels(entry).map(value=>({label:value,summary:'从资料标题或正文层级提取，待教师审核。'}))){
    const key=label.normalize('NFKC').toLocaleLowerCase(),known=conceptIds.get(key);let conceptId=known;
    if(!conceptId){conceptId=addNode({id:crypto.randomUUID(),label,kind:'知识点',summary,sources:[source]});conceptIds.set(key,conceptId)}
    else{const node=nodes.find(item=>item.id===conceptId)!;if(!node.sources.some(item=>item.baseId===source.baseId&&item.entryId===source.entryId))node.sources.push(source)}
   }
   const conceptLabelsForSource=extracted.map(concept=>concept.label.trim()),childLabels=new Set(relations.filter(relation=>relation.from.source===sourceId&&relation.to.source===sourceId).map(relation=>relation.to.label.trim().normalize('NFKC').toLocaleLowerCase()));
   const roots=extraction?conceptLabelsForSource.filter(label=>!childLabels.has(label.normalize('NFKC').toLocaleLowerCase())):conceptLabels(entry);
   const sourceRoots=roots.length?roots:conceptLabelsForSource.slice(0,1);
   for(const label of sourceRoots){const rootId=conceptIds.get(label.normalize('NFKC').toLocaleLowerCase());if(rootId)addEdge(entryNodeId,rootId,'包含',source)}
  }
 }
 if(extraction){
  const sourceRef=(sourceId:string)=>{const target=entries[Number(sourceId.slice(1))-1];return target?{baseId:target.base.id,baseName:target.base.name,entryId:target.entry.id,entryTitle:target.entry.title}:undefined};
  for(const relation of relations){
   const from=conceptIds.get(relation.from.label.trim().normalize('NFKC').toLocaleLowerCase()),to=conceptIds.get(relation.to.label.trim().normalize('NFKC').toLocaleLowerCase()),fromSource=sourceRef(relation.from.source),toSource=sourceRef(relation.to.source);
   if(!from||!to||from===to)continue;
   const existing=edges.find(edge=>edge.from===from&&edge.to===to&&edge.label===relation.label);
   if(existing){for(const ref of [fromSource,toSource])if(ref&&!existing.sources.some(item=>item.baseId===ref.baseId&&item.entryId===ref.entryId))existing.sources.push(ref)}
   else edges.push({id:crypto.randomUUID(),from,to,label:relation.label,sources:[fromSource,toSource].filter((ref):ref is KnowledgeGraphSourceRef=>!!ref)});
  }
 }
 const positions=defaultKnowledgeGraphPositions(nodes,edges);
 for(const node of nodes)node.position=positions.get(node.id);
 const sourceKeys=sources.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>knowledgeGraphSourceKey(base.id,entry.id)));
 return {status:'待审核',generatedAt:new Date().toISOString(),sourceFingerprint:knowledgeGraphFingerprint(sources),sourceKeys,layoutVersion:6,nodes,edges};
}

export function removeKnowledgeGraphNode(graph:AvatarKnowledgeGraph,nodeId:string):AvatarKnowledgeGraph{
 return {...graph,nodes:graph.nodes.filter(node=>node.id!==nodeId),edges:graph.edges.filter(edge=>edge.from!==nodeId&&edge.to!==nodeId),status:'待审核'};
}

export function removeKnowledgeGraphTopic(graph:AvatarKnowledgeGraph,topicId:string,sources:KnowledgeGraphSource[]):AvatarKnowledgeGraph|undefined{
 const topic=graph.nodes.find(node=>node.id===topicId&&node.kind==='主题');if(!topic)return graph;
 const removedKeys=new Set(topic.sources.map(source=>knowledgeGraphSourceKey(source.baseId,source.entryId)));
 const remainingKeys=(graph.sourceKeys||[...new Set(graph.nodes.flatMap(node=>node.sources.map(source=>knowledgeGraphSourceKey(source.baseId,source.entryId))))]).filter(key=>!removedKeys.has(key));
 const linkedConceptIds=new Set(graph.edges.filter(edge=>edge.from===topicId&&edge.label==='包含').map(edge=>edge.to));
 const orphanConceptIds=new Set([...linkedConceptIds].filter(id=>!graph.edges.some(edge=>edge.from!==topicId&&edge.label==='包含'&&edge.to===id&&graph.nodes.some(node=>node.id===edge.from&&node.kind==='主题'))));
 const removeIds=new Set([topicId,...orphanConceptIds]);
 const nodes=graph.nodes.filter(node=>!removeIds.has(node.id)&&!(node.kind==='知识库'&&!graph.edges.some(edge=>edge.from===node.id&&edge.label==='收录'&&edge.to!==topicId)));
 const nodeIds=new Set(nodes.map(node=>node.id)),edges=graph.edges.filter(edge=>nodeIds.has(edge.from)&&nodeIds.has(edge.to));
 const remainingSources=sources.map(base=>({...base,entries:base.entries.filter(entry=>entry.enabled&&remainingKeys.includes(knowledgeGraphSourceKey(base.id,entry.id)))})).filter(base=>base.entries.length);
 if(!nodes.length)return undefined;
 return {...graph,status:'待审核',nodes,edges,sourceKeys:remainingKeys,sourceFingerprint:knowledgeGraphFingerprint(remainingSources)};
}
