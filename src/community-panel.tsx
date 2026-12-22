import {useState,useRef,useEffect} from 'react';
import {publicationServerMode as remote,loadPublications,loadPublicationComments,publicationAction} from './community-publication-client';
import type {CommunityInteraction,PeerReview} from './community';
import {learningView,learningAction,saveLearningSnapshot} from './community-learning-client';
import type {LearningRoster,SharedPeer} from './community-learning-client';
import type {Store,User} from './identity';
import {artifactsFor} from './learning-artifacts';
import {myCommunityWorks,publicCommunityWorks,saveCommunityWork,changeCommunityWork,setClassSharing,deleteCommunityDraft,removeCommunityComment,reviewCommunityWork,communityReviewQueue,communitySourceAvailable,communityPublishIssue,communityActivity,savedCommunityWorks,interactCommunity,teacherPeerWorks,assignPeerReview,visiblePeerReviews,submitPeerReview,cancelPeerReview} from './community';
import type {CommunityWork} from './community';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './community.css';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string;navigate:(p:string)=>void};
const adminPage=(page:string)=>page==='内容审核';
const date=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false});
export function CommunityPanel({store,user,setStore,notify,page,navigate}:Props){
 const [tab,setTab]=useState('全部作品'),[query,setQuery]=useState(''),[detail,setDetail]=useState(''),[draft,setDraft]=useState<{id?:string;sourceId:string;title:string;description:string;classShared:boolean}|null>(null);
 const [courseFilter,setCourseFilter]=useState('全部'),[kindFilter,setKindFilter]=useState('全部');
 const [pageIndex,setPageIndex]=useState(0),[reviewVersion,setReviewVersion]=useState('');
 const draftBaseline=useRef('');
 const [consent,setConsent]=useState(false),[reason,setReason]=useState(''),[decision,setDecision]=useState(''),[action,setAction]=useState(''),[reviewer,setReviewer]=useState(''),[criteria,setCriteria]=useState(''),[score,setScore]=useState(''),[feedback,setFeedback]=useState(''),[comment,setComment]=useState('');
 const [remoteWorks,setRemoteWorks]=useState<CommunityWork[]>([]),[remoteComments,setRemoteComments]=useState<CommunityInteraction[]>([]);
 const [session,setSession]=useState(''),[token,setToken]=useState(''),[connection,setConnection]=useState(''),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [commentLoad,setCommentLoad]=useState<'idle'|'loading'|'ready'|'error'>('idle'),[commentRetry,setCommentRetry]=useState(0);
 const [sharedWorks,setSharedWorks]=useState<CommunityWork[]>([]),[remotePeer,setRemotePeer]=useState<SharedPeer[]>([]),[rosters,setRosters]=useState<LearningRoster[]>([]),[favorites,setFavorites]=useState<string[]>([]);
 const remotePage=remote&&['我的作品','社区动态','内容审核','作品互评'].includes(page);
 useEffect(()=>{
  setRemoteWorks([]);setRemoteComments([]);setSharedWorks([]);setRemotePeer([]);setRosters([]);setFavorites([]);setReady(false);setConnection('');
  if(!remotePage)return;
  let active=true;
  const load=async()=>{
   if(page==='内容审核'){
    const rows=await loadPublications('review',session,user.id);
    if(active)setRemoteWorks(rows);
   }else if(page==='作品互评'){
    const data=await learningView(user.id,session,'class');
    if(active){setSharedWorks(data.works||[]);setRosters(data.rosters||[]);
     setRemotePeer((data.tasks||[]).flatMap(t=>{const work=(data.works||[]).find(w=>w.id===t.workId);return work&&!t.cancelledAt?[{...t,work}]:[]}))}
   }else{
    const [rows,mine,peers,saved]=await Promise.all([
     loadPublications('workspace',session,user.id),learningView(user.id,session,'mine'),
     learningView(user.id,session,'peer'),learningView(user.id,session,'favorites')]);
    if(active){setRemoteWorks(rows);setSharedWorks(mine.works||[]);setRemotePeer(peers.tasks||[]);setFavorites(saved.ids||[])}
   }
   if(active)setReady(true);
  };
  void load().catch(e=>{if(active)setConnection(e instanceof Error?e.message:'作品服务连接失败。')});
  return ()=>{active=false};
 },[remotePage,page,user.id,session,reload]);
 const localWorks=store.communityWorks||[];
 const remoteIds=new Set(remoteWorks.map(w=>w.id));
 const shareIds=new Set(sharedWorks.map(w=>w.id));
 const viewStore:Store=remotePage?{...store,communityWorks:[
  ...remoteWorks.map(w=>({...w,classShared:sharedWorks.find(l=>l.id===w.id)?.classShared||false})),
  ...sharedWorks.filter(w=>!remoteIds.has(w.id)),
  ...localWorks.filter(w=>!remoteIds.has(w.id)&&!shareIds.has(w.id)&&w.status==='草稿')
 ],communityInteractions:[...favorites.map(id=>({id:'favorite-'+id,workId:id,userId:user.id,kind:'收藏' as const,time:''})),...remoteComments]}:store;
 const mine=myCommunityWorks(viewStore,user),publicRows=publicCommunityWorks(viewStore,user),queue=communityReviewQueue(viewStore,user),teacherRows=remotePage&&page==='作品互评'?sharedWorks.filter(w=>w.classShared):teacherPeerWorks(store,user),peer=remotePage?remotePeer:visiblePeerReviews(store,user),sources=user.role==='学生端'?artifactsFor(store,user):[];
 const rows=page==='社区动态'?(tab==='我的收藏'?savedCommunityWorks(viewStore,user):publicRows):page==='我的作品'?mine:page==='内容审核'?queue:teacherRows;
 const selected=rows.find(w=>w.id===detail),activity=selected?communityActivity(viewStore,user,selected.id):{comments:[],saved:false};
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
    await perform({action:'submit',id:w.id,expectedRevision:w.serverRevision||0,consent,snapshotId,work:{sourceId:w.sourceId,title:w.title,description:w.description,content:w.content,kind:w.kind,courseId:w.courseId}},'已提交审核',close);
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
 const shareWork=async(w:CommunityWork,enabled:boolean)=>{
  if(!remotePage){commit(setClassSharing(store,user,w.id,enabled),enabled?'班级分享已授权':'班级分享已撤销');return}
  if(!enabled){await learn({action:'share',id:w.id,enabled:false},'班级分享已撤销');return}
  try{const snapshotId=w.snapshotId||await saveLearningSnapshot(user.id,session,w);
   await learn({action:'share',id:w.id,enabled:true,consent:true,snapshotId,title:w.title,description:w.description},'班级分享已授权');
  }catch(e){notify(e instanceof Error?e.message:'保存学习快照失败。')}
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
 const close=()=>{setDetail('');setAction('');setReason('');setDecision('');setConsent(false);setComment('');setReviewer('');setCriteria('');setScore('');setFeedback('')};
 const requestClose=()=>{
  if(draft){if(JSON.stringify(draft)!==draftBaseline.current&&!window.confirm('作品编辑尚未保存，确定关闭？'))return;setDraft(null);return}
  if((comment.trim()||reason.trim()||decision||criteria.trim()||reviewer||action==='peer'&&(feedback.trim()||score))&&!window.confirm('当前填写的内容尚未提交，确定关闭？'))return;
  close();
 };
 const dialogRef=useDialogKeyboard(draft?'draft':selected?'detail':action==='peer'?'peer':'',requestClose);
 const open=(w:CommunityWork)=>{close();setDetail(w.id);setReviewVersion(w.updatedAt)};
 const edit=(w?:CommunityWork)=>{const next=w?{id:w.id,sourceId:w.sourceId,title:w.title,description:w.description,classShared:w.classShared}:{sourceId:'',title:'',description:'',classShared:false};draftBaseline.current=JSON.stringify(next);setDraft(next);setConsent(false)};
 const filter=(w:CommunityWork)=>[w.title,w.description,store.users.find(u=>u.id===w.ownerId)?.name,store.courses.find(c=>c.id===w.courseId)?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const visible=rows.filter(w=>filter(w)&&(courseFilter==='全部'||String(w.courseId||'个人')===courseFilter)&&(kindFilter==='全部'||w.kind===kindFilter)&&(page!=='内容审核'||tab==='全部作品'||w.status===tab));
 const pageSize=12,currentPage=Math.min(pageIndex,Math.max(0,Math.ceil(visible.length/pageSize)-1));
 const owner=(w:CommunityWork)=>store.users.find(u=>u.id===w.ownerId)?.name||'学生 · '+w.ownerId;
 const course=(w:CommunityWork)=>store.courses.find(c=>c.id===w.courseId)?.name||(w.courseId?'课程 · '+w.courseId:'个人作品');
 const chosenSource=sources.find(a=>a.id===draft?.sourceId);
 const courseOptions=[...new Set(rows.map(w=>String(w.courseId||'个人')))];
 const kindOptions=[...new Set(rows.map(w=>w.kind).filter((k):k is string=>!!k))];
 const selectedReviews=selected?peer.filter(r=>r.workId===selected.id):[];
  const candidates=selected?(remotePage&&page==='作品互评'?
  (rosters.find(r=>r.courseId===selected.courseId)?.studentIds||[]).filter(id=>id!==selected.ownerId&&!selectedReviews.some(r=>r.reviewerId===id&&!r.cancelledAt)).map(id=>({id,name:store.users.find(u=>u.id===id)?.name||id})):
  store.users.filter(u=>u.role==='学生端'&&u.status==='启用'&&u.id!==selected.ownerId&&!selectedReviews.some(r=>r.reviewerId===u.id)&&store.classes.some(c=>c.studentIds.includes(u.id)&&store.courses.some(k=>k.id===selected.courseId&&k.classId===c.id)))):[];
 const hasPeerHistory=(id:string)=>remotePage?remotePeer.some(r=>r.workId===id):!!store.peerReviews?.some(r=>r.workId===id);
 const confirmAction=(message:string,operation:()=>void)=>{if(window.confirm(message))operation()};
 const copyWork=(w:CommunityWork)=>{
  const next={sourceId:w.sourceId,title:w.title,description:w.description,classShared:false};
  close();draftBaseline.current=JSON.stringify(next);setDraft(next);
 };
 const toggleFavorite=(id:string)=>{
  const wasSaved=communityActivity(viewStore,user,id).saved;
  if(wasSaved&&tab==='我的收藏'&&comment.trim()&&!window.confirm('取消收藏将关闭详情，未发表的评论会丢失。继续？'))return;
  if(remotePage){void learn({action:'favorite',id,enabled:!wasSaved},wasSaved?'已取消收藏':'已收藏',()=>{if(wasSaved&&tab==='我的收藏')close()});return}
  const next=interactCommunity(viewStore,user,id,'收藏');
  const localNext=remotePage&&next!==viewStore?{...store,communityInteractions:(next.communityInteractions||[]).filter(i=>i.kind==='收藏')}:next;
  if(commit(localNext,wasSaved?'已取消收藏':'已收藏')&&wasSaved&&tab==='我的收藏')close();
 };
 const ownPage=page==='我的作品',community=page==='社区动态',admin=page==='内容审核',teacher=page==='作品互评';
 return <div className="community-page"><div className="heading"><div><h1>{admin?"作品公开审核":page}</h1><p>{community?'浏览已审核公开的教学作品，收藏并交流。':ownPage?'管理本人作品、公开申请及课程互评。':admin?'审核学生授权公开的作品，记录审核理由。':'在所授课程内组织作品互评并查看反馈。'}</p></div>{ownPage&&(sources.length?<button className="primary" onClick={()=>edit()}>＋ 创建作品</button>:<button className="primary" onClick={()=>navigate('学习产物')}>前往学习产物</button>)}</div>
 {remotePage&&!ready&&<section className="community-box" role="status">
  <b>{connection?'作品服务未连接':'正在加载作品服务…'}</b>
  {connection&&<><p>{connection} 请使用平台服务端会话，或输入对应账号的会话令牌。</p>
  <div className="community-toolbar"><input type="password" aria-label="服务端会话令牌" autoComplete="off" placeholder="会话令牌（已有登录会话可留空）" value={token} onChange={e=>setToken(e.target.value)}/>
  <button onClick={()=>{setSession(token.trim());setReload(n=>n+1)}}>连接并重试</button></div></>}
 </section>}
 {(!remotePage||ready)&&(community||ownPage||admin)&&<div className="community-tabs">{(community?['全部作品','我的收藏']:ownPage?['全部作品','互评任务','收到的反馈']:['全部作品','待审核','已公开','审核未通过','已撤回']).map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>{setTab(t);setQuery('');setCourseFilter('全部');setKindFilter('全部');setPageIndex(0)}}>{t}</button>)}</div>}
 {remotePage&&!ready?null:ownPage&&tab!=='全部作品'?<section className="community-box"><h2>{tab}</h2>{peer.filter(r=>tab==='互评任务'?r.reviewerId===user.id:r.work.ownerId===user.id&&!!r.submittedAt).map(r=><div className="community-row" key={r.id}><div><b>{r.work.title}</b><p>{r.criteria}</p><small>{r.submittedAt?'已提交 · '+r.score+' 分':'待评价'}</small>{r.feedback&&<p>{r.feedback}</p>}</div><button onClick={()=>{setAction('peer');setDetail(r.id);setScore('');setFeedback('')}}>{r.submittedAt?'查看评价':'评价作品'}</button></div>)}{!peer.some(r=>tab==='互评任务'?r.reviewerId===user.id:r.work.ownerId===user.id&&!!r.submittedAt)&&<p className="muted">{tab==='互评任务'?'教师安排互评后，任务将在这里出现。':'其他同学提交评价后，反馈将在这里出现。'}</p>}</section>:<>
 {rows.length>0&&<div className="community-toolbar"><input aria-label="搜索作品" placeholder="搜索作品、作者或课程" value={query} onChange={e=>{setQuery(e.target.value);setPageIndex(0)}}/>{courseOptions.length>1&&<select aria-label="筛选课程" value={courseFilter} onChange={e=>{setCourseFilter(e.target.value);setPageIndex(0)}}><option>全部</option>{courseOptions.map(id=><option key={id} value={id}>{store.courses.find(c=>String(c.id)===id)?.name||'个人作品'}</option>)}</select>}{kindOptions.length>1&&<select aria-label="筛选作品类型" value={kindFilter} onChange={e=>{setKindFilter(e.target.value);setPageIndex(0)}}><option>全部</option>{kindOptions.map(k=><option key={k}>{k}</option>)}</select>}{(query||courseFilter!=='全部'||kindFilter!=='全部')&&<button onClick={()=>{setQuery('');setCourseFilter('全部');setKindFilter('全部');setPageIndex(0)}}>清除筛选</button>}</div>}
 <div className="community-grid">{visible.slice(currentPage*pageSize,(currentPage+1)*pageSize).map(w=><article className="community-card" key={w.id}><div className="community-card-top"><span>{course(w)}</span>{!community&&<span>{teacher?'班级已授权':w.status==='已公开'&&!!communityPublishIssue(viewStore,w)?'公开已暂停':w.status}</span>}</div><h2>{w.title}</h2><p>{w.description}</p><small>{owner(w)} · {date(w.updatedAt)}</small><div className="actions"><button onClick={()=>open(w)}>查看详情</button>{community&&<button onClick={()=>toggleFavorite(w.id)}>{communityActivity(viewStore,user,w.id).saved?'取消收藏':'收藏'}</button>}</div></article>)}</div>
 {visible.length>pageSize&&<div className="community-pagination"><span>共 {visible.length} 项 · 第 {currentPage+1}/{Math.ceil(visible.length/pageSize)} 页</span><button disabled={!currentPage} onClick={()=>setPageIndex(currentPage-1)}>上一页</button><button disabled={(currentPage+1)*pageSize>=visible.length} onClick={()=>setPageIndex(currentPage+1)}>下一页</button></div>}
 {!visible.length&&<section className="community-box community-empty"><b>暂无{query||courseFilter!=='全部'||kindFilter!=='全部'?'匹配的':'相关'}作品</b><p className="muted">{community?'作品需经作者授权和审核后展示。':ownPage?'从本人学习产物创建作品。':admin?'学生提交公开申请后将在这里出现。':'学生授权班级分享后，可在这里组织互评。'}</p>{community&&<button onClick={()=>navigate('我的作品')}>前往我的作品</button>}{ownPage&&<button onClick={()=>navigate('学习产物')}>查看学习产物</button>}</section>}</>}
 {draft&&<div className="overlay"><div ref={dialogRef} className="modal community-modal" role="dialog" aria-modal="true" aria-label="作品编辑"><div className="modal-head"><h2>{draft.id?'编辑作品':'创建作品'}</h2><button onClick={requestClose}>关闭</button></div>
 <form onSubmit={e=>{e.preventDefault();if(commit(saveCommunityWork(store,user,draft),'作品草稿已保存'))setDraft(null)}}>
 <label className="field">关联学习产物<select required value={draft.sourceId} onChange={e=>setDraft({...draft,sourceId:e.target.value,classShared:false})}><option value="">选择本人产物</option>{sources.map(a=><option key={a.id} value={a.id}>{a.title} · {a.kind}</option>)}</select></label>
 {!sources.length&&<p className="muted">请先在学习产物中保存成果。</p>}
 <label className="field">作品名称<input required maxLength={80} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
 <label className="field">作品简介<textarea required maxLength={1000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
 {chosenSource&&<details><summary>查看将分享的内容快照</summary><pre>{chosenSource.content}</pre></details>}
 <label className="source"><input type="checkbox" disabled={remote||!chosenSource?.courseId} checked={draft.classShared} onChange={e=>setDraft({...draft,classShared:e.target.checked})}/>授权授课教师与本课程班级互评使用此作品</label>{remote&&<p className="muted">保存草稿后，可在作品详情中单独授权班级分享。</p>}
 <p className="muted">保存草稿后可单独申请公开审核。分享内容包含所选产物快照，请先检查其中的私人信息。</p>
 <div className="modal-actions"><button type="button" onClick={requestClose}>取消</button><button className="primary" type="submit" disabled={!chosenSource||!draft.title.trim()||!draft.description.trim()}>保存草稿</button></div></form></div></div>}
 {selected&&<div className="overlay"><div ref={dialogRef} className="modal community-modal" role="dialog" aria-modal="true" aria-label="作品详情"><div className="modal-head"><h2>{selected.title}</h2><button onClick={requestClose}>关闭</button></div>
 <p className="muted">{owner(selected)} · {course(selected)} · {selected.status}</p><p>{selected.description}</p><details open><summary>作品内容</summary><pre>{selected.content}</pre></details>
 {selected.sourceRevoked&&<p role="alert">学习来源已撤销，请重新选择有效产物。</p>}
 {(ownPage||admin)&&!sourceReady&&<p className="muted">原学习产物或作者授权已失效，作品暂不能公开展示或通过审核。</p>}
 {(ownPage||admin)&&publishIssue&&<p role="status">{publishIssue}</p>}
 {(ownPage||admin)&&selected.reviewReason&&<p>审核意见：{selected.reviewReason}</p>}
 {ownPage&&<><p className="muted">班级互评授权 · {selected.classShared?'已授权':'未授权'}。公开展示与班级分享分别控制。</p>
 {selected.courseId&&<button disabled={!selected.classShared&&!sourceReady} onClick={()=>confirmAction(selected.classShared?'撤销后教师和同学将无法继续访问该作品的互评记录。确定撤销班级分享？':'授权后，授课教师可查看作品并安排本课程学生互评。确定授权？',()=>{void shareWork(selected,!selected.classShared)})}>{selected.classShared?'撤销班级分享':'授权班级互评'}</button>}
 {['草稿','审核未通过','已撤回'].includes(selected.status)&&!hasPeerHistory(selected.id)&&<button onClick={()=>{const w=selected;close();w.serverManaged?copyWork(w):edit(w)}}>{selected.serverManaged?'基于此作品新建':'编辑作品'}</button>}
 {selected.status==='草稿'&&!selected.serverManaged&&!selected.history.length&&!hasPeerHistory(selected.id)&&<button onClick={()=>confirmAction('确定删除此草稿？删除后无法恢复。',()=>{if(commit(deleteCommunityDraft(store,user,selected.id),'草稿已删除'))close()})}>删除草稿</button>}
 {hasPeerHistory(selected.id)&&<><p className="muted">作品已有互评记录，内容快照保持固定，以便追溯评价。</p>{['草稿','审核未通过','已撤回'].includes(selected.status)&&sourceReady&&<button onClick={()=>copyWork(selected)}>基于此作品新建</button>}</>}
 {['草稿','审核未通过','已撤回'].includes(selected.status)&&<><label className="source"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我确认作品内容可公开并同意提交审核</label>{!selected.snapshotId&&!sources.some(a=>a.id===selected.sourceId)&&<p className="muted">原学习产物已不可访问，无法提交公开审核。</p>}<button className="primary" disabled={busy||!consent||!sourceReady||!!publishIssue||!selected.snapshotId&&!sources.some(a=>a.id===selected.sourceId)} onClick={()=>submitWork(selected)}>提交公开审核</button></>}
 {['待审核','已公开'].includes(selected.status)&&<button onClick={()=>confirmAction(selected.status==='已公开'?'撤回后作品将立即停止公开展示。确定撤回？':'确定撤回本次公开申请？',()=>withdrawWork(selected))}>{selected.status==='已公开'?'撤回公开':'撤回申请'}</button>}
 {selected.history.length>0&&<details><summary>审核记录（{selected.history.length}）</summary>{selected.history.map((h,i)=><p key={i}>{h.status} · {date(h.time)} {h.reason}</p>)}</details>}</>}
 {community&&<><div className="actions"><button onClick={()=>toggleFavorite(selected.id)}>{activity.saved?'取消收藏':'收藏'}</button></div><h3>交流（{activity.comments.length}）</h3>{remotePage&&commentLoad==='loading'?<p role="status">正在加载评论…</p>:remotePage&&commentLoad==='error'?<p role="alert">评论加载失败。 <button onClick={()=>setCommentRetry(n=>n+1)}>重试</button></p>:!activity.comments.length&&<p className="muted">暂无评论。</p>}{activity.comments.map(c=><div className="community-comment" key={c.id}><p><b>{store.users.find(u=>u.id===c.userId)?.name||'学生'}</b> · {date(c.time)}</p><p>{c.text}</p>{c.userId===user.id&&<button onClick={()=>confirmAction('确定删除这条评论？',()=>deleteComment(c))}>删除评论</button>}</div>)}<label className="field">评论<textarea maxLength={1000} value={comment} onChange={e=>setComment(e.target.value)} placeholder="针对作品提出具体建议"/></label><button className="primary" disabled={busy||!comment.trim()} onClick={()=>postComment(selected)}>发表评论</button></>}
 {admin&&selected.status==='待审核'&&<>{reviewStale&&<p role="alert">作品版本已变化，请关闭后重新查看。</p>}<label className="field">审核决定<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="">选择审核决定</option><option value="通过" disabled={!!publishIssue}>通过</option><option value="拒绝">拒绝</option></select></label><label className="field">审核理由<textarea maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="说明通过依据或需要修改的内容"/></label><button className="primary" disabled={busy||reviewStale||!decision||!reason.trim()||decision==='通过'&&!!publishIssue} onClick={()=>reviewWork(selected)}>确认审核</button></>}
 {teacher&&<><h3>安排互评</h3>{candidates.length?<><label className="field">评价学生<select value={reviewer} onChange={e=>setReviewer(e.target.value)}><option value="">选择本课程学生</option>{candidates.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label><label className="field">评价标准<textarea maxLength={1000} value={criteria} onChange={e=>setCriteria(e.target.value)} placeholder="填写需要评价的维度与要求"/></label><button className="primary" disabled={!reviewer||!criteria.trim()} onClick={()=>{if(remotePage){void learn({action:'assign',workId:selected.id,reviewerId:reviewer,criteria},'互评任务已安排',()=>{setReviewer('');setCriteria('')})}else if(commit(assignPeerReview(store,user,selected.id,reviewer,criteria),'互评任务已安排')){setReviewer('');setCriteria('')}}}>安排互评</button></>:<p className="muted">暂无可安排的其他同课程学生，或已全部安排。</p>}
 <h3>互评记录</h3>{!selectedReviews.length&&<p className="muted">暂无互评任务。</p>}{selectedReviews.map(r=><div className="community-comment" key={r.id}><p>{store.users.find(u=>u.id===r.reviewerId)?.name} · {r.submittedAt?r.score+' 分 · '+r.feedback:'待评价'}</p><p className="muted">{r.criteria}</p>{!r.submittedAt&&<button onClick={()=>confirmAction('确定取消这项尚未提交的互评任务？',()=>{if(remotePage)void learn({action:'cancel',id:r.id},'互评任务已取消');else commit(cancelPeerReview(store,user,r.id),'互评任务已取消')})}>取消任务</button>}</div>)}</>}
 </div></div>}
 {action==='peer'&&(()=>{const r=peer.find(x=>x.id===detail);return r&&<div className="overlay"><div ref={dialogRef} className="modal community-modal" role="dialog" aria-modal="true" aria-label="课程互评"><div className="modal-head"><h2>{r.work.title}</h2><button onClick={requestClose}>关闭</button></div><p>评价标准 · {r.criteria}</p><pre>{r.work.content}</pre>{r.submittedAt?<><p>已提交 · {r.score} 分 · {date(r.submittedAt)}</p><p>评价建议：{r.feedback}</p></>:<><label className="field">评分（1–100）<input type="number" min="1" max="100" step="1" value={score} onChange={e=>setScore(e.target.value)}/></label><label className="field">评价建议<textarea maxLength={1000} value={feedback} onChange={e=>setFeedback(e.target.value)} placeholder="写出优点及可改进之处"/></label><div className="modal-actions"><button onClick={requestClose}>取消</button><button className="primary" disabled={!Number.isInteger(Number(score))||Number(score)<1||Number(score)>100||!feedback.trim()} onClick={()=>{if(remotePage)void learn({action:'feedback',id:r.id,score:Number(score),feedback},'互评已提交',close);else if(commit(submitPeerReview(store,user,r.id,Number(score),feedback),'互评已提交'))close()}}>提交评价</button></div></>}</div></div>})()}
 </div>
}
