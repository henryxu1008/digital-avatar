import {lazy,Suspense,useEffect,useMemo,useState} from 'react';
import {BookOpenCheck,Download,Settings2} from 'lucide-react';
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
const TeacherReview=lazy(()=>import('./studio-teacher-review'));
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
 const course=props.scope==='course'&&writable?store.courses.find(c=>c.id===resource):undefined;
 // A changed entitlement or textbook version invalidates even an in-flight read.
 const identity=course&&JSON.stringify([actor,course.id,course.materials.map(name=>[name,course.materialAssets?.[name]?.id])]);
 const [reviewing,setReviewing]=useState<string>();
 const reviewOpen=!!reviewing&&reviewing===identity;
 useEffect(()=>{
  if(reviewing&&!reviewOpen){setReviewing(undefined);setDirty(false)}
 },[reviewing,reviewOpen]);
 const discard=()=>!dirty||window.confirm('放弃尚未保存的图谱修改？');
 const close=()=>{if(discard())onClose()};
 useManagementLeaveGuard((!!editingNow||reviewOpen)&&dirty,props.leaveGuard,{busy:false,notify:()=>{}});
 const finish=async(next?:KnowledgeModel)=>{
  if(next){
   await props.commitGraph!(saveKnowledgeModel(store,props,next));
   setPaths(!!next.relations.length);setSaved(true);
  }else if(!discard())return;
  setDirty(false);setEditing(undefined);
 };
 if(!graph)return <div className="overlay"><div className="modal">
  {loaded.error?<p role="alert">{loaded.error}<button onClick={loaded.retry}>重试</button></p>:<p role="status">正在加载图谱…</p>}
  <button onClick={close}>关闭</button>
 </div></div>;
 const actions=writable&&<div className="kg-actions">
  {props.scope==='course'&&course&&<button type="button" onClick={()=>{setSaved(false);setReviewing(identity)}}>
   <BookOpenCheck size={16}/>复核教材关系
  </button>}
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
  {reviewOpen&&course&&props.scope==='course'?<Suspense fallback={<p role="status">正在加载图谱…</p>}>
   <TeacherReview store={store} course={course} user={props.user} onDirty={setDirty}
    onBack={()=>{if(discard()){setReviewing(undefined);setDirty(false)}}}
    onSave={next=>{
     props.commitGraph!(next);setSaved(true);setPaths(true);setReviewing(undefined);setDirty(false);
    }}/>
  </Suspense>:editingNow?<KnowledgeEditor original={editingNow} graph={graph} scope={scope} onDirty={setDirty} onFinish={finish} compact={compact}/>:null}
 </GraphWorkspace>;
}
