import {schoolSession} from './school-session';
import {useState,useRef,useEffect,useMemo} from 'react';
import {MANAGEMENT_PAGE_SIZE,managementPageSlice} from './management-pagination';
import {publicationServerMode as remote,loadPublications,loadPublicationComments,publicationAction} from './community-publication-client';
import type {CommunityInteraction} from './community';
import {learningView,learningAction,saveLearningSnapshot} from './community-learning-client';
import type {Store,User} from './identity';
import {artifactsFor,publicationContentForArtifact,studioOutputFromPublication,syncMissingArtifactRecords} from './learning-artifacts';
import type {LearningArtifact} from './learning-artifacts';
import {StudioArtifactView} from './studio-workbench';
import {runWithArtifacts,useArtifactBody} from './artifact-reader';
import {runWithNotes,useNoteBody} from './note-reader';
import {notesFor,noteSourceAllowed,migrateLegacyNotes,type LearningNote} from './learning-notes';
import {canReadCourseAttachment,readCourseAttachment} from './course-chat-attachment';
import {myCommunityWorks,publicCommunityWorks,saveCommunityWork,changeCommunityWork,deleteCommunityDraft,removeCommunityComment,reviewCommunityWork,communityReviewQueue,communitySourceAvailable,communityPublishIssue,communityActivity,savedCommunityWorks,interactCommunity} from './community';
import type {CommunityWork} from './community';
import {ProfilePhoto} from './profile-photo-field';
import {ModelTestResponse} from './model-test-response';
import {ArtifactContentView} from './artifact-content-view';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './community.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string;navigate:(p:string)=>void};
type CommunityContentSource={id:string;type:'学习产物'|'学习笔记'|'附件';title:string;kind:string;content:string;courseId?:number;courseName?:string;artifact?:LearningArtifact;note?:LearningNote};
type PublishedQuizItem={number:number;question:string;options:{label:string;text:string;correct:boolean}[];answer:string;explanation:string;source:string};
function publishedQuizItems(content:string):PublishedQuizItem[]|undefined{
 const blocks=content.trim().split(/(?=^第\s*\d+\s*题\s*$)/m).filter(block=>/^第\s*\d+\s*题\s*$/m.test(block));
 if(!blocks.length)return;
 const items=blocks.map(block=>{
  const lines=block.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),head=lines[0]?.match(/^第\s*(\d+)\s*题\s*$/),firstOption=lines.findIndex(line=>/^[A-Z]\.\s*/.test(line));
  if(!head||firstOption<0)return;
  const answer=lines.find(line=>line.startsWith('答案：'))?.slice(3).trim()||'',explanation=lines.find(line=>line.startsWith('解析：'))?.slice(3).trim()||'',source=lines.find(line=>line.startsWith('来源：'))?.slice(3).trim()||'';
  return {number:Number(head[1]),question:lines.slice(1,firstOption).join(' '),options:lines.slice(firstOption).filter(line=>/^[A-Z]\.\s*/.test(line)).map(line=>{const match=line.match(/^([A-Z])\.\s*(.*)$/)!;const correct=match[2].endsWith('（正确答案）');return {label:match[1],text:correct?match[2].slice(0,-6):match[2],correct:correct||!!answer&&answer===match[2]}}),answer,explanation,source};
 }).filter((item):item is PublishedQuizItem=>!!item&&!!item.question&&item.options.length>0);
 return items.length?items:undefined;
}
function communityCardSummary(work:CommunityWork){
 const description=work.description.trim();if(description&&description!==work.title.trim())return description;
 const studio=studioOutputFromPublication(work.content);if(studio?.cards[0])return studio.cards[0].heading+(studio.cards[0].text?' · '+studio.cards[0].text:'');
 const quiz=publishedQuizItems(work.content);if(quiz?.[0]?.question)return quiz[0].question;
 const line=work.content.split(/\r?\n/).map(text=>text.trim()).find(text=>text&&!/^第\s*\d+\s*题\s*$/.test(text)&&!/^来源：|^答案：|^解析：|^[A-Z]\.\s*/.test(text));
 return line||'打开作品详情，查看完整内容。';
}
const adminPage=(page:string)=>page==='内容审核';
const date=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false});
const shortDate=(s:string)=>new Date(s).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
export function CommunityPanel({store,user,setStore,notify,page,navigate}:Props){
 const draftIdentity=useRef({id:'',revision:0});
 const [schoolSources,setSchoolSources]=useState<CommunityContentSource[]>([]);
 const [tab,setTab]=useState('全部作品'),[query,setQuery]=useState(''),[detail,setDetail]=useState(''),[draft,setDraft]=useState<{id?:string;sourceId:string;sourceType:'学习产物'|'学习笔记'|'附件';sourceContent?:string;sourceFileNames?:string[];title:string;description:string}|null>(null);
 const [courseFilter,setCourseFilter]=useState('全部'),[kindFilter,setKindFilter]=useState('全部'),[sourceSearch,setSearch]=useState(''),[sourcePage,setSourcePage]=useState(0),[publishPreviewOpen,setPublishPreviewOpen]=useState(false);
 const [pageIndex,setPageIndex]=useState(0),[reviewVersion,setReviewVersion]=useState('');
 const setSourceSearch=(query:string)=>{setSearch(query);setSourcePage(0)};
 const draftBaseline=useRef('');
 const [consent,setConsent]=useState(false),[submitPublic,setSubmitPublic]=useState(false),[reason,setReason]=useState(''),[decision,setDecision]=useState(''),[comment,setComment]=useState('');
 const [remoteWorks,setRemoteWorks]=useState<CommunityWork[]>([]),[remoteComments,setRemoteComments]=useState<CommunityInteraction[]>([]);
 const [session,setSession]=useState(''),[token,setToken]=useState(''),[connection,setConnection]=useState(''),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [commentLoad,setCommentLoad]=useState<'idle'|'loading'|'ready'|'error'>('idle'),[commentRetry,setCommentRetry]=useState(0);
 const [favorites,setFavorites]=useState<string[]>([]);
 const remotePage=remote&&['我的作品','社区动态','内容审核'].includes(page);
 useEffect(()=>{
  setRemoteWorks([]);setRemoteComments([]);setFavorites([]);setReady(false);setConnection('');
  if(!remotePage)return;
  let active=true;
  const load=async()=>{
   if(page==='内容审核'){
    const rows=await loadPublications('review',session,user.id);
    if(active)setRemoteWorks(rows);
   }else{
    const [rows,saved]=await Promise.all([
     loadPublications('workspace',session,user.id),learningView(user.id,session,'favorites')]);
    if(active){setRemoteWorks(rows);setFavorites(saved.ids||[])}
   }
   if(active)setReady(true);
  };
  void load().catch(e=>{if(active)setConnection(e instanceof Error?e.message:'作品服务连接失败。')});
  return ()=>{active=false};
 },[remotePage,page,user.id,session,reload]);
 useEffect(()=>{if(draft){const synced=syncMissingArtifactRecords(store,user),next=migrateLegacyNotes(synced,user);if(next!==store)setStore(next)}},[!!draft,store,user.id]);
 const localWorks=store.communityWorks||[];
 const remoteIds=new Set(remoteWorks.map(w=>w.id));
 const viewStore:Store=remotePage?{...store,communityWorks:[
  ...remoteWorks,
  ...localWorks.filter(w=>!remoteIds.has(w.id)&&w.status==='草稿')
 ],communityInteractions:[...favorites.map(id=>({id:'favorite-'+id,workId:id,userId:user.id,kind:'收藏' as const,time:''})),...remoteComments]}:store;
 const mine=myCommunityWorks(viewStore,user),publicRows=publicCommunityWorks(viewStore,user),queue=communityReviewQueue(viewStore,user);
 const choosing=!!draft&&draft.sourceType!=='附件'&&['学生端','教师端'].includes(user.role);
 useEffect(()=>{
  if(!choosing||!schoolSession)return;
  let active=true;
  setSchoolSources([]);
  void learningView(user.id,'','sources').then(r=>{
   if(active)setSchoolSources(r.sources??[]);
  },e=>{if(active)setConnection(e instanceof Error?e.message:'学习来源读取失败。')});
  return ()=>{active=false};
 },[choosing,user.id,reload]);
 const sourceChoices=useMemo<CommunityContentSource[]>(()=>choosing?schoolSession?schoolSources:[
  ...artifactsFor(store,user).map(a=>({id:a.id,type:'学习产物' as const,title:a.title,kind:a.kind,content:a.content,courseId:a.courseId,courseName:a.courseName,artifact:a})),
  ...notesFor(store,user).filter(n=>noteSourceAllowed(store,user,n)).map(n=>({id:n.id,type:'学习笔记' as const,title:n.title,kind:'学习笔记',content:n.content,courseId:n.courseId,courseName:n.courseName,note:n}))
 ]:[],[choosing,store,user,schoolSources]);
 const rows=page==='社区动态'?(tab==='我的收藏'?savedCommunityWorks(viewStore,user):publicRows):page==='我的作品'?mine:page==='内容审核'?queue:[];
 const selected=rows.find(w=>w.id===detail),selectedQuiz=selected?publishedQuizItems(selected.content):undefined,activity=selected?communityActivity(viewStore,user,selected.id):{comments:[],saved:false};
 const selectedContent=selected?.content;
 const selectedStudio=useMemo(()=>selectedContent?studioOutputFromPublication(selectedContent):undefined,[selectedContent]);
 const sourceReady=selected?(selected.serverManaged?!selected.sourceRevoked:communitySourceAvailable(store,selected)):false;
 const publishIssue=selected?communityPublishIssue(viewStore,selected):undefined;
 useEffect(()=>{
  if(!remotePage||page!=='社区动态'||!detail){setRemoteComments([]);setCommentLoad('idle');return}
  setCommentLoad('loading');
  let active=true;
  loadPublicationComments(detail).then(rows=>{if(active){setRemoteComments(rows);setCommentLoad('ready')}}).catch(()=>{if(active){setRemoteComments([]);setCommentLoad('error')}});
  return ()=>{active=false};
 },[remotePage,page,detail,reload,commentRetry]);
 const perform=async(payload:unknown,msg:string,done?:()=>void)=>{
  if(busy||!ready)return;
  setBusy(true);setConnection('');
  try{
   const result=await publicationAction(session,payload,user.id);
   if('serverManaged' in result){setRemoteWorks(old=>[result,...old.filter(w=>w.id!==result.id)])}
   else if('workId' in result){setRemoteComments(old=>[result,...old.filter(c=>c.id!==result.id)])}
   notify(msg);done?.();setReload(n=>n+1);
  }catch(e){notify(e instanceof Error?e.message:'操作失败，请重试。');setReload(n=>n+1)}
  finally{setBusy(false)}
 };
 const submitWork=(w:CommunityWork)=>{
  if(!remotePage){if(commit(changeCommunityWork(store,user,w.id,'submit',consent),'已提交审核'))close();return}
  if(!w.snapshotId&&changeCommunityWork(viewStore,user,w.id,'submit',consent)===viewStore){notify('请检查原产物和公开授权。');return}
  void (async()=>{
   try{const snapshotId=w.snapshotId||await saveLearningSnapshot(user.id,session,w);
    await perform({action:'submit',id:w.id,expectedRevision:w.serverRevision||0,consent,snapshotId,work:{sourceId:w.sourceId,sourceType:w.sourceType,sourceFileNames:w.sourceFileNames,title:w.title,description:w.description,content:w.content,kind:w.kind,courseId:w.courseId}},'已提交审核',close);
   }catch(e){notify(e instanceof Error?e.message:'保存学习快照失败。')}
  })();
 };
 const learn=async(payload:unknown,msg:string,done?:()=>void)=>{
  if(busy||!ready)return;
  setBusy(true);
  try{await learningAction(user.id,session,payload);notify(msg);done?.();setReload(n=>n+1)}
  catch(e){notify(e instanceof Error?e.message:'操作失败。');setReload(n=>n+1)}
  finally{setBusy(false)}
 };
 const withdrawWork=(w:CommunityWork)=>{
  if(remotePage){void perform({action:'withdraw',id:w.id,expectedRevision:w.serverRevision},'已撤回公开申请',close);return}
  if(commit(changeCommunityWork(store,user,w.id,'withdraw'),'已撤回公开申请'))close();
 };
 const reviewWork=(w:CommunityWork)=>{
  if(remotePage){void perform({action:'review',id:w.id,expectedRevision:w.serverRevision,approved:decision==='通过',reason},'审核结果已保存',close);return}
  if(commit(reviewCommunityWork(store,user,w.id,decision==='通过',reason,reviewVersion),'审核结果已保存'))close();
 };
 const commentKey=useRef<{text:string;id:string}|null>(null);
 const postComment=(w:CommunityWork)=>{
  if(!remotePage){if(commit(interactCommunity(store,user,w.id,'评论',comment),'评论已发表'))setComment('');return}
  if(!commentKey.current||commentKey.current.text!==comment.trim())commentKey.current={text:comment.trim(),id:crypto.randomUUID()};
  void perform({action:'comment',id:w.id,commentId:commentKey.current.id,text:comment},'评论已发表',()=>{setComment('');commentKey.current=null});
 };
 const deleteComment=(c:CommunityInteraction)=>{
  if(remotePage&&selected){void perform({action:'delete-comment',id:selected.id,commentId:c.id},'评论已删除');return}
  commit(removeCommunityComment(store,user,c.id),'评论已删除');
 };
 const reviewStale=!!selected&&adminPage(page)&&selected.updatedAt!==reviewVersion;
 const commit=(next:Store,msg:string)=>{if(next===store){notify('操作未保存，请检查授权和当前状态');return false}setStore(next);notify(msg);return true};
 const saveDraft=async()=>{
  if(!draft||busy||!chosenSource||!sourceLoaded)return;
  if(schoolSession){
   const intent=draftIdentity.current;
   const work={sourceId:draft.sourceId,sourceType:draft.sourceType,content:chosenSource.content,kind:chosenSource.kind,
    title:draft.title.trim(),description:draft.description.trim(),...(chosenSource.courseId?{courseId:chosenSource.courseId}:{}),
    ...(draft.sourceType==='附件'?{sourceFileNames:draft.sourceFileNames}:{})};
   if(!ready||!work.title||!work.description||!work.content){
    notify('请检查作品服务、来源、标题、简介和公开授权。');return;
   }
   setBusy(true);
   try{
    const snapshotId=await saveLearningSnapshot(user.id,'',work);
    await perform({action:submitPublic?'submit':'draft',id:intent.id,expectedRevision:intent.revision,
     consent:submitPublic,snapshotId,work},submitPublic?'作品已提交资源广场审核':'作品草稿已保存',()=>setDraft(null));
   }catch(e){notify(e instanceof Error?e.message:'保存学习快照失败。')}
   finally{setBusy(false)}
   return;
  }
  let next:Store;
  try{
   next=chosenSource.artifact
    ?runWithArtifacts(store,user,[body.item!],s=>saveCommunityWork(s,user,draft))
    :chosenSource.note?runWithNotes(store,user,[note.item!],s=>saveCommunityWork(s,user,draft))
    :saveCommunityWork(store,user,draft);
  }catch(e){notify(e instanceof Error?e.message:'作品未保存，请检查内容来源和填写信息。');return}
  if(next===store){notify('作品未保存，请检查内容来源和填写信息。');return}
  const existingIds=new Set((store.communityWorks||[]).filter(w=>w.ownerId===user.id).map(w=>w.id));
  const savedWork=myCommunityWorks(next,user).find(w=>draft.id?w.id===draft.id:!existingIds.has(w.id));
  if(!savedWork){notify('作品已保存，但未能找到对应记录，请刷新后查看。');return}
  if(!submitPublic){setStore(next);notify('作品草稿已保存');setDraft(null);return}
  const issue=communityPublishIssue(next,savedWork);
  if(issue){notify(issue);return}
  if(remotePage){
   try{
    const snapshotId=savedWork.snapshotId||await saveLearningSnapshot(user.id,session,savedWork);
    await perform({action:'submit',id:savedWork.id,expectedRevision:savedWork.serverRevision||0,consent:true,snapshotId,work:{sourceId:savedWork.sourceId,sourceType:savedWork.sourceType,sourceFileNames:savedWork.sourceFileNames,title:savedWork.title,description:savedWork.description,content:savedWork.content,kind:savedWork.kind,courseId:savedWork.courseId}},'作品已提交资源广场审核',()=>setDraft(null));
   }catch(e){notify(e instanceof Error?e.message:'作品提交失败，请重试。')}
   return;
  }
  const submitted=changeCommunityWork(next,user,savedWork.id,'submit',true);
  if(submitted===next){notify('作品已保存，但未能提交审核，请检查公开授权和内容。');return}
  setStore(submitted);notify('作品已提交资源广场审核');setDraft(null);
 };
 const close=()=>{setDetail('');setReason('');setDecision('');setConsent(false);setComment('')};
 const requestClose=()=>{
  if(draft){if(JSON.stringify(draft)!==draftBaseline.current&&!window.confirm('作品编辑尚未保存，确定关闭？'))return;setDraft(null);return}
  if((comment.trim()||reason.trim()||decision)&&!window.confirm('当前填写的内容尚未提交，确定关闭？'))return;
  close();
 };
 const dialogRef=useDialogKeyboard(draft?'draft':selected?'detail':'',requestClose),publishPreviewRef=useDialogKeyboard(publishPreviewOpen,()=>setPublishPreviewOpen(false));
 const open=(w:CommunityWork)=>{close();setDetail(w.id);setReviewVersion(w.updatedAt)};
 const edit=(w?:CommunityWork)=>{
  draftIdentity.current={id:w?.id??crypto.randomUUID(),revision:w?.serverRevision??0};
  const next=w?{id:w.id,sourceId:w.sourceId,sourceType:w.sourceType||'学习产物' as const,sourceContent:w.sourceType==='附件'?w.content:undefined,sourceFileNames:w.sourceFileNames,title:w.title,description:w.description}:{sourceId:'',sourceType:'学习产物' as const,title:'',description:''};draftBaseline.current=JSON.stringify(next);setDraft(next);setSourceSearch('');setConsent(false);setSubmitPublic(false);setPublishPreviewOpen(false)};
 const filter=(w:CommunityWork)=>[w.title,w.description,store.users.find(u=>u.id===w.ownerId)?.name,store.courses.find(c=>c.id===w.courseId)?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const visible=rows.filter(w=>filter(w)&&(courseFilter==='全部'||String(w.courseId||'个人')===courseFilter)&&(kindFilter==='全部'||w.kind===kindFilter)&&(page!=='内容审核'||tab==='全部作品'||w.status===tab));
 const pageSize=12,currentPage=Math.min(pageIndex,Math.max(0,Math.ceil(visible.length/pageSize)-1));
 const owner=(w:CommunityWork)=>store.users.find(u=>u.id===w.ownerId)?.name||'用户 · '+w.ownerId;
 const course=(w:CommunityWork)=>store.courses.find(c=>c.id===w.courseId)?.name||(w.courseId?'课程 · '+w.courseId:'个人作品');
 const chosenSource:CommunityContentSource|undefined=draft?.sourceType==='附件'?(draft.sourceContent?{id:draft.sourceId,type:'附件',title:draft.sourceFileNames?.join('、')||'上传附件',kind:'附件',content:draft.sourceContent}:undefined):sourceChoices.find(a=>a.id===draft?.sourceId&&a.type===draft?.sourceType);
 const body=useArtifactBody(store,user,chosenSource?.artifact);
 const note=useNoteBody(store,user,chosenSource?.note),sourceRead=chosenSource?.note?note:body;
 const sourceLoaded=(!chosenSource?.artifact&&!chosenSource?.note)||!!sourceRead.item&&!sourceRead.loading&&!sourceRead.error;
 const chosenContent=chosenSource?.artifact&&body.item?publicationContentForArtifact(body.item):note.item?.content||chosenSource?.content||'';
 const filteredSourceChoices=useMemo(()=>{
  const term=sourceSearch.trim().toLocaleLowerCase();
  return term?sourceChoices.filter(s=>[s.title,s.kind,s.courseName].join(' ').toLocaleLowerCase().includes(term)):sourceChoices;
 },[sourceChoices,sourceSearch]);
 const sourcePages=Math.max(1,Math.ceil(filteredSourceChoices.length/MANAGEMENT_PAGE_SIZE));
 const sourceCurrent=Math.min(sourcePage,sourcePages-1);
 const selectedStudioArtifact:LearningArtifact|undefined=selected&&selectedStudio?{id:'publication-'+selected.id,kind:selectedStudio.kind,sourceId:selected.sourceId,title:selected.title,content:selected.content,courseId:selected.courseId,courseName:course(selected),materials:[],createdAt:selected.updatedAt,studio:selectedStudio}:undefined;
 const courseOptions=[...new Set(rows.map(w=>String(w.courseId||'个人')))];
 const kindOptions=[...new Set(rows.map(w=>w.kind).filter((k):k is string=>!!k))];
 const confirmAction=(message:string,operation:()=>void)=>{if(window.confirm(message))operation()};
 const importWorkFiles=async(files:FileList|null)=>{
  const selected=Array.from(files||[]);if(!selected.length||!draft)return;
  if(selected.length>5||selected.some(f=>f.size>20*1024*1024)||selected.reduce((n,f)=>n+f.size,0)>40*1024*1024){notify('最多上传 5 个文件，单个不超过 20 MB，总大小不超过 40 MB。');return}
  if(selected.some(f=>!canReadCourseAttachment(f.name))){notify('支持 PDF、Word、PowerPoint、Excel、TXT、Markdown 和 CSV 文件。');return}
  setBusy(true);
  try{
   const rows=await Promise.all(selected.map(async file=>({file,sections:await readCourseAttachment(file)})));
   const content=rows.map(({file,sections})=>'【'+file.name+'】\n'+sections.map(s=>'\n'+s.label+'\n'+s.text).join('\n')).join('\n\n').slice(0,100000);
   if(!content.trim())throw new Error('没有从所选文件中读取到可用文本。');
   setDraft(current=>current?{...current,sourceType:'附件',sourceId:crypto.randomUUID(),sourceContent:content,sourceFileNames:selected.map(f=>f.name)}:current);
   notify(content.length>=100000?'附件内容已读取，超过上限的部分已截断。':'附件内容已读取，可在下方预览。');
  }catch(e){notify(e instanceof Error?e.message:'附件读取失败，请重试。')}
  finally{setBusy(false)}
 };
 const copyWork=(w:CommunityWork)=>{
  draftIdentity.current={id:crypto.randomUUID(),revision:0};
  const next={sourceId:w.sourceId,sourceType:w.sourceType||'学习产物' as const,...(w.sourceType==='附件'?{sourceContent:w.content,sourceFileNames:w.sourceFileNames}:{}),title:w.title,description:w.description};
  close();draftBaseline.current=JSON.stringify(next);setDraft(next);setSourceSearch('');setSubmitPublic(false);
 };
 const toggleFavorite=(id:string)=>{
  const wasSaved=communityActivity(viewStore,user,id).saved;
  if(wasSaved&&tab==='我的收藏'&&comment.trim()&&!window.confirm('取消收藏将关闭详情，未发表的评论会丢失。继续？'))return;
  if(remotePage){void learn({action:'favorite',id,enabled:!wasSaved},wasSaved?'已取消收藏':'已收藏',()=>{if(wasSaved&&tab==='我的收藏')close()});return}
  const next=interactCommunity(viewStore,user,id,'收藏');
  const localNext=remotePage&&next!==viewStore?{...store,communityInteractions:(next.communityInteractions||[]).filter(i=>i.kind==='收藏')}:next;
  if(commit(localNext,wasSaved?'已取消收藏':'已收藏')&&wasSaved&&tab==='我的收藏')close();
 };
 const ownPage=page==='我的作品',community=page==='社区动态',admin=page==='内容审核';
 return <div className="community-page"><div className="heading"><div><h1>{admin?"作品公开审核":page}</h1><p>{community?'浏览已审核公开的教学作品，收藏并交流。':ownPage?'从笔记、学习产物或本地附件创建作品，管理公开申请。':'审核用户授权公开的作品，记录审核理由。'}</p></div>{ownPage&&<button className="primary" onClick={()=>edit()}>＋ 创建作品</button>}</div>
 {remotePage&&!ready&&<section className="community-box" role="status">
  <b>{connection?'作品服务未连接':'正在加载作品服务…'}</b>
  {connection&&<><p>{connection} 请使用平台服务端会话，或输入对应账号的会话令牌。</p>
  <div className="community-toolbar">{!schoolSession&&<input type="password" aria-label="服务端会话令牌" autoComplete="off" placeholder="会话令牌（已有登录会话可留空）" value={token} onChange={e=>setToken(e.target.value)}/>}
  <button onClick={()=>{setSession(token.trim());setReload(n=>n+1)}}>连接并重试</button></div></>}
 </section>}
 {(!remotePage||ready)&&(community||ownPage||admin)&&<div className="community-tabs">{(community?['全部作品','我的收藏']:ownPage?['全部作品']:['全部作品','待审核','已公开','审核未通过','已撤回']).map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>{setTab(t);setQuery('');setCourseFilter('全部');setKindFilter('全部');setPageIndex(0)}}>{t}</button>)}</div>}
 {remotePage&&!ready?null:<>
 {rows.length>0&&<div className="community-toolbar"><input aria-label="搜索作品" placeholder="搜索作品、作者或课程" value={query} onChange={e=>{setQuery(e.target.value);setPageIndex(0)}}/>{courseOptions.length>1&&<select aria-label="筛选课程" value={courseFilter} onChange={e=>{setCourseFilter(e.target.value);setPageIndex(0)}}><option>全部</option>{courseOptions.map(id=><option key={id} value={id}>{store.courses.find(c=>String(c.id)===id)?.name||'个人作品'}</option>)}</select>}{kindOptions.length>1&&<select aria-label="筛选作品类型" value={kindFilter} onChange={e=>{setKindFilter(e.target.value);setPageIndex(0)}}><option>全部</option>{kindOptions.map(k=><option key={k}>{k}</option>)}</select>}{(query||courseFilter!=='全部'||kindFilter!=='全部')&&<button onClick={()=>{setQuery('');setCourseFilter('全部');setKindFilter('全部');setPageIndex(0)}}>清除筛选</button>}</div>}
 <div className="community-grid">{visible.slice(currentPage*pageSize,(currentPage+1)*pageSize).map(w=>{const description=communityCardSummary(w),status=w.status==='已公开'&&!!communityPublishIssue(viewStore,w)?'公开已暂停':w.status;return <article className="community-card" key={w.id}><div className="community-card-top"><span className="community-card-course">{course(w)}</span><span className={'community-card-status'+(w.status==='已公开'?' is-public':w.status==='待审核'?' is-pending':'')}>{status}</span></div><div className="community-card-main"><span className="community-card-kind">{w.kind||'学习作品'}</span><h2>{w.title}</h2><p>{description}</p></div><div className="community-card-owner"><ProfilePhoto className="community-owner-avatar" photo={store.users.find(u=>u.id===w.ownerId)?.profilePhoto} name={owner(w)}/><span><b>{owner(w)}</b><small>更新于 {shortDate(w.updatedAt)}</small></span></div><div className="community-card-actions"><button className="community-card-open" onClick={()=>open(w)}>查看详情 <span aria-hidden="true">→</span></button>{community&&<button className="community-card-favorite" onClick={()=>toggleFavorite(w.id)}>{communityActivity(viewStore,user,w.id).saved?'已收藏':'收藏'}</button>}</div></article>})}</div>
 {visible.length>pageSize&&<div className="community-pagination"><span>共 {visible.length} 项 · 第 {currentPage+1}/{Math.ceil(visible.length/pageSize)} 页</span><button disabled={!currentPage} onClick={()=>setPageIndex(currentPage-1)}>上一页</button><button disabled={(currentPage+1)*pageSize>=visible.length} onClick={()=>setPageIndex(currentPage+1)}>下一页</button></div>}
 {!visible.length&&<section className="community-box community-empty"><b>暂无{query||courseFilter!=='全部'||kindFilter!=='全部'?'匹配的':'相关'}作品</b><p className="muted">{community?'作品需经作者授权和审核后展示。':ownPage?'从本人可用的学习笔记或学习产物创建作品。':'教师或学生提交作品公开申请后将在这里出现。'}</p>{community&&<button onClick={()=>navigate('我的作品')}>前往我的作品</button>}{ownPage&&<button onClick={()=>navigate('学习产物')}>查看学习产物</button>}</section>}</>}
 {draft&&<div className="overlay"><div ref={dialogRef} className="modal community-modal" role="dialog" aria-modal="true" aria-label="作品编辑"><div className="modal-head"><div><span className="community-modal-eyebrow">社区与作品</span><h2>{draft.id?'编辑作品':'创建作品'}</h2><p className="muted">整理一份作品快照，保存后可继续申请资源广场公开审核。</p></div><button aria-label="关闭作品编辑" onClick={requestClose}>×</button></div>
 <form onSubmit={e=>{e.preventDefault();void saveDraft()}}>
 <section className="community-source-panel"><div className="community-section-heading"><div><span className="community-step">01 · 内容来源</span><h3>选择作品材料</h3><p>选用已有笔记或学习产物，也可上传文档整理为作品内容。</p></div><div className="community-source-switch"><button type="button" aria-pressed={draft.sourceType!=='附件'} onClick={()=>{setSourceSearch('');setDraft({...draft,sourceType:sourceChoices[0]?.type||'学习产物',sourceId:'',sourceContent:undefined,sourceFileNames:undefined})}}>已有内容</button><button type="button" aria-pressed={draft.sourceType==='附件'} onClick={()=>{setSourceSearch('');setDraft({...draft,sourceType:'附件',sourceId:'',sourceContent:undefined,sourceFileNames:undefined})}}>上传文档</button></div></div>
 {draft.sourceType==='附件'?<div className="community-upload-area"><label className="community-upload-picker"><input type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv" multiple disabled={busy} onChange={e=>{void importWorkFiles(e.currentTarget.files);e.currentTarget.value=''}}/><span className="community-upload-icon">↑</span><b>{busy?'正在读取资料…':'选择本地文件'}</b><small>PDF · DOCX · PPTX · XLSX · TXT · MD · CSV</small></label><div className="community-upload-meta">{draft.sourceFileNames?.length?<><b>已添加 {draft.sourceFileNames.length} 个文件</b><div className="community-file-list">{draft.sourceFileNames.map(name=><span key={name}>▤ {name}</span>)}</div></>:<><b>最多 5 个文件</b><p className="muted">单个不超过 20 MB。提取出的文字会加入作品快照，原文件不会单独公开。</p></>}</div></div>:<div className="community-source-browser"><div className="community-source-search-row"><input className="community-source-search" aria-label="搜索笔记或学习产物" placeholder="搜索标题、课程或内容类型" value={sourceSearch} onChange={e=>setSourceSearch(e.target.value)}/><span className="community-source-count">{sourceSearch.trim()?`匹配 ${filteredSourceChoices.length} / ${sourceChoices.length} 项`:`共 ${sourceChoices.length} 项`}</span></div><div className="community-source-grid" key={sourceCurrent}>{managementPageSlice(filteredSourceChoices,sourceCurrent).map(s=><button type="button" key={s.type+'-'+s.id} className={'community-source-option'+(draft.sourceType===s.type&&draft.sourceId===s.id?' selected':'')} aria-pressed={draft.sourceType===s.type&&draft.sourceId===s.id} onClick={()=>setDraft({...draft,sourceType:s.type,sourceId:s.id,sourceContent:undefined,sourceFileNames:undefined})}><span className="community-source-type">{s.type==='学习笔记'?'笔记':'产物'}</span><span className="community-source-label"><b>{s.title}</b><small>{s.courseName||s.kind}</small></span><span className="community-source-check" aria-hidden="true">✓</span></button>)}{!filteredSourceChoices.length&&<p className="community-source-empty">{sourceChoices.length?'没有匹配的内容':'暂无可用笔记或学习产物，可切换到上传文档。'}</p>}</div>
 {sourcePages>1&&<div className="community-pagination"><span>{sourceCurrent+1} / {sourcePages}</span><button type="button" disabled={!sourceCurrent} onClick={()=>setSourcePage(sourceCurrent-1)}>上一页</button><button type="button" disabled={sourceCurrent+1>=sourcePages} onClick={()=>setSourcePage(sourceCurrent+1)}>下一页</button></div>}
 </div>}
 {chosenSource&&<div className="community-source-preview"><div><b>内容来源已选</b><small>{chosenSource.title} · 发布后将按作品卡片和详情页展示</small></div>{sourceRead.error?<span role="alert">{sourceRead.error} <button type="button" onClick={sourceRead.retry}>重试</button></span>:<button type="button" disabled={!sourceLoaded} onClick={()=>setPublishPreviewOpen(true)}>{sourceLoaded?'预览发布样式':'加载中…'}</button>}</div>}</section>
 <section className="community-work-fields"><label className="field">作品名称<input required maxLength={80} value={draft.title} placeholder="为作品起一个清晰的名称" onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label className="field">作品简介<textarea required maxLength={1000} value={draft.description} placeholder="介绍作品主题、内容和亮点" onChange={e=>setDraft({...draft,description:e.target.value})}/></label></section>
 <div className="community-permission-row"><section className="community-public-submit"><label className="source"><input type="checkbox" checked={submitPublic} onChange={e=>setSubmitPublic(e.target.checked)}/>保存后直接提交资源广场公开审核</label><p className="muted">提交后由管理端审核，通过后才会公开展示；勾选表示你确认作品内容可以公开。未勾选则只保存为草稿。</p></section></div>
 <div className="modal-actions"><button type="button" onClick={requestClose}>取消</button><button className="primary" type="submit" disabled={!chosenSource||!sourceLoaded||!draft.title.trim()||!draft.description.trim()||busy}>{busy?'正在提交…':submitPublic?'保存并提交审核':'保存草稿'}</button></div></form></div></div>}
 {draft&&chosenSource&&sourceLoaded&&publishPreviewOpen&&<div className="overlay community-preview-overlay" onClick={()=>setPublishPreviewOpen(false)}><div ref={publishPreviewRef} className="modal community-modal community-publish-preview" role="dialog" aria-modal="true" aria-label="作品公开样式预览" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="community-modal-eyebrow">资源广场 · 预览</span><h2>发布后展示效果</h2><p className="muted">预览内容与作品快照一致；提交后仍需审核通过才会公开。</p></div><button type="button" aria-label="关闭发布预览" onClick={()=>setPublishPreviewOpen(false)}>×</button></div><article className="community-card community-publish-preview-card"><div className="community-card-top"><span>{chosenSource.courseName||'个人作品'}</span><span>待审核</span></div><h2>{draft.title.trim()||chosenSource.title}</h2><p>{draft.description.trim()||'作品简介将在这里展示。'}</p><small className="community-card-owner"><ProfilePhoto className="community-owner-avatar" photo={user.profilePhoto} name={user.name}/>{user.name} · 发布后显示</small></article><section className="community-publish-preview-content"><div><span>作品内容</span><small>{chosenSource.title}</small></div>{body.item?.studio?<div className="community-studio-preview"><StudioArtifactView preview item={body.item} store={store} user={user} setStore={update=>setStore(typeof update==='function'?update(store):update)} notify={notify}/></div>:chosenSource.artifact?.kind==='自测报告'?<ArtifactContentView kind={chosenSource.artifact.kind} content={chosenContent}/>:chosenSource.artifact?.kind==='教学产物'?<div className="artifact-product-content"><ModelTestResponse text={chosenContent} organize/></div>:chosenSource.type==='附件'?<pre>{chosenContent}</pre>:<div className="note-full-content">{chosenContent}</div>}</section><div className="modal-actions"><button type="button" className="primary" onClick={()=>setPublishPreviewOpen(false)}>返回编辑</button></div></div></div>}
 {selected&&<div className="overlay"><div ref={dialogRef} className="modal community-modal community-detail-modal" role="dialog" aria-modal="true" aria-label="作品详情"><div className="modal-head"><div><span className="community-modal-eyebrow">作品详情</span><h2>{selected.title}</h2></div><button className="community-detail-close" aria-label="关闭作品详情" onClick={requestClose}>×</button></div>
 <div className="community-detail-byline"><span className={'community-detail-status status-'+selected.status}>{selected.status}</span><span><ProfilePhoto className="community-owner-avatar" photo={store.users.find(u=>u.id===selected.ownerId)?.profilePhoto} name={owner(selected)}/>{owner(selected)}</span><span>{course(selected)}</span><span>{date(selected.updatedAt)}</span></div><p className="community-detail-description">{selected.description}</p>{!!selected.sourceFileNames?.length&&<p className="community-detail-files">附件 · {selected.sourceFileNames.join('、')}</p>}
 <section className="community-detail-content"><div className="community-detail-content-head"><div><span>作品内容</span><small>{selected.kind||'作品'}</small></div>{selectedQuiz&&<span className="community-detail-question-count">{selectedQuiz.length} 道题</span>}</div>{selectedQuiz?<div className="community-published-quiz-list">{selectedQuiz.map(item=><article className="community-published-quiz" key={item.number}><div className="community-published-quiz-heading"><span>第 {item.number} 题</span><small>单项选择</small></div><h3>{item.question}</h3><div className="community-published-quiz-options">{item.options.map(option=><div className={option.correct?'is-correct':''} key={option.label}><span>{option.label}</span><p>{option.text}</p>{option.correct&&<b>正确答案</b>}</div>)}</div><div className="community-published-quiz-answer"><b>答案</b><span>{item.answer}</span></div>{item.explanation&&<div className="community-published-quiz-explanation"><b>解析</b><p>{item.explanation}</p></div>}{item.source&&<small className="community-published-quiz-source">来源 · {item.source}</small>}</article>)}</div>:selectedStudioArtifact?<div className="community-studio-public"><StudioArtifactView preview item={selectedStudioArtifact} store={store} user={user} setStore={update=>setStore(typeof update==='function'?update(store):update)} notify={notify}/></div>:selected.kind==='自测报告'?<ArtifactContentView kind={selected.kind} content={selected.content}/>:selected.kind==='教学产物'?<div className="artifact-product-content"><ModelTestResponse text={selected.content} organize/></div>:selected.sourceType==='附件'?<pre className="community-detail-prose">{selected.content}</pre>:<div className="note-full-content">{selected.content}</div>}</section>
 {selected.sourceRevoked&&<p role="alert">学习来源已撤销，请重新选择有效产物。</p>}
 {(ownPage||admin)&&!sourceReady&&<p className="muted">原学习产物或作者授权已失效，作品暂不能公开展示或通过审核。</p>}
 {(ownPage||admin)&&publishIssue&&<p role="status">{publishIssue}</p>}
 {(ownPage||admin)&&selected.reviewReason&&<p>审核意见：{selected.reviewReason}</p>}
  {ownPage&&<>
  {['草稿','审核未通过','已撤回'].includes(selected.status)&&<button onClick={()=>{const w=selected;close();w.serverManaged&&w.status!=='草稿'?copyWork(w):edit(w)}}>{selected.serverManaged&&selected.status!=='草稿'?'基于此作品新建':'编辑作品'}</button>}
  {selected.status==='草稿'&&(!selected.serverManaged||!!schoolSession)&&!selected.history.length&&<button onClick={()=>confirmAction('确定删除此草稿？删除后无法恢复。',()=>{
   if(selected.serverManaged){void perform({action:'delete-draft',id:selected.id,expectedRevision:selected.serverRevision},'草稿已删除',close);return}
   if(commit(deleteCommunityDraft(store,user,selected.id),'草稿已删除'))close()})}>删除草稿</button>}
 {['草稿','审核未通过','已撤回'].includes(selected.status)&&<><label className="source"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我确认作品内容可公开并同意提交审核</label>{!selected.snapshotId&&!sourceReady&&<p className="muted">原学习内容已不可访问，无法提交公开审核。</p>}<button className="primary" disabled={busy||!consent||!sourceReady||!!publishIssue} onClick={()=>submitWork(selected)}>提交公开审核</button></>}
 {['待审核','已公开'].includes(selected.status)&&<button onClick={()=>confirmAction(selected.status==='已公开'?'撤回后作品将立即停止公开展示。确定撤回？':'确定撤回本次公开申请？',()=>withdrawWork(selected))}>{selected.status==='已公开'?'撤回公开':'撤回申请'}</button>}
 {selected.history.length>0&&<details><summary>审核记录（{selected.history.length}）</summary>{selected.history.map((h,i)=><p key={i}>{h.status} · {date(h.time)} {h.reason}</p>)}</details>}</>}
 {community&&<section className="community-feedback" aria-labelledby="community-feedback-title">
 <div className="community-feedback-heading"><div><span>交流互动</span><h3 id="community-feedback-title">作品评价</h3><p>分享具体、友善的建议，帮助作者继续完善作品。</p></div><span className="community-feedback-count">{activity.comments.length}<small>条评价</small></span></div>
 {remotePage&&commentLoad==='loading'?<p className="community-feedback-state" role="status">正在加载评价…</p>:remotePage&&commentLoad==='error'?<p className="community-feedback-state" role="alert">评价加载失败。 <button onClick={()=>setCommentRetry(n=>n+1)}>重试</button></p>:!activity.comments.length?<div className="community-feedback-empty"><span aria-hidden="true">✦</span><b>还没有评价</b><p>留下第一条有帮助的建议吧。</p></div>:<div className="community-feedback-list">{activity.comments.map(c=><article className="community-feedback-item" key={c.id}><div className="community-feedback-item-head"><div><ProfilePhoto className="community-feedback-avatar" photo={store.users.find(u=>u.id===c.userId)?.profilePhoto} name={store.users.find(u=>u.id===c.userId)?.name||'学生'}/><b>{store.users.find(u=>u.id===c.userId)?.name||'学生'}</b></div><time>{date(c.time)}</time></div><p>{c.text}</p>{c.userId===user.id&&<button className="community-feedback-delete" onClick={()=>confirmAction('确定删除这条评价？',()=>deleteComment(c))}>删除</button>}</article>)}</div>}
 <div className="community-feedback-compose"><label htmlFor="community-feedback-input">写下你的评价</label><textarea id="community-feedback-input" maxLength={1000} value={comment} onChange={e=>setComment(e.target.value)} placeholder="针对作品提出具体建议…"/><div className="community-feedback-compose-footer"><span>{comment.length}/1000</span><button className="primary" disabled={busy||!comment.trim()} onClick={()=>postComment(selected)}>发表评论</button></div></div>
 </section>}
 {admin&&selected.status==='待审核'&&<>{reviewStale&&<p role="alert">作品版本已变化，请关闭后重新查看。</p>}<label className="field">审核决定<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="">选择审核决定</option><option value="通过" disabled={!!publishIssue}>通过</option><option value="拒绝">拒绝</option></select></label><label className="field">审核理由<textarea maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="说明通过依据或需要修改的内容"/></label><button className="primary" disabled={busy||reviewStale||!decision||!reason.trim()||decision==='通过'&&!!publishIssue} onClick={()=>reviewWork(selected)}>确认审核</button></>}
 </div></div>}
 </div>
}
