import {TeachingError} from './remote-teaching/client.ts';
import {applySchoolAssets,readSchoolAssets} from './school-private.ts';
import {portraitOf} from './school-portrait.ts';
import {commitPrivate} from './school-private-save.ts';
import {ResourcePicker} from './resource-picker';
import {AvatarVoiceSettings} from './avatar-voice-settings';
import {voiceRequest,invalidateVoiceSelection} from './avatar-voice-client';
import {PersonalitySyncDialog,PersonalityHistory} from './personality-sync-ui';
import {AvatarIdentityFields,AvatarPersonalityFields} from './avatar-editor-fields';
import {personalityFields} from './personality-fields';
import {saveSoul} from './personal-avatar';
import {persistEditorStore,persistResourceEdit} from './local-persistence';
import {useManagementLeaveGuard,type ManagementLeaveGuard} from './use-management-leave-guard';
import {lazy,Suspense,useState,useRef,useEffect} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {avatarVisibilityLabel,saveAvatarProfile,defaultSoul,mountedKnowledge,saveAllAvatarCapabilities,saveAvatarKnowledgeGraph,removePersonalAvatar,personalAvatarRemovalIssue} from './personal-avatar';
import {avatarGraphSources,readAvatarGraphSources} from './avatar-graph-reader';
import {AvatarKnowledgeGraphPanel} from './avatar-knowledge-graph-ui';
import {generateAvatarKnowledgeGraphWithAI} from './avatar-knowledge-graph-ai';
import {knowledgeFor} from './personal-knowledge';
import {skillsFor,bindSkill,skillUnbindBlock} from './student-skills';
import {avatarMemoryEnabled} from './avatar-memory';
import {localAvatarInteractionEnabled,setLocalAvatarInteractionEnabled} from './interaction-memory';
import {AvatarHomepage} from './avatar-homepage';
import {translate as tr,useLanguage} from './i18n';
import {personalityProducts} from './avatar-personality-sync';
import {personalitySnapshot,productPersonality,samePersonality} from './avatar-personality';
import {currentProject,isCurrentStore} from './local-persistence';
import './personal-avatar.css';
import './avatar-card-refinement.css';
import './avatar-service-review.css';
import {hasAvatarTestPointer,avatarTestScope} from './avatar-test-recovery';
import {AvatarTestDialog} from './avatar-test-dialog';
import {AvatarMcpPanel} from './avatar-mcp-panel';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {mcpRefKey} from './platform-mcp';
import type {McpRef} from './platform-mcp';
import {officialKnowledgeIssue} from './official-knowledge';
import {AvatarOverviewCard} from './avatar-overview-card';
import {AvatarServiceWorkspace,avatarServices} from './avatar-service-review';
const SchoolAvatarGraph=lazy(()=>import('./school-avatar-graph').then(m=>({default:m.SchoolAvatarGraph})));
const AvatarTransferPanel=lazy(()=>import('./avatar-transfer-panel'));
type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
export function AvatarFace({a}:{a:Pick<Avatar,'name'|'image'>}){return <div className="personal-avatar-face">{a.image?<img src={a.image} alt={a.name+'头像'}/>:<span>{a.name.trim().slice(0,1)||'AI'}</span>}</div>}
export function PersonalAvatarList({store,user,setStore,notify,onChat,onConfig,onSubmit,leaveGuard}:{store:Store;user:User;onSubmit?:(a:Avatar,productId?:string)=>void;setStore:Props['setStore'];notify:Props['notify'];onChat:(id:number)=>void;onConfig:(id:number,created?:boolean,voiceSetup?:boolean,initialTab?:Tab)=>void;leaveGuard?:ManagementLeaveGuard}){
 const avatars=store.personal[user.id]?.avatars||[],[draftAvatar,setDraftAvatar]=useState<Avatar|null>(null);
 const [testId,setTestId]=useState<number|null>(null);
 useEffect(()=>{if(testId===null){const a=avatars.find(a=>hasAvatarTestPointer(store,user,a));if(a)setTestId(a.id)}},[avatars,user.id,testId,store.school]);
 const [reviewId,setReviewId]=useState<number|null>(null);
 const [transferring,setTransferring]=useState(false);
 const commit=(next:Store,label='配置已保存')=>{if(store.school){notify('当前学校账户不支持此操作。');return false}if(next===store){notify('未保存，请检查输入及权限');return false}try{if(!isCurrentStore(store)){setStore(currentProject());notify('数据已在其他页面更新，请重新确认后操作。');return false}persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'存储失败，配置未保存');return false}setStore(next);notify(label);return true};
 if(draftAvatar)return <PersonalAvatarConfig store={store} user={user} setStore={setStore} notify={notify} avatar={draftAvatar} creatingDraft onDraftCreated={(id,tab)=>{setDraftAvatar(null);onConfig(id,true,false,tab)}} onLeads={()=>{}} onBack={()=>setDraftAvatar(null)} onChat={()=>{}} onKnowledge={()=>{}} onSkills={()=>{}} onMemory={()=>{}} onVoices={()=>{}} leaveGuard={leaveGuard}/>;
 return <><div className="heading"><div><h1>我的分身</h1><p>创建、配置分身，并将智能服务提交审核。</p></div><div className="actions">
 <button type="button" onClick={()=>setTransferring(true)}>迁移分身文本</button>
 <button className="primary" onClick={()=>setDraftAvatar({...defaultSoul,id:-1,name:'',intro:'',visibility:'仅自己'})}>＋ 创建分身</button></div></div>
 {transferring&&<Suspense fallback={<p role="status">正在清点本机资料…</p>}><AvatarTransferPanel key={user.id} store={store} user={user} close={()=>setTransferring(false)}/></Suspense>}
 <div className="personal-avatar-grid">{avatars.map((a,i)=><AvatarOverviewCard key={a.id} avatar={a.school?{...a,image:portraitOf(a)}:a} primary={i===0} store={store} user={user} onTest={()=>setTestId(a.id)} onConfig={()=>onConfig(a.id)} onReview={()=>onSubmit&&!avatarServices(store,user,a.id).length?onSubmit(a):setReviewId(a.id)}/>)}</div>
 {!avatars.length&&<section className="empty">尚未创建分身，创建第一个分身后将自动设为主分身。</section>}
 {testId!==null&&avatars.some(a=>a.id===testId)&&<AvatarTestDialog key={avatarTestScope(store,user,avatars.find(a=>a.id===testId)!)} store={store} user={user} avatar={avatars.find(a=>a.id===testId)!} setStore={setStore} onClose={()=>setTestId(null)}/>}
 {reviewId!==null&&avatars.some(a=>a.id===reviewId)&&<AvatarServiceWorkspace onSubmit={onSubmit} store={store} user={user} avatar={avatars.find(a=>a.id===reviewId)!} commit={commit} onClose={()=>setReviewId(null)} onConfigure={()=>{setReviewId(null);onConfig(reviewId,true)}}/>}
 </>
}
const tabs=['基本信息','人格','能力配置','知识图谱','声音设置','主页'] as const;
type Tab=typeof tabs[number];
const tabEnglish:Record<Tab,string>={'基本信息':'Basic information','人格':'Personality','能力配置':'Capabilities','知识图谱':'Knowledge graph','声音设置':'Voice settings','主页':'Profile'};
type Option={id:string;name:string;description:string;source?:string;disabled?:boolean;locked?:boolean};
const equalIds=(a:string[],b:string[])=>[...a].sort().join('|')===[...b].sort().join('|');
export function PersonalAvatarConfig({store,user,setStore,notify,avatar,onBack,onChat,onKnowledge,onSkills,onMemory,onVoices,initialTab='基本信息',leaveGuard,creatingDraft=false,onDraftCreated}:Props&{avatar:Avatar;initialTab?:Tab;onLeads:()=>void;onBack:()=>void;onChat:()=>void;onKnowledge:()=>void;onSkills:()=>void;onMemory:()=>void;onVoices:()=>void;leaveGuard?:{current:(()=>boolean)|null};creatingDraft?:boolean;onDraftCreated?:(id:number,tab:Tab)=>void}){
 const a=avatar,id=a.id,avatars=store.personal[user.id]?.avatars||[],[tab,setTab]=useState<Tab>(initialTab);
 const graphActive=useRef(false);useEffect(()=>{graphActive.current=tab==='知识图谱';return()=>{graphActive.current=false}},[user.id,id,tab]);
 const language=useLanguage();
 const [testing,setTesting]=useState(false);
 useEffect(()=>{if(!creatingDraft&&hasAvatarTestPointer(store,user,a))setTesting(true)},[a,user.id,store.school,creatingDraft]);
 const basicSaved={name:a.name,intro:a.intro,visibility:a.visibility,image:portraitOf(a),consultation:!!a.consultation};
 const soulSaved={identity:a.identity||defaultSoul.identity,values:a.values||defaultSoul.values,style:a.style||defaultSoul.style,boundaries:a.boundaries||defaultSoul.boundaries};
 const skills=skillsFor(store,user),knowledge=knowledgeFor(store,user);
 const savedBases=mountedKnowledge(store,user,id).map(k=>k.id),savedChildren=(a.childAgentIds||[]).filter(n=>n!==id&&avatars.some(v=>v.id===n)),savedSkills=skills.filter(k=>k.enabled&&k.avatarIds.includes(id)&&!(k.kind==='agent'&&(Number(k.config)===id||!avatars.some(x=>x.id===Number(k.config))))).map(k=>k.id),savedMemory=avatarMemoryEnabled(store,user,id);
 const [basic,setBasic]=useState<{name:string;intro:string;visibility:string;image?:string;consultation?:boolean}>(basicSaved),[officialIds,setOfficialIds]=useState(a.officialKnowledgeIds||[]),[soul,setSoul]=useState(soulSaved),[bases,setBases]=useState(savedBases),[children,setChildren]=useState(savedChildren),[selectedSkills,setSelectedSkills]=useState(savedSkills),[picker,setPicker]=useState<'知识库'|'技能库'|'分身'|null>(null),[mcpRefs,setMcpRefs]=useState<McpRef[]>(a.mcpTools||[]);
 const basicDirty=basic.name!==basicSaved.name||basic.intro!==basicSaved.intro||basic.visibility!==basicSaved.visibility||basic.image!==basicSaved.image;
 const soulDirty=JSON.stringify(soul)!==JSON.stringify(soulSaved);
 const needsPersonalitySync=personalityProducts(store,user.id,id).some(p=>!samePersonality(productPersonality(store,user.id,p),personalitySnapshot(soulSaved))&&!(p.personalityRevision?.status==='待审核'&&samePersonality(p.personalityRevision.candidate,personalitySnapshot(soulSaved))));
 const mcpDirty=!equalIds(mcpRefs.map(mcpRefKey),(a.mcpTools||[]).map(mcpRefKey));
 const capabilityDirty=mcpDirty||!equalIds(officialIds,a.officialKnowledgeIds||[])||!equalIds(bases,savedBases)||!equalIds(children.map(String),savedChildren.map(String))||!equalIds(selectedSkills,savedSkills);
 const dirty=basicDirty||soulDirty||capabilityDirty;
 const [formError,setFormError]=useState(''),[imageBusy,setImageBusy]=useState(false),[syncOpen,setSyncOpen]=useState(false),[voiceDeleting,setVoiceDeleting]=useState(false);
 const basicVersion=JSON.stringify(basicSaved),soulVersion=JSON.stringify(soulSaved);
 const basicVersionRef=useRef(basicVersion),soulVersionRef=useRef(soulVersion);
 useEffect(()=>{if(basicVersionRef.current===basicVersion)return;const previous=basicVersionRef.current;basicVersionRef.current=basicVersion;const old=JSON.parse(previous);const changed=basic.name!==old.name||basic.intro!==old.intro||basic.visibility!==old.visibility||basic.image!==old.image;setBasic(basicSaved);if(changed&&!(basic.name.trim()===basicSaved.name&&basic.intro.trim()===basicSaved.intro&&basic.visibility===basicSaved.visibility&&basic.image===basicSaved.image)){setFormError('分身信息已在其他页面更新，请重新确认后修改。')}},[basicVersion]);
 useEffect(()=>{if(soulVersionRef.current===soulVersion)return;const previous=soulVersionRef.current;soulVersionRef.current=soulVersion;const changed=JSON.stringify(soul)!==previous;setSoul(soulSaved);if(changed&&JSON.stringify(soul)!==soulVersion)setFormError('人格配置已在其他页面更新，请重新确认后修改。')},[soulVersion]);
  const resourceVersion=JSON.stringify([store.officialKnowledge?.map(k=>[k.id,k.enabled,k.visibility,k.updatedAt,k.entries.map(e=>[e.id,e.title,e.enabled,e.updatedAt])]),a.officialKnowledgeIds,knowledge.map(k=>[k.id,k.updatedAt,k.entries.map(e=>[e.id,e.title,e.enabled,e.updatedAt])]),skills.map(k=>[k.id,k.enabled,k.kind,k.config]),avatars.map(x=>[x.id,x.childAgentIds]),savedBases,savedChildren,savedSkills,savedMemory,a.mcpTools]);
 const resourceVersionRef=useRef(resourceVersion);
 useEffect(()=>{if(resourceVersionRef.current===resourceVersion)return;resourceVersionRef.current=resourceVersion;if(capabilityDirty){notify('资源或能力配置已更新，当前修改已保留，请重新确认选择。');return}setBases(savedBases);setOfficialIds(a.officialKnowledgeIds||[]);setChildren(savedChildren);setSelectedSkills(savedSkills);setMcpRefs(a.mcpTools||[])},[resourceVersion]);
 const reset=()=>{setFormError('');setBasic(basicSaved);setSoul(soulSaved);setBases(savedBases);setOfficialIds(a.officialKnowledgeIds||[]);setChildren(savedChildren);setSelectedSkills(savedSkills);setMcpRefs(a.mcpTools||[])};
 const homeNavigationGuard=useRef<(()=>boolean)|null>(null);
 const voiceNavigationGuard=useRef<(()=>boolean)|null>(null);
 const allowLeave=()=>{if(imageBusy||voiceDeleting){notify(voiceDeleting?'正在删除分身，请稍候。':'头像正在处理，请稍后再离开。');return false}if(homeNavigationGuard.current&&!homeNavigationGuard.current())return false;if(voiceNavigationGuard.current&&!voiceNavigationGuard.current())return false;return !dirty||window.confirm('当前配置尚未保存，是否放弃修改？')};
 useEffect(()=>{if(leaveGuard)leaveGuard.current=allowLeave;return()=>{if(leaveGuard)leaveGuard.current=null}},[dirty,imageBusy,voiceDeleting,leaveGuard]);
 const switchTab=(t:Tab)=>{if(t===tab)return;if(creatingDraft&&t!=='基本信息'){if(!basic.name.trim()){setFormError('请先填写分身名称，再创建并进入此配置项。');return}createDraft(t);return}if(allowLeave()){if(dirty)reset();setFormError('');setTab(t)}};
 const leave=(fn:()=>void)=>{if(allowLeave()){if(leaveGuard)leaveGuard.current=null;fn()}};
 const commit=(next:Store,label='配置已保存')=>{if(store.school){notify('当前学校账户不支持此操作。');return false}if(next===store){notify('未保存，请检查输入及权限');return false}try{if(!isCurrentStore(store)){setStore(currentProject());notify('数据已在其他页面更新，请重新确认后操作。');return false}persistEditorStore(next,store)}catch{notify('浏览器存储空间不足，配置未保存');return false}setStore(next);notify(label);return true};
 const writing=useRef(false);
 const persist=async(next:Store,label='配置已保存',target=id,edit?:{image?:string})=>{
  if(!store.school)return commit(next,label)?target:undefined;
  if(writing.current)return;
  writing.current=true;
  try{
   const result=await commitPrivate(store,next,'avatar',target,undefined,edit);
   setStore(result.apply);notify(label);return Number(result.saved);
  }catch(e){
   if(tab==='主页'&&edit&&e instanceof TeachingError&&e.status===409){
    // Keep the editor draft intact while the existing conflict/reload controls
    // compare it with the authoritative profile from the other device.
    const me=store.school;
    try{
     const latest=await readSchoolAssets(me,'我的分身',new AbortController().signal);
     setStore(s=>s.school===me&&s.schoolAssets===store.schoolAssets?applySchoolAssets(s,latest):s);
    }catch{notify('资料暂时无法读取，请联网后重新打开。');return}
   }
   notify(e instanceof Error?e.message:'配置未保存。')
  }finally{writing.current=false}
 };
 const deleteAvatar=async()=>{
  if(voiceDeleting||personalAvatarRemovalIssue(store,user,id))return;

  if(!store.school&&!isCurrentStore(store)){setStore(currentProject());notify('分身数据已在其他页面更新，请重新确认后删除。');return}
  if(!window.confirm('删除此分身？个人声音库、知识库、技能和历史记录将保留。'))return;
  setVoiceDeleting(true);
  try{
   if(!store.school)try{await voiceRequest({action:'select',avatarId:id,kind:'default'},AbortSignal.timeout(10000));invalidateVoiceSelection()}
   catch{if(!window.confirm('暂时无法清除分身的声音选择记录。个人声音库会保留，仍要删除分身？'))return}
   if(await persist(removePersonalAvatar(store,user,id),'已删除分身')){if(leaveGuard)leaveGuard.current=null;onBack()}
  }catch(e){notify('分身未删除，请重试。'+(e instanceof Error?e.message:''))}
  finally{setVoiceDeleting(false)}
 };
 const createDraft=async(nextTab:Tab)=>{setFormError('');if(!basic.name.trim()){setTab('基本信息');setFormError('请先填写分身名称');return}const next=saveAvatarProfile(store,user,{name:basic.name,intro:basic.intro,visibility:'仅自己',image:store.school?undefined:basic.image});const v=next.personal[user.id]?.avatars.find(x=>!avatars.some(old=>old.id===x.id));if(next===store||!v){setFormError('创建失败，请检查名称及形象信息');return}const saved=await persist(next,'分身已创建，继续配置',v.id,{image:basic.image});if(saved!==undefined)onDraftCreated?.(saved,nextTab)};
 const saveBasic=async()=>{setFormError('');if(creatingDraft){createDraft('基本信息');return}if(!basic.name.trim()){setFormError('请填写分身名称');return}const next=saveAvatarProfile(store,user,{id,name:basic.name,intro:basic.intro,visibility:basic.visibility,image:store.school?undefined:basic.image});if(await persist(next,'配置已保存',id,{image:basic.image})){const v=next.personal[user.id].avatars.find(x=>x.id===id)!;setBasic({name:v.name,intro:v.intro,visibility:v.visibility,image:store.school?basic.image:v.image,consultation:!!v.consultation})}};
 const savePersonality=()=>{setFormError('');const invalid=personalityFields.find(f=>!soul[f.key].trim());if(invalid){setFormError(invalid.required);return}setSyncOpen(true)};
 const restoreSoul=(next:Store)=>{const v=next.personal[user.id].avatars.find(x=>x.id===id);if(v)setSoul({identity:v.identity||defaultSoul.identity,values:v.values||defaultSoul.values,style:v.style||defaultSoul.style,boundaries:v.boundaries||defaultSoul.boundaries})};

 const personalKbOptions:Option[]=knowledge.map(k=>({id:'personal:'+k.id,name:k.name,source:'个人知识库',description:k.entries.filter(e=>e.enabled).length+' 条启用资料'}));
 const officialKbOptions:Option[]=(store.officialKnowledge||[]).filter(k=>k.enabled&&k.visibility==='公开使用'||officialIds.includes(k.id)).map(k=>{const unavailable=officialKnowledgeIssue(store,[k.id],true);return {id:'official:'+k.id,name:k.name,source:'官方知识库',description:unavailable?'授权或内容已失效，请移除':k.entries.filter(e=>e.enabled).length+' 条启用资料',disabled:unavailable}});
 for(const k of officialIds)if(!officialKbOptions.some(x=>x.id==='official:'+k))officialKbOptions.push({id:'official:'+k,name:'已失效知识库',source:'官方知识库',description:'授权已失效，请移除',disabled:true});
 const kbOptions=[...officialKbOptions,...personalKbOptions];
 const selectedKb=[...officialIds.map(k=>'official:'+k),...bases.map(k=>'personal:'+k)];
  const mountedPersonalBases=knowledge.filter(k=>bases.includes(k.id));
  const mountedOfficialBases=(store.officialKnowledge||[]).filter(k=>officialIds.includes(k.id));
 const graphSources=avatarGraphSources(store,user,id);
 const reaches=(start:number,seen=new Set<number>()):boolean=>{if(start===id)return true;if(seen.has(start))return false;seen.add(start);const direct=avatars.find(x=>x.id===start)?.childAgentIds||[],indirect=skills.filter(k=>k.enabled&&k.kind==='agent'&&k.avatarIds.includes(start)&&avatars.some(x=>x.id===Number(k.config))).map(k=>Number(k.config));return [...direct,...indirect].some(x=>reaches(x,seen))};
 const skillOptions:Option[]=skills.map(k=>{const legacy=!['builtin','prompt'].includes(k.kind),invalid=k.kind==='agent'&&!avatars.some(x=>x.id===Number(k.config)),cycle=k.kind==='agent'&&reaches(Number(k.config)),locked=!!skillUnbindBlock(store,user,k.id,id)&&k.enabled;return {id:k.id,name:k.name,locked,source:k.kind==='builtin'?'官方技能':'个人技能',description:[k.kind==='builtin'?'平台提供':k.kind==='prompt'?'指令技能':k.kind==='HTTPAPI'?'HTTP API':k.kind==='script'?'脚本技能':'智能体技能',k.description,invalid?'目标分身已失效':!k.enabled?'已停用':legacy?'历史类型，无法用于服务会话':cycle?'不可选：会形成循环调用':'已启用',locked?'关联服务审核中或已发布，需先撤回或下架':undefined].filter(Boolean).join(' · '),disabled:invalid||!k.enabled||cycle||(legacy&&!k.avatarIds.includes(id))}});
 const childOptions:Option[]=avatars.filter(x=>x.id!==id).map(x=>({id:String(x.id),name:x.name,description:reaches(x.id)?'不可选：会形成循环调用':avatarVisibilityLabel(x.visibility),disabled:reaches(x.id)}));
 const showSelection=(options:Option[],ids:string[],empty:string)=>{const selected=options.filter(x=>ids.includes(x.id)),visible=selected.slice(0,selected.length>3?2:3);return <div className="avatar-selected-summary avatar-resource-summary">{selected.length?<>{visible.map(x=><span key={x.id} title={[x.source,x.description].filter(Boolean).join(" · ")}>{x.name}{x.disabled?"（已失效）":""}</span>)}{selected.length>visible.length&&<small>另有 {selected.length-visible.length} 个</small>}</>:<small>{empty}</small>}</div>};
 const actions=(changed:boolean,save:()=>void)=><div className="modal-actions">{formError&&<p className="consult-error" role="alert">{tr(formError)}</p>}<button disabled={!changed||imageBusy} onClick={reset}>取消修改</button><button className="primary" disabled={!changed||imageBusy} onClick={save}>{creatingDraft?'创建分身':'保存配置'}</button></div>;
 return <div className="avatar-config"><button className="back-link" onClick={()=>leave(onBack)}>← 返回分身列表</button><section className="avatar-config-head"><AvatarFace a={basicSaved}/><div><h2>{creatingDraft?'创建分身':a.name}</h2><div className="avatar-card-meta">{!creatingDraft&&avatars[0]?.id===id&&<span className="avatar-main-label">主分身</span>}<small>{avatarVisibilityLabel(a.visibility)}</small></div><p className="muted">{creatingDraft?'填写名称后点击其他标签，会先创建分身并直接进入对应配置。':a.intro||'暂无简介'}</p></div>{!creatingDraft&&<button className="primary" onClick={()=>leave(()=>setTesting(true))}>对话测试</button>}</section>{!creatingDraft&&testing&&<AvatarTestDialog key={avatarTestScope(store,user,a)} store={store} user={user} avatar={a} setStore={setStore} onClose={()=>setTesting(false)}/>}<div className="tabs avatar-config-tabs">{tabs.map(t=><button key={t} className={tab===t?'selected':''} onClick={()=>switchTab(t)}>{language==='en'?tabEnglish[t]:t}</button>)}</div><section className="avatar-config-body">
 {tab==='基本信息'&&<><AvatarIdentityFields name={basic.name} intro={basic.intro} image={basic.image} onChange={v=>{setBasic(d=>({...d,...v}));setFormError('')}} onImage={image=>setBasic(d=>({...d,image}))} onBusy={setImageBusy}/><p className="muted">{creatingDraft?'分身仅自己可用。保存后进入完整配置页，可继续设置人格、能力、知识图谱、声音和主页。':'分身用于个人配置。面向资源广场展示时，请创建智能服务并提交平台审核。'}</p>{actions(basicDirty,saveBasic)}{!creatingDraft&&avatars[0]?.id!==id&&<div className="avatar-delete-section"><p className="muted">删除分身将保留个人声音库、知识库、技能、记忆和历史记录。</p><button disabled={voiceDeleting||!!personalAvatarRemovalIssue(store,user,id)} onClick={()=>void deleteAvatar()}>{voiceDeleting?'正在删除…':'删除分身'}</button>{personalAvatarRemovalIssue(store,user,id)&&<small>{personalAvatarRemovalIssue(store,user,id)}</small>}</div>}</>}
 {tab==='人格'&&<><div className="avatar-section-title"><h2>人格</h2><p className="muted">定义分身的角色、价值观、沟通方式和行为原则。</p></div><AvatarPersonalityFields value={soul} onChange={value=>{setFormError('');setSoul(value)}}/><p className="muted">人格设定不能覆盖平台安全及教学规则。保存时可选择将人格变更提交至师生商品审核。安全规则命中时请先修改。</p>{actions(soulDirty,savePersonality)}{!soulDirty&&needsPersonalitySync&&<div className="actions"><span className="muted">部分已发布商品使用不同的人格版本，可提交变更审核。</span><button onClick={savePersonality}>提交商品人格变更</button></div>}<PersonalityHistory store={store} user={user} avatarId={id} commit={commit} onRestored={restoreSoul} onLoadDraft={p=>{setFormError('');setSoul(p)}} dirty={soulDirty}/>{syncOpen&&<PersonalitySyncDialog store={store} user={user} avatarId={id} soul={soul} onClose={()=>setSyncOpen(false)} commit={async(s,label)=>!!await persist(s,label)} onSaved={restoreSoul}/>}</>}
 {tab==='能力配置'&&<><div className="avatar-section-title"><h2>能力配置</h2><p className="muted">为当前分身配置知识、技能、记忆及协作能力。</p></div><div className="avatar-feature-grid avatar-capability-grid">
  <section className="avatar-feature"><div className="avatar-capability-heading"><h2>知识库</h2><small>已选 {bases.length+officialIds.length} 个</small></div><p>选择个人知识库或平台开放的官方知识库，为当前分身提供参考资料。</p>{showSelection(kbOptions,selectedKb,'暂未关联知识库')}{(mountedPersonalBases.length>0||mountedOfficialBases.length>0)&&<div className="avatar-mounted-knowledge" aria-label="已挂载知识库内容">{mountedPersonalBases.map(base=>{const entries=base.entries.filter(entry=>entry.enabled).sort((x,y)=>y.updatedAt.localeCompare(x.updatedAt));return <article key={base.id}><header><b>{base.name}</b><span>{entries.length} 条启用内容</span></header>{entries.length?<p title={entries[0].title}>最近更新：{entries[0].title}</p>:<p>暂无启用内容</p>}</article>})}{mountedOfficialBases.map(base=>{const entries=base.entries.filter(entry=>entry.enabled).sort((x,y)=>y.updatedAt.localeCompare(x.updatedAt));return <article key={'official:'+base.id}><header><b>{base.name}</b><span>{entries.length} 条启用内容</span></header>{entries.length?<p title={entries[0].title}>最近更新：{entries[0].title}</p>:<p>暂无启用内容</p>}</article>})}</div>}<div className="actions"><button onClick={()=>leave(onKnowledge)}>管理个人知识库</button><button onClick={()=>setPicker('知识库')}>选择知识库</button></div></section>
 <section className="avatar-feature"><div className="avatar-capability-heading"><h2>技能库</h2><small>已选 {selectedSkills.length} 个</small></div><p>指令技能和内置技能可用于服务会话。历史接口、脚本和智能体技能仅保留已有配置，无法发布为会话服务。</p>{showSelection(skillOptions,selectedSkills,'暂未关联技能')}{skills.filter(k=>k.avatarIds.includes(id)&&skillOptions.find(o=>o.id===k.id)?.disabled).map(k=><div className="course-list-toolbar" key={k.id}><small>{k.name} · {skillOptions.find(o=>o.id===k.id)?.description}</small><button disabled={capabilityDirty||!!skillUnbindBlock(store,user,k.id,id)} title={skillUnbindBlock(store,user,k.id,id)||(capabilityDirty?'请先保存或取消当前配置修改':'解除不可用技能的关联')} onClick={()=>{if(window.confirm('解除“'+k.name+'”与当前分身的关联？'))void persist(bindSkill(store,user,k.id,id,false),'技能关联已解除')}}>解除关联</button></div>)}<div className="actions"><button onClick={()=>leave(onSkills)}>管理技能</button><button onClick={()=>setPicker('技能库')}>选择技能</button></div></section>
 <AvatarMcpPanel store={store} user={user} avatarId={id} refs={mcpRefs} onChange={setMcpRefs} commit={commit}/>
 <section className="avatar-feature avatar-interaction-memory"><div className="avatar-capability-heading"><h2>互动记忆</h2><small>{store.school?'校园个人记忆':localAvatarInteractionEnabled(store,user,id)?'已开启':'已关闭'}</small></div><p>{store.school?'在记忆管理中可开启或撤回本人授权。只记录自己与本人分身已结算的普通会话，使用挂载知识时只记来源；不收录课程、小组、市场或访客对话。':'只在本人同意后关联自己的普通会话；不整理访客、课程、小组或市场会话。撤回同意后不再召回旧记录。'}</p>{!store.school&&<label className="avatar-memory-switch"><input type="checkbox" role="switch" aria-label="启用互动记忆" disabled={store.personal[user.id]?.localInteractionEpoch===null} checked={localAvatarInteractionEnabled(store,user,id)} onChange={event=>commit(setLocalAvatarInteractionEnabled(store,user,id,event.target.checked),event.target.checked?'互动记忆已开启':'互动记忆已关闭')}/><span>{store.personal[user.id]?.localInteractionEpoch===null?'请先在记忆管理中启用互动记忆':'启用互动记忆'}</span></label>}<div className="actions"><button type="button" onClick={()=>leave(onMemory)}>管理个人记忆</button></div></section>
 <section className="avatar-feature"><div className="avatar-capability-heading"><h2>子智能体调用</h2><small>已选 {children.length} 个</small></div><p>配置其他分身协作，实际多级执行待接入。</p>{showSelection(childOptions,children.map(String),'暂未关联其他分身')}<div className="actions"><button onClick={()=>setPicker('分身')}>选择分身</button></div></section></div>{actions(capabilityDirty,async()=>{const next=saveAllAvatarCapabilities(store,user,id,bases,children,selectedSkills,avatarMemoryEnabled(store,user,id),officialIds,mcpDirty?mcpRefs:undefined);if(await persist(next)){setBases(mountedKnowledge(next,user,id).map(k=>k.id));setSelectedSkills(skillsFor(next,user).filter(k=>k.enabled&&k.avatarIds.includes(id)).map(k=>k.id));setChildren(next.personal[user.id].avatars.find(x=>x.id===id)?.childAgentIds||[]);setMcpRefs(next.personal[user.id].avatars.find(x=>x.id===id)?.mcpTools||[])}})}
 {picker&&<ResourcePicker key={picker} title={'选择'+picker} options={picker==='知识库'?kbOptions:picker==='技能库'?skillOptions:childOptions} selected={picker==='知识库'?selectedKb:picker==='技能库'?selectedSkills:children.map(String)} onClose={()=>setPicker(null)} onConfirm={ids=>{if(picker==='知识库'){setBases(ids.filter(k=>k.startsWith('personal:')).map(k=>k.slice(9)));setOfficialIds(ids.filter(k=>k.startsWith('official:')).map(k=>k.slice(9)))}else if(picker==='技能库')setSelectedSkills(ids);else setChildren(ids.map(Number));setPicker(null)}}/>}</>}
 {tab==='知识图谱'&&!!store.school&&<Suspense fallback={<p role="status">正在读取分身图谱…</p>}><SchoolAvatarGraph store={store} avatar={a} onKnowledge={()=>leave(onKnowledge)}/></Suspense>}
 {tab==='知识图谱'&&!store.school&&<AvatarKnowledgeGraphPanel avatarName={a.name} graph={a.knowledgeGraph} sources={graphSources} onGenerate={async selected=>{const {sources,verify}=await readAvatarGraphSources(store,user,id,selected);const check=async()=>{if(!graphActive.current)throw Error('已离开当前知识图谱，请重新生成。');await verify();if(!graphActive.current)throw Error('已离开当前知识图谱，请重新生成。')};await check();const result=await generateAvatarKnowledgeGraphWithAI(sources,check);await check();return result}} onSave={(graph,label)=>{const next=saveAvatarKnowledgeGraph(store,user,id,graph);commit(next,label||'知识图谱已保存')}} onDelete={()=>commit(saveAvatarKnowledgeGraph(store,user,id,undefined),'知识图谱已删除')}/>}
 {tab==='声音设置'&&<AvatarVoiceSettings key={id} avatarId={id} guard={voiceNavigationGuard} onManageVoices={onVoices} requestRecord={initialTab==='声音设置'}/>}
 {tab==='主页'&&<AvatarHomepage store={store} user={user} avatar={a.school?{...a,image:portraitOf(a)}:a}
  commit={async(next,label,edit)=>(await persist(next,label,id,edit))!==undefined} navigationGuard={homeNavigationGuard}/>}
 </section></div>
}
