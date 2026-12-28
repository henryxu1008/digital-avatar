import type {LibraryScope} from '../shared/library-api.ts';
import type {KnowledgeModel} from '../shared/knowledge-model.ts';

// No documents, account identifiers, class bindings, or publication settings.
export function graphFile(scope:LibraryScope,model:KnowledgeModel){
 const entities=model.entities.map(({id,name,description,keyword})=>({id,name,description,keyword}));
 const relations=model.relations.map(({id,source,target,relation})=>({id,source,target,relation}));
 return JSON.stringify({scope,entities,relations});
}

export function downloadGraph(scope:LibraryScope,model:KnowledgeModel){
 const link=document.createElement('a');
 link.download=scope+'-graph-v'+model.revision+'.json';
 link.href=URL.createObjectURL(new Blob([graphFile(scope,model)],{type:'application/json'}));
 link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
