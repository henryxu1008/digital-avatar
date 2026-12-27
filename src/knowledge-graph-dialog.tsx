import {useMemo,useState} from 'react';
import {Download,Settings2} from 'lucide-react';
import {downloadGraph} from './library-transfer';
import {GraphWorkspace,useCompactGraph} from './knowledge-graph-view';
import {KnowledgeEditor} from './knowledge-editor';
import type {GraphProps} from './knowledge-graph-button';
import {courseKnowledgeGraph} from './course-knowledge-graph';
import {useRead} from './artifact-reader';
import {loadKnowledgeBaseGraph} from './knowledge-graph';
import {canManageKnowledgeModel,readKnowledgeModel,saveKnowledgeModel,type KnowledgeModel} from './knowledge-model';
import {useManagementLeaveGuard} from './use-management-leave-guard';

type DialogProps=GraphProps&{onClose:()=>void};
export default function GraphDialog(props:DialogProps){
 const {scope,store,onClose}=props;
 const actor=scope==='public'?undefined:props.user.id;
 const resource=scope==='course'?props.courseId:props.baseId;
 const loaded=useRead(useMemo(()=>props.scope==='course'?undefined:(signal:AbortSignal)=>loadKnowledgeBaseGraph(store,props,signal),[store,actor,resource,scope]));
 const graph=useMemo(()=>props.scope==='course'?courseKnowledgeGraph(store,props.user,props.courseId):loaded.data,[store,actor,resource,scope,loaded.data]);
 const [editing,setEditing]=useState<KnowledgeModel>(),[dirty,setDirty]=useState(false);
 const [paths,setPaths]=useState(false),[saved,setSaved]=useState(false);
 const compact=useCompactGraph();
 const writable=!!props.commitGraph&&canManageKnowledgeModel(store,props);
 const editingNow=writable&&editing;
 const discard=()=>!dirty||window.confirm('放弃尚未保存的图谱修改？');
 const close=()=>{if(discard())onClose()};
 useManagementLeaveGuard(!!editingNow&&dirty,props.leaveGuard,{busy:false,notify:()=>{}});
 const finish=(next?:KnowledgeModel)=>{
  if(next){
   props.commitGraph!(saveKnowledgeModel(store,props,next));
   setPaths(!!next.relations.length);setSaved(true);
  }else if(!discard())return;
  setDirty(false);setEditing(undefined);
 };
 if(!graph)return <div className="overlay"><div className="modal">
  {loaded.error?<p role="alert">{loaded.error}<button onClick={loaded.retry}>重试</button></p>:<p role="status">正在加载图谱…</p>}
  <button onClick={close}>关闭</button>
 </div></div>;
 const actions=writable&&<div className="kg-actions">
  {(scope==='personal'||scope==='management')&&graph.nodes.some(node=>node.entityId)&&
   <button type="button" onClick={()=>downloadGraph(scope==='personal'?'personal':'official',readKnowledgeModel(store,props))}>
    <Download size={16}/>导出图谱
   </button>}
  <button type="button" className="kg-manage" onClick={()=>{
  setSaved(false);setEditing(readKnowledgeModel(store,props));
  }}><Settings2 size={16}/>管理图谱</button>
 </div>;
 return <GraphWorkspace graph={graph} paths={paths} setPaths={setPaths} compact={compact} actions={actions}
  course={scope==='course'} saved={saved} onClose={close} onSource={props.onSource?id=>{close();props.onSource!(id)}:undefined}
  onQuiz={props.scope==='course'&&props.onQuiz?ids=>{close();props.onQuiz!(ids)}:undefined}>
  {editingNow?<KnowledgeEditor original={editingNow} graph={graph} scope={scope} onDirty={setDirty} onFinish={finish} compact={compact}/>:null}
 </GraphWorkspace>;
}
