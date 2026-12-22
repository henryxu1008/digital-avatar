import {remoteMemory} from './memory-client';
import {AvatarVoiceSettings} from './avatar-voice-settings';
import {voiceRequest,invalidateVoiceSelection} from './avatar-voice-client';
import type {VoiceChoice} from './avatar-voice-client';
import {PersonalCreateVoice} from './personal-create-voice';
import {MemoryChatEntry} from './remote-memory';
import {PersonalitySyncDialog,PersonalityHistory} from './personality-sync-ui';
import {AvatarEditorFrame,AvatarIdentityFields,AvatarPersonalityFields} from './avatar-editor-fields';
import {personalityRisk} from './avatar-personality-sync';
import {saveSoul} from './personal-avatar';
import {persistEditorStore} from './local-persistence';
import {useManagementLeaveGuard,type ManagementLeaveGuard} from './use-management-leave-guard';
import {useState,useRef,useEffect} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {avatarVisibilityLabel,saveAvatarProfile,defaultSoul,mountedKnowledge,saveAllAvatarCapabilities,removePersonalAvatar,personalAvatarRemovalIssue} from './personal-avatar';
import {knowledgeFor} from './personal-knowledge';
import {skillsFor,bindSkill,skillUnbindBlock} from './student-skills';
import {memorySettings,avatarMemoryEnabled} from './avatar-memory';
import {AvatarHomepage} from './avatar-homepage';
import {useLanguage} from './i18n';
import {personalityProducts} from './avatar-personality-sync';
import {personalitySnapshot,productPersonality,samePersonality} from './avatar-personality';
import {STORE_KEY,loadStore} from './identity';
import './personal-avatar.css';
import './avatar-card-refinement.css';
import './avatar-service-review.css';
import {AvatarTestDialog} from './avatar-test-dialog';
import {AvatarMcpPanel} from './avatar-mcp-panel';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {mcpRefKey} from './platform-mcp';
import type {McpRef} from './platform-mcp';
import {officialKnowledgeIssue} from './official-knowledge';
import {AvatarOverviewCard} from './avatar-overview-card';
import {AvatarServiceWorkspace} from './avatar-service-review';
type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
export function AvatarFace({a}:{a:Pick<Avatar,'name'|'image'>}){return <div className="personal-avatar-face">{a.image?<img src={a.image} alt={a.name+'头像'}/>:<span>{a.name.trim().slice(0,1)||'AI'}</span>}</div>}
function PersonalAvatarCreateDialog({store,user,setStore,notify,onClose,onCreated,leaveGuard}:Props&{onClose:()=>void;onCreated:(id:number,openVoice?:boolean)=>void;leaveGuard?:ManagementLeaveGuard}){
 const initialSoul={...defaultSoul,identity:user.role==='教师端'?'教学助手，协助整理课程资料、备课和设计教学活动。':'学习伙伴，协助梳理知识点、制定学习计划和复习练习。'};
 const [profile,setProfile]=useState<{name:string;intro:string;image?:string}>({name:'',intro:''});
 const [soul,setSoul]=useState(initialSoul),[tab,setTab]=useState(0),[error,setError]=useState(''),[imageBusy,setImageBusy]=useState(false);
 const [voice,setVoice]=useState<VoiceChoice>(null),[recordAfter,setRecordAfter]=useState(false),[saving,setSaving]=useState(false);
 const errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(error&&errorRef.current){errorRef.current.focus();errorRef.current.scrollIntoView({block:'nearest'})}},[error,tab]);
 const creating=useRef(false),dirty=!!(profile.name||profile.intro||profile.image||voice||recordAfter)||JSON.stringify(soul)!==JSON.stringify(initialSoul);
 const close=()=>{if(imageBusy||creating.current)return;if(dirty&&!window.confirm('放弃尚未创建的分身配置？'))return;onClose()};
 useManagementLeaveGuard(dirty||imageBusy||saving,leaveGuard,{busy:imageBusy||saving,notify});
 const create=async()=>{
  if(creating.current||imageBusy)return;
  if(!profile.name.trim()){setTab(0);setError('请填写分身名称');return}
  if(Object.values(soul).some(v=>!v.trim())||personalityRisk(store,soul)){setTab(1);setError('请填写完整且符合平台安全规则的人格设定。');return}
  const next=saveAvatarProfile(store,user,{...profile,visibility:'仅自己'});
  const created=next.personal[user.id]?.avatars.find(a=>!store.personal[user.id]?.avatars.some(old=>old.id===a.id));
  if(next===store||!created){setError('创建失败，请检查名称及形象信息');return}
  const configured=saveSoul(next,user,created.id,soul);
  if(configured===next){setTab(1);setError('人格配置保存失败，请检查设定。');return}
  creating.current=true;
  try{persistEditorStore(configured,store)}catch(e){creating.current=false;setError(e instanceof Error?e.message:'存储失败，未创建分身。');return}
  setSaving(true);
  let openVoice=recordAfter;
  if(voice){
   try{await voiceRequest({action:'select',avatarId:created.id,...voice},AbortSignal.timeout(15000));invalidateVoiceSelection()}
   catch{openVoice=true;notify('分身已创建，音色未保存，请在声音设置中重新选择。')}
  }
  if(leaveGuard)leaveGuard.current=null;
  setStore(configured);if(!openVoice)notify('分身创建成功');onCreated(created.id,openVoice);
 };
 return <AvatarEditorFrame title="创建分身" subtitle="先设置基本信息和人格，创建后按需配置能力。" label="创建分身"
  steps={[{name:'基本信息',description:'名称、简介与头像'},{name:'人格工程',description:'身份、风格与行为边界'},{name:'声音设置',description:'选择官方或私人音色'}]}
  active={tab} onStep={i=>{setTab(i);setError('')}} onClose={close} locked={imageBusy||saving}
  footer={<><span className="official-foot-status">仅自己可用</span><button disabled={imageBusy||saving} onClick={close}>取消</button><button className="primary" disabled={imageBusy||saving} onClick={()=>void create()}>{saving?'创建中…':'创建并配置'}</button></>}>
  {error&&<p ref={errorRef} tabIndex={-1} role="alert" className="official-error">{error}</p>}
  {tab===0?<><AvatarIdentityFields name={profile.name} intro={profile.intro} image={profile.image} onChange={v=>{setProfile(p=>({...p,...v}));setError('')}} onImage={image=>setProfile(p=>({...p,image}))} onBusy={setImageBusy}/>
   <p className="official-note">{user.role==='教师端'?'可用于备课与教学辅助。':'可用于学习与知识整理。'}创建后可关联知识库和技能，发布服务需提交审核。</p></>:
   tab===1?<><AvatarPersonalityFields value={soul} onChange={v=>{setSoul(v);setError('')}}/><p className="official-note">人格用于分身对话，平台安全规则始终有效。</p></>:
   <PersonalCreateVoice choice={voice} onChange={setVoice} recordAfter={recordAfter} onRecordAfter={setRecordAfter}/>}
 </AvatarEditorFrame>;
}
export function PersonalAvatarList({store,user,setStore,notify,onChat,onConfig,leaveGuard}:{store:Store;user:User;setStore:Props['setStore'];notify:Props['notify'];onChat:(id:number)=>void;onConfig:(id:number,created?:boolean,voiceSetup?:boolean)=>void;leaveGuard?:ManagementLeaveGuard}){
 const avatars=store.personal[user.id]?.avatars||[],[creating,setCreating]=useState(false);
 const [testId,setTestId]=useState<number|null>(null);
 const [reviewId,setReviewId]=useState<number|null>(null);
 const commit=(next:Store,label='配置已保存')=>{if(next===store){notify('未保存，请检查输入及权限');return false}try{const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(store)&&JSON.stringify(loadStore())!==JSON.stringify(store)){setStore(loadStore());notify('数据已在其他页面更新，请重新确认后操作。');return false}persistEditorStore(next,store)}catch(e){notify(e instanceof Error?e.message:'存储失败，配置未保存');return false}setStore(next);notify(label);return true};
 return <><div className="heading"><div><h1>我的分身</h1><p>创建、配置分身，并将智能服务提交审核。</p></div><button className="primary" onClick={()=>setCreating(true)}>＋ 创建分身</button></div>
 <div className="personal-avatar-grid">{avatars.map((a,i)=><AvatarOverviewCard key={a.id} avatar={a} primary={i===0} store={store} user={user} onTest={()=>setTestId(a.id)} onConfig={()=>onConfig(a.id)} onReview={()=>setReviewId(a.id)}/>)}</div>
 {!avatars.length&&<section className="empty">尚未创建分身，创建第一个分身后将自动设为主分身。</section>}
 {testId!==null&&avatars.some(a=>a.id===testId)&&<AvatarTestDialog store={store} user={user} avatar={avatars.find(a=>a.id===testId)!} setStore={setStore} onClose={()=>setTestId(null)}/>}
 {reviewId!==null&&avatars.some(a=>a.id===reviewId)&&<AvatarServiceWorkspace store={store} user={user} avatar={avatars.find(a=>a.id===reviewId)!} commit={commit} onClose={()=>setReviewId(null)} onConfigure={()=>{setReviewId(null);onConfig(reviewId,true)}}/>}
 {creating&&<PersonalAvatarCreateDialog store={store} user={user} setStore={setStore} notify={notify} leaveGuard={leaveGuard} onClose={()=>setCreating(false)} onCreated={(id,voiceSetup)=>{setCreating(false);onConfig(id,true,voiceSetup)}}/>}</>
}
const tabs=['基本信息','人格','能力配置','声音设置','主页'] as const;
type Tab=typeof tabs[number];
const tabEnglish:Record<Tab,string>={'基本信息':'Basic information','人格':'Personality','能力配置':'Capabilities','声音设置':'Voice settings','主页':'Profile'};
type Option={id:string;name:string;description:string;source?:string;disabled?:boolean;locked?:boolean};
const equalIds=(a:string[],b:string[])=>[...a].sort().join('|')===[...b].sort().join('|');
function ResourcePicker({title,options,selected,onConfirm,onClose}:{title:string;options:Option[];selected:string[];onConfirm:(ids:string[])=>void;onClose:()=>void}){
 const [ids,setIds]=useState(selected),[query,setQuery]=useState(''),[page,setPage]=useState(1),[source,setSource]=useState('全部来源');
 const sources=[...new Set(options.map(x=>x.source).filter((x):x is string=>!!x))];
 const filtered=options.filter(x=>(source==='全部来源'||x.source===source)&&(x.name+' '+x.description+' '+(x.source||'')).toLowerCase().includes(query.trim().toLowerCase())),pages=Math.max(1,Math.ceil(filtered.length/8)),current=Math.min(page,pages);
 const chosen=options.filter(x=>ids.includes(x.id));
 const skillPicker=title==='选择技能库',validIds=ids.filter(id=>options.some(o=>o.id===id&&!o.disabled)),changed=!equalIds(ids,selected),unavailableChosen=chosen.some(o=>o.disabled);
 const close=()=>{if(changed&&!window.confirm('放弃本次资源选择？'))return;onClose()};
 const dialog=useDialogKeyboard(true,close);
 return <div className="overlay" onClick={close}><div ref={dialog} className="modal avatar-resource-modal" role="dialog" aria-label={title} aria-modal="true" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{title}</h2><button aria-label="关闭选择" onClick={close}>×</button></div><div className="avatar-resource-columns"><section><h3>{skillPicker?'技能列表':'可选资源'}</h3><input aria-label="搜索资源" placeholder={skillPicker?'搜索技能名称或用途':'搜索名称'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{sources.length>1&&<select aria-label="资源来源" value={source} onChange={e=>{setSource(e.target.value);setPage(1)}}><option>全部来源</option>{sources.map(x=><option key={x}>{x}</option>)}</select>}<div className="avatar-resource-list">{filtered.slice((current-1)*8,current*8).map(o=><label className="source avatar-resource-item" key={o.id}><input type="checkbox" checked={ids.includes(o.id)} disabled={o.disabled||o.locked} onChange={e=>setIds(v=>e.target.checked?[...new Set([...v,o.id])]:v.filter(x=>x!==o.id))}/><span>{o.name}<small>{[o.source,o.description].filter(Boolean).join(" · ")}</small></span></label>)}{!filtered.length&&<p className="muted">暂无符合条件的资源</p>}</div>{pages>1&&<div className="avatar-share-pagination"><small>共 {filtered.length} 条 · {current}/{pages}</small><div className="actions"><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div></div>}</section><section><h3>已选资源（{chosen.length}）</h3><div className="avatar-resource-list">{chosen.map(o=><div className="avatar-resource-item" key={o.id}><span>{o.name}<small>{[o.source,o.description].filter(Boolean).join(" · ")}</small></span><button aria-label={'移除 '+o.name} disabled={o.locked} title={o.locked?'请先撤回或下架关联服务':undefined} onClick={()=>setIds(v=>v.filter(x=>x!==o.id))}>×</button></div>)}{!chosen.length&&<p className="muted">暂未选择资源</p>}</div></section></div>{skillPicker&&<p className="muted">{unavailableChosen?'已选技能中存在不可用项，请移除后再确认。':'确认选择后，还需在能力配置页保存，才会生效。'}</p>}<div className="modal-actions">{chosen.filter(o=>!o.locked).length>1&&<button onClick={()=>setIds(v=>v.filter(id=>options.some(o=>o.id===id&&o.locked)))}>清空可移除项</button>}<button onClick={close}>取消</button><button className="primary" disabled={!changed||unavailableChosen} onClick={()=>onConfirm(validIds)}>确认选择</button></div></div></div>
}
export function PersonalAvatarConfig({store,user,setStore,notify,avatar,onBack,onChat,onKnowledge,onSkills,onMemory,onLeads,onVoices,initialTab='基本信息',leaveGuard}:Props&{avatar:Avatar;initialTab?:Tab;onLeads:()=>void;onBack:()=>void;onChat:()=>void;onKnowledge:()=>void;onSkills:()=>void;onMemory:()=>void;onVoices:()=>void;leaveGuard?:{current:(()=>boolean)|null}}){
 const a=avatar,id=a.id,avatars=store.personal[user.id]?.avatars||[],[tab,setTab]=useState<Tab>(initialTab);
 const language=useLanguage();
 const [testing,setTesting]=useState(false);
 const basicSaved={name:a.name,intro:a.intro,visibility:a.visibility,image:a.image,consultation:!!a.consultation};
 const soulSaved={identity:a.identity||defaultSoul.identity,values:a.values||defaultSoul.values,style:a.style||defaultSoul.style,boundaries:a.boundaries||defaultSoul.boundaries};
 const memories=memorySettings(store,user),skills=skillsFor(store,user),knowledge=knowledgeFor(store,user);
 const savedBases=mountedKnowledge(store,user,id).map(k=>k.id),savedChildren=(a.childAgentIds||[]).filter(n=>n!==id&&avatars.some(v=>v.id===n)),savedSkills=skills.filter(k=>k.enabled&&k.avatarIds.includes(id)&&!(k.kind==='agent'&&(Number(k.config)===id||!avatars.some(x=>x.id===Number(k.config))))).map(k=>k.id),savedMemory=avatarMemoryEnabled(store,user,id);
 const [basic,setBasic]=useState<{name:string;intro:string;visibility:string;image?:string;consultation?:boolean}>(basicSaved),[officialIds,setOfficialIds]=useState(a.officialKnowledgeIds||[]),[soul,setSoul]=useState(soulSaved),[bases,setBases]=useState(savedBases),[children,setChildren]=useState(savedChildren),[selectedSkills,setSelectedSkills]=useState(savedSkills),[memory,setMemory]=useState(savedMemory),[picker,setPicker]=useState<'知识库'|'技能库'|'分身'|null>(null),[mcpRefs,setMcpRefs]=useState<McpRef[]>(a.mcpTools||[]);
 const basicDirty=basic.name!==basicSaved.name||basic.intro!==basicSaved.intro||basic.visibility!==basicSaved.visibility||basic.image!==basicSaved.image;
 const soulDirty=JSON.stringify(soul)!==JSON.stringify(soulSaved);
 const needsPersonalitySync=personalityProducts(store,user.id,id).some(p=>!samePersonality(productPersonality(store,user.id,p),personalitySnapshot(soulSaved))&&!(p.personalityRevision?.status==='待审核'&&samePersonality(p.personalityRevision.candidate,personalitySnapshot(soulSaved))));
 const mcpDirty=!equalIds(mcpRefs.map(mcpRefKey),(a.mcpTools||[]).map(mcpRefKey));
 const capabilityDirty=mcpDirty||!equalIds(officialIds,a.officialKnowledgeIds||[])||!equalIds(bases,savedBases)||!equalIds(children.map(String),savedChildren.map(String))||!equalIds(selectedSkills,savedSkills)||memory!==savedMemory;
 const dirty=basicDirty||soulDirty||capabilityDirty;
 const [formError,setFormError]=useState(''),[imageBusy,setImageBusy]=useState(false),[syncOpen,setSyncOpen]=useState(false),[voiceDeleting,setVoiceDeleting]=useState(false);
 const basicVersion=JSON.stringify(basicSaved),soulVersion=JSON.stringify(soulSaved);
 const basicVersionRef=useRef(basicVersion),soulVersionRef=useRef(soulVersion);
 useEffect(()=>{if(basicVersionRef.current===basicVersion)return;const previous=basicVersionRef.current;basicVersionRef.current=basicVersion;const old=JSON.parse(previous);const changed=basic.name!==old.name||basic.intro!==old.intro||basic.visibility!==old.visibility||basic.image!==old.image;setBasic(basicSaved);if(changed&&!(basic.name.trim()===basicSaved.name&&basic.intro.trim()===basicSaved.intro&&basic.visibility===basicSaved.visibility&&basic.image===basicSaved.image)){setFormError('分身信息已在其他页面更新，请重新确认后修改。')}},[basicVersion]);
 useEffect(()=>{if(soulVersionRef.current===soulVersion)return;const previous=soulVersionRef.current;soulVersionRef.current=soulVersion;const changed=JSON.stringify(soul)!==previous;setSoul(soulSaved);if(changed&&JSON.stringify(soul)!==soulVersion)setFormError('人格配置已在其他页面更新，请重新确认后修改。')},[soulVersion]);
 const resourceVersion=JSON.stringify([store.officialKnowledge?.map(k=>[k.id,k.enabled,k.visibility]),a.officialKnowledgeIds,knowledge.map(k=>k.id),skills.map(k=>[k.id,k.enabled,k.kind,k.config]),avatars.map(x=>[x.id,x.childAgentIds]),savedBases,savedChildren,savedSkills,savedMemory,a.mcpTools]);
 const resourceVersionRef=useRef(resourceVersion);
 useEffect(()=>{if(resourceVersionRef.current===resourceVersion)return;resourceVersionRef.current=resourceVersion;if(capabilityDirty){notify('资源或能力配置已更新，当前修改已保留，请重新确认选择。');return}setBases(savedBases);setOfficialIds(a.officialKnowledgeIds||[]);setChildren(savedChildren);setSelectedSkills(savedSkills);setMemory(savedMemory);setMcpRefs(a.mcpTools||[])},[resourceVersion]);
 const reset=()=>{setFormError('');setBasic(basicSaved);setSoul(soulSaved);setBases(savedBases);setOfficialIds(a.officialKnowledgeIds||[]);setChildren(savedChildren);setSelectedSkills(savedSkills);setMemory(savedMemory);setMcpRefs(a.mcpTools||[])};
 const homeNavigationGuard=useRef<(()=>boolean)|null>(null);
 const voiceNavigationGuard=useRef<(()=>boolean)|null>(null);
 const allowLeave=()=>{if(imageBusy||voiceDeleting){notify(voiceDeleting?'正在删除分身，请稍候。':'头像正在处理，请稍后再离开。');return false}if(homeNavigationGuard.current&&!homeNavigationGuard.current())return false;if(voiceNavigationGuard.current&&!voiceNavigationGuard.current())return false;return !dirty||window.confirm('当前配置尚未保存，是否放弃修改？')};
 useEffect(()=>{if(leaveGuard)leaveGuard.current=allowLeave;const before=(e:BeforeUnloadEvent)=>{if(dirty||imageBusy||voiceDeleting){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',before);return()=>{if(leaveGuard)leaveGuard.current=null;window.removeEventListener('beforeunload',before)}},[dirty,imageBusy,voiceDeleting,leaveGuard]);
 const switchTab=(t:Tab)=>{if(t!==tab&&allowLeave()){if(dirty)reset();setFormError('');setTab(t)}};
 const leave=(fn:()=>void)=>{if(allowLeave()){if(leaveGuard)leaveGuard.current=null;fn()}};
 const commit=(next:Store,label='配置已保存')=>{if(next===store){notify('未保存，请检查输入及权限');return false}try{const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(store)&&JSON.stringify(loadStore())!==JSON.stringify(store)){setStore(loadStore());notify('数据已在其他页面更新，请重新确认后操作。');return false}persistEditorStore(next,store)}catch{notify('浏览器存储空间不足，配置未保存');return false}setStore(next);notify(label);return true};
 const deleteAvatar=async()=>{
  if(voiceDeleting||personalAvatarRemovalIssue(store,user,id))return;
  const raw=localStorage.getItem(STORE_KEY);
  if(raw&&raw!==JSON.stringify(store)&&JSON.stringify(loadStore())!==JSON.stringify(store)){setStore(loadStore());notify('分身数据已在其他页面更新，请重新确认后删除。');return}
  if(!window.confirm('删除此分身？个人声音库、知识库、技能和历史记录将保留。'))return;
  setVoiceDeleting(true);
  try{
   try{await voiceRequest({action:'select',avatarId:id,kind:'default'},AbortSignal.timeout(10000));invalidateVoiceSelection()}
   catch{if(!window.confirm('暂时无法清除分身的声音选择记录。个人声音库会保留，仍要删除分身？'))return}
   if(commit(removePersonalAvatar(store,user,id),'已删除分身')){if(leaveGuard)leaveGuard.current=null;onBack()}
  }catch(e){notify('分身未删除，请重试。'+(e instanceof Error?e.message:''))}
  finally{setVoiceDeleting(false)}
 };
 const saveBasic=()=>{setFormError('');if(!basic.name.trim()){setFormError('请填写分身名称');return}const next=saveAvatarProfile(store,user,{id,name:basic.name,intro:basic.intro,visibility:basic.visibility,image:basic.image});if(commit(next)){const v=next.personal[user.id].avatars.find(x=>x.id===id)!;setBasic({name:v.name,intro:v.intro,visibility:v.visibility,image:v.image,consultation:!!v.consultation})}};
 const savePersonality=()=>{setFormError('');const fields={identity:'身份设定',values:'价值观',style:'沟通风格',boundaries:'行为边界'};const invalid=(Object.keys(fields) as (keyof typeof fields)[]).find(k=>!soul[k].trim());if(invalid){setFormError('请填写'+fields[invalid]);return}setSyncOpen(true)};
 const restoreSoul=(next:Store)=>{const v=next.personal[user.id].avatars.find(x=>x.id===id);if(v)setSoul({identity:v.identity||defaultSoul.identity,values:v.values||defaultSoul.values,style:v.style||defaultSoul.style,boundaries:v.boundaries||defaultSoul.boundaries})};

 const personalKbOptions:Option[]=knowledge.map(k=>({id:'personal:'+k.id,name:k.name,source:'个人知识库',description:k.entries.filter(e=>e.enabled).length+' 条启用资料'}));
 const officialKbOptions:Option[]=(store.officialKnowledge||[]).filter(k=>k.enabled&&k.visibility==='公开使用'||officialIds.includes(k.id)).map(k=>{const unavailable=officialKnowledgeIssue(store,[k.id],true);return {id:'official:'+k.id,name:k.name,source:'官方知识库',description:unavailable?'授权或内容已失效，请移除':k.entries.filter(e=>e.enabled).length+' 条启用资料',disabled:unavailable}});
 for(const k of officialIds)if(!officialKbOptions.some(x=>x.id==='official:'+k))officialKbOptions.push({id:'official:'+k,name:'已失效知识库',source:'官方知识库',description:'授权已失效，请移除',disabled:true});
 const kbOptions=[...officialKbOptions,...personalKbOptions];
 const selectedKb=[...officialIds.map(k=>'official:'+k),...bases.map(k=>'personal:'+k)];
 const reaches=(start:number,seen=new Set<number>()):boolean=>{if(start===id)return true;if(seen.has(start))return false;seen.add(start);const direct=avatars.find(x=>x.id===start)?.childAgentIds||[],indirect=skills.filter(k=>k.enabled&&k.kind==='agent'&&k.avatarIds.includes(start)&&avatars.some(x=>x.id===Number(k.config))).map(k=>Number(k.config));return [...direct,...indirect].some(x=>reaches(x,seen))};
 const skillOptions:Option[]=skills.map(k=>{const legacy=!['builtin','prompt'].includes(k.kind),invalid=k.kind==='agent'&&!avatars.some(x=>x.id===Number(k.config)),cycle=k.kind==='agent'&&reaches(Number(k.config)),locked=!!skillUnbindBlock(store,user,k.id,id)&&k.enabled;return {id:k.id,name:k.name,locked,source:k.kind==='builtin'?'官方技能':'个人技能',description:[k.kind==='builtin'?'平台提供':k.kind==='prompt'?'指令技能':k.kind==='HTTPAPI'?'HTTP API':k.kind==='script'?'脚本技能':'智能体技能',k.description,invalid?'目标分身已失效':!k.enabled?'已停用':legacy?'历史类型，无法用于服务会话':cycle?'不可选：会形成循环调用':'已启用',locked?'关联服务审核中或已发布，需先撤回或下架':undefined].filter(Boolean).join(' · '),disabled:invalid||!k.enabled||cycle||(legacy&&!k.avatarIds.includes(id))}});
 const childOptions:Option[]=avatars.filter(x=>x.id!==id).map(x=>({id:String(x.id),name:x.name,description:reaches(x.id)?'不可选：会形成循环调用':avatarVisibilityLabel(x.visibility),disabled:reaches(x.id)}));
 const showSelection=(options:Option[],ids:string[],empty:string)=>{const selected=options.filter(x=>ids.includes(x.id)),visible=selected.slice(0,selected.length>3?2:3);return <div className="avatar-selected-summary avatar-resource-summary">{selected.length?<>{visible.map(x=><span key={x.id} title={[x.source,x.description].filter(Boolean).join(" · ")}>{x.name}{x.disabled?"（已失效）":""}</span>)}{selected.length>visible.length&&<small>另有 {selected.length-visible.length} 个</small>}</>:<small>{empty}</small>}</div>};
 const actions=(changed:boolean,save:()=>void)=><div className="modal-actions">{formError&&<p className="consult-error" role="alert">{formError}</p>}<button disabled={!changed||imageBusy} onClick={reset}>取消修改</button><button className="primary" disabled={!changed||imageBusy} onClick={save}>保存配置</button></div>;
 return <div className="avatar-config"><button className="back-link" onClick={()=>leave(onBack)}>← 返回分身列表</button><section className="avatar-config-head"><AvatarFace a={a}/><div><h2>{a.name}</h2><div className="avatar-card-meta">{avatars[0]?.id===id&&<span className="avatar-main-label">主分身</span>}<small>{avatarVisibilityLabel(a.visibility)}</small></div><p className="muted">{a.intro||'暂无简介'}</p></div><button className="primary" onClick={()=>leave(()=>setTesting(true))}>对话测试</button></section>{testing&&<AvatarTestDialog store={store} user={user} avatar={a} setStore={setStore} onClose={()=>setTesting(false)}/>}<div className="tabs avatar-config-tabs">{tabs.map(t=><button key={t} className={tab===t?'selected':''} onClick={()=>switchTab(t)}>{language==='en'?tabEnglish[t]:t}</button>)}</div><section className="avatar-config-body">
 {tab==='基本信息'&&<><AvatarIdentityFields name={basic.name} intro={basic.intro} image={basic.image} onChange={v=>{setBasic(d=>({...d,...v}));setFormError('')}} onImage={image=>setBasic(d=>({...d,image}))} onBusy={setImageBusy}/><p className="muted">分身用于个人配置。面向资源广场展示时，请创建智能服务并提交平台审核。</p>{actions(basicDirty,saveBasic)}{avatars[0]?.id!==id&&<div className="avatar-delete-section"><p className="muted">删除分身将保留个人声音库、知识库、技能、记忆和历史记录。</p><button disabled={voiceDeleting||!!personalAvatarRemovalIssue(store,user,id)} onClick={()=>void deleteAvatar()}>{voiceDeleting?'正在删除…':'删除分身'}</button>{personalAvatarRemovalIssue(store,user,id)&&<small>{personalAvatarRemovalIssue(store,user,id)}</small>}</div>}</>}
 {tab==='人格'&&<><div className="avatar-section-title"><h2>人格</h2><p className="muted">定义分身的角色、价值观、沟通方式和行为原则。</p></div><AvatarPersonalityFields value={soul} onChange={value=>{setFormError('');setSoul(value)}}/><p className="muted">人格设定不能覆盖平台安全及教学规则。保存时可选择将人格变更提交至师生商品审核。安全规则命中时请先修改。</p>{actions(soulDirty,savePersonality)}{!soulDirty&&needsPersonalitySync&&<div className="actions"><span className="muted">部分已发布商品使用不同的人格版本，可提交变更审核。</span><button onClick={savePersonality}>提交商品人格变更</button></div>}<PersonalityHistory store={store} user={user} avatarId={id} commit={commit} onRestored={restoreSoul} onLoadDraft={p=>{setFormError('');setSoul(p)}} dirty={soulDirty}/>{syncOpen&&<PersonalitySyncDialog store={store} user={user} avatarId={id} soul={soul} onClose={()=>setSyncOpen(false)} commit={commit} onSaved={restoreSoul}/>}</>}
 {tab==='能力配置'&&<><div className="avatar-section-title"><h2>能力配置</h2><p className="muted">为当前分身配置知识、技能、记忆及协作能力。</p></div><div className="avatar-feature-grid avatar-capability-grid">
 <section className="avatar-feature"><div className="avatar-capability-heading"><h2>知识库</h2><small>已选 {bases.length+officialIds.length} 个</small></div><p>选择个人知识库或平台开放的官方知识库，为当前分身提供参考资料。</p>{showSelection(kbOptions,selectedKb,'暂未关联知识库')}<div className="actions"><button onClick={()=>leave(onKnowledge)}>管理个人知识库</button><button onClick={()=>setPicker('知识库')}>选择知识库</button></div></section>
 <section className="avatar-feature"><div className="avatar-capability-heading"><h2>技能库</h2><small>已选 {selectedSkills.length} 个</small></div><p>指令技能和内置技能可用于服务会话。历史接口、脚本和智能体技能仅保留已有配置，无法发布为会话服务。</p>{showSelection(skillOptions,selectedSkills,'暂未关联技能')}{skills.filter(k=>k.avatarIds.includes(id)&&skillOptions.find(o=>o.id===k.id)?.disabled).map(k=><div className="course-list-toolbar" key={k.id}><small>{k.name} · {skillOptions.find(o=>o.id===k.id)?.description}</small><button disabled={capabilityDirty||!!skillUnbindBlock(store,user,k.id,id)} title={skillUnbindBlock(store,user,k.id,id)||(capabilityDirty?'请先保存或取消当前配置修改':'解除不可用技能的关联')} onClick={()=>{if(window.confirm('解除“'+k.name+'”与当前分身的关联？'))commit(bindSkill(store,user,k.id,id,false),'技能关联已解除')}}>解除关联</button></div>)}<div className="actions"><button onClick={()=>leave(onSkills)}>管理技能</button><button onClick={()=>setPicker('技能库')}>选择技能</button></div></section>
 <AvatarMcpPanel store={store} user={user} avatarId={id} refs={mcpRefs} onChange={setMcpRefs} commit={commit}/>
 {remoteMemory?<section className="avatar-feature"><h2>记忆能力</h2><p>在记忆对话中管理当前分身可用的记忆。</p><MemoryChatEntry key={id} user={user} store={store} avatarId={id}/></section>: <section className="avatar-feature"><div className="avatar-capability-heading"><h2>记忆能力</h2></div><p>开启后，在对话中发送“请记住：我喜欢案例学习”，结束会话后生成记录；关闭后保留已有记录，不再召回。</p><div className="avatar-selected-summary avatar-memory-summary"><label className="avatar-switch"><input type="checkbox" role="switch" aria-label="启用记忆" checked={memory} onChange={e=>setMemory(e.target.checked)}/>启用记忆</label><small>{memory?'保存配置后生效；本地原型仅提取明确的记忆请求':'关闭后不再提取或召回，已有记录保留'}</small></div></section>}
 <section className="avatar-feature"><div className="avatar-capability-heading"><h2>子智能体调用</h2><small>已选 {children.length} 个</small></div><p>配置其他分身协作，实际多级执行待接入。</p>{showSelection(childOptions,children.map(String),'暂未关联其他分身')}<div className="actions"><button onClick={()=>setPicker('分身')}>选择分身</button></div></section></div>{actions(capabilityDirty,()=>{const next=saveAllAvatarCapabilities(store,user,id,bases,children,selectedSkills,memory,officialIds,mcpDirty?mcpRefs:undefined);if(commit(next)){setBases(mountedKnowledge(next,user,id).map(k=>k.id));setSelectedSkills(skillsFor(next,user).filter(k=>k.enabled&&k.avatarIds.includes(id)).map(k=>k.id));setChildren(next.personal[user.id].avatars.find(x=>x.id===id)?.childAgentIds||[]);setMemory(avatarMemoryEnabled(next,user,id));setMcpRefs(next.personal[user.id].avatars.find(x=>x.id===id)?.mcpTools||[])}})}
 {picker&&<ResourcePicker key={picker} title={'选择'+picker} options={picker==='知识库'?kbOptions:picker==='技能库'?skillOptions:childOptions} selected={picker==='知识库'?selectedKb:picker==='技能库'?selectedSkills:children.map(String)} onClose={()=>setPicker(null)} onConfirm={ids=>{if(picker==='知识库'){setBases(ids.filter(k=>k.startsWith('personal:')).map(k=>k.slice(9)));setOfficialIds(ids.filter(k=>k.startsWith('official:')).map(k=>k.slice(9)))}else if(picker==='技能库')setSelectedSkills(ids);else setChildren(ids.map(Number));setPicker(null)}}/>}</>}
 {tab==='声音设置'&&<AvatarVoiceSettings key={id} avatarId={id} guard={voiceNavigationGuard} onManageVoices={onVoices} requestRecord={initialTab==='声音设置'}/>}
 {tab==='主页'&&<AvatarHomepage store={store} user={user} avatar={a} commit={commit} navigationGuard={homeNavigationGuard}/>}
 </section></div>
}
