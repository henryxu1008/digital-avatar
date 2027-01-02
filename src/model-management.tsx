import {publishWorkspace} from './workspace-settings';
import {memoryModel} from './provider-catalog';
import {ModelTestResponse} from './model-test-response';
import './model-test-workspace.css';
import {useProviderAccess} from './provider-access';
import {modelTasks,modelFeatures,featureLabels} from './model-capabilities';
import {CatalogBatch} from './catalog-batch';
import {backfillModels,newModels,providers,providerFor,stored,workspaceFor} from './provider-catalog';
import {ProviderPanel,ProviderList} from './provider-panel';
import {providerKey,serverModel,serverChat} from './provider-catalog';
import {useEffect,useRef,useState} from 'react';
import {platformModelSnapshot,platformSpeechSnapshot,platformBailianMediaSnapshot,platformProviderState,syncPlatformModels,publishedModelCatalog} from './platform-model-sync';
import {ModelCatalogRow} from './model-catalog-row';
import type {Model,Store,User} from './identity';
import {activeUser,audit} from './identity';
import {canManageAdminPage} from './admin-roles';
import {authorizeToken,settleToken} from './token-accounting';
import {persistEditorStore} from './local-persistence';
import {connectionKinds,connectionLabels,connectionScope,isLocalConnection,modelConnection,configuredModel,connectionIdentity,modelDestination,validConnection,validModelName,testModelConnection} from './model-connection';
import type {ConnectionKind,ModelConnection} from './model-connection';
import {exportGrsaiProducts} from './grsai-products';
import {validGrsaiModel} from './grsai-client';
import type {GrsaiRegion} from './grsai-client';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {modelReferences,removeModel} from './model-deletion';
import {modelInputs,modelOutputs,declaredTasks,validCapabilities,mediaDescription,supportsText,taskLabels} from './model-capabilities';
import {ModelCapabilityEditor} from './model-capability-editor';
import type {CapabilityDraft} from './model-capability-editor';
import {validModelPointRates,validProviderCosts,validPointRate} from './model-point-pricing';
import {mediaTasks,mediaTaskLabels,mediaUnits,mediaRateFromCost,validMediaBilling} from './media-billing';
import type {MediaBilling,MediaTask} from './media-billing';
import {mediaProtocols,protocolSupports,validImageOptions,mediaEndpointIssue,mediaRequestDestination} from './media-protocols';
import {parseMediaParameters,imageChoicesFromText,validMediaPaths} from './media-channel';
import {defaultCustomMedia,validCustomMedia,customMediaSupports,customMediaInvalidField} from './custom-media-protocol';
import {CustomMediaFields} from './custom-media-fields';
import {generateMedia} from './media-client';
import {managedQwenSpeech} from './qwen-speech-client';
import {isManagedBailianMedia,managedBailianMedia} from './bailian-media-client';
import {ModelConfigTabs,ModelConfigPanel,ConfigHelp} from './model-config-layout';
import type {ConfigSection} from './model-config-layout';
import {ModelMarkupEditor,markupDraft,markupCosts} from './model-markup-editor';
import {calculateMarkupRates,markupPercent,markupIssue} from './model-markup-pricing';
import {usePlatformPointBasis} from './platform-point-basis';
import type {PricingCalculator} from './pricing-calculator';
import {defaultPricingCalculator,estimateLocalCosts,localCostIssue} from './pricing-calculator';

const blank=():ModelConnection=>({kind:'cloud-compatible',endpoint:''});
const samePointRates=(a:{inputRate:string;outputRate:string}|undefined,b:{inputRate:string;outputRate:string})=>
 (['inputRate','outputRate'] as const).every(k=>a?.[k]&&b[k]?Number(a[k])===Number(b[k]):!a?.[k]&&!b[k]);
export function ModelManagement({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const latestStore=useRef(store);latestStore.current=store;
 const pointBasis=usePlatformPointBasis();
 const [editing,setEditing]=useState<number|'new'|null>(null),[provider,setProvider]=useState(''),[name,setName]=useState(''),[connection,setConnection]=useState<ModelConnection>(blank);
 const [configSection,setConfigSection]=useState<ConfigSection>('basic');
 const [capabilities,setCapabilities]=useState<CapabilityDraft>({inputs:['text'],outputs:['text'],tasks:['chat'],features:[]});
 const [pointRates,setPointRates]=useState({inputRate:'',outputRate:''});
 const [pendingCurrency,setPendingCurrency]=useState<'CNY'|'USD'|null>(null);
 const [providerCosts,setProviderCosts]=useState({input:'',output:''});
 const [calculator,setCalculator]=useState<PricingCalculator|undefined>();
 const [media,setMedia]=useState<MediaBilling|undefined>();
 const [mediaProtocolChosen,setMediaProtocolChosen]=useState(false);
 const [pendingMediaProtocol,setPendingMediaProtocol]=useState<MediaBilling['protocol']|null>(null);
 const protocolCancelRef=useRef<HTMLButtonElement>(null);
 const [mediaParametersText,setMediaParametersText]=useState('');
 const [imageChoicesText,setImageChoicesText]=useState({sizes:'',qualities:''});
 const [testing,setTesting]=useState<number|null>(null),[key,setKey]=useState(''),[question,setQuestion]=useState('你好，请介绍一下你的能力。'),[result,setResult]=useState(''),[busy,setBusy]=useState(false);
 const [testMode,setTestMode]=useState<'text'|MediaTask>('text'),[preview,setPreview]=useState<{url:string;task:MediaTask}|undefined>();
 const [testResponse,setTestResponse]=useState<{text:string;model:string}|undefined>(),[copyStatus,setCopyStatus]=useState('');
 const [otherKey,setOtherKey]=useState(false);
 const [publishing,setPublishing]=useState(false);
 const [providerShortcut,setProviderShortcut]=useState(0);
 const [deleting,setDeleting]=useState<number|null>(null);
 const [disabling,setDisabling]=useState<number|null>(null),[reviewUpdate,setReviewUpdate]=useState(false);
 const [discardPrompt,setDiscardPrompt]=useState(false),[reviewWarnings,setReviewWarnings]=useState<string[]>([]),[reviewReferences,setReviewReferences]=useState(false);
 const [query,setQuery]=useState(''),[scope,setScope]=useState('all'),[statusFilter,setStatusFilter]=useState('all'),[page,setPage]=useState(1);
 const [checks,setChecks]=useState<Record<number,{snapshot:string;ok:boolean;time:string}>>({});
 const abort=useRef<AbortController|undefined>(undefined);
 const testSnapshot=useRef('');
 const connectionDrafts=useRef<Partial<Record<ConnectionKind,ModelConnection>>>({});
 const scopeKinds=useRef<Partial<Record<'external'|'local',ConnectionKind>>>({}),mediaDraft=useRef<MediaBilling|undefined>(undefined);
 const mediaProtocolDraft=useRef(false);
 const editSnapshot=useRef({original:'',draft:''});
 const showing=editing!==null||testing!==null||deleting!==null||disabling!==null;
 const close=()=>{setPendingCurrency(null);abort.current?.abort();setPendingMediaProtocol(null);setEditing(null);setTesting(null);setDeleting(null);setDisabling(null);setReviewUpdate(false);setDiscardPrompt(false);setReviewWarnings([]);setReviewReferences(false);setKey('');setOtherKey(false);setResult('');setBusy(false);setPreview(undefined);setTestResponse(undefined);setCopyStatus('')};
 useEffect(()=>{if(pendingMediaProtocol)protocolCancelRef.current?.focus()},[pendingMediaProtocol]);
 useEffect(()=>{if(configSection!=='capabilities'||!media)setPendingMediaProtocol(null)},[configSection,!!media]);
 function cancelMediaSwitch(){setPendingMediaProtocol(null);requestAnimationFrame(()=>document.querySelector<HTMLElement>('[data-media-field="protocol"]')?.focus())}
 function dismiss(){
  if(pendingMediaProtocol){cancelMediaSwitch();return}
  if(discardPrompt){setDiscardPrompt(false);return}
  if(editing!==null&&JSON.stringify([provider,name,connection,capabilities,pointRates,providerCosts,media,calculator,mediaProtocolChosen,mediaParametersText,imageChoicesText])!==editSnapshot.current.draft){setDiscardPrompt(true);setReviewUpdate(false);return}
  close();
 }
 const dialog=useDialogKeyboard(showing,dismiss);
 useEffect(()=>()=>abort.current?.abort(),[]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url)},[preview]);
 const authorized=()=>{const actor=activeUser(store,user.id);return actor&&canManageAdminPage(store,actor,'模型管理')?actor:undefined};
 function edit(m?:Model){
  setPendingMediaProtocol(null);
  const p=m?.provider||'',n=m?.name||'',inherited=providers.find(item=>item.name===p&&m?.mediaBilling?.endpoint===item.endpoint),
  c=m?modelConnection(m)||(inherited?{kind:inherited.kind,endpoint:inherited.endpoint}:blank()):blank();
  connectionDrafts.current={[c.kind]:c};scopeKinds.current={[connectionScope(c)]:c.kind};mediaDraft.current=m?.mediaBilling;mediaProtocolDraft.current=!!m?.mediaBilling;
  const caps:CapabilityDraft=m?{inputs:modelInputs(m),outputs:modelOutputs(m),tasks:declaredTasks(m),features:m.features||[],contextWindow:m.contextWindow}:{inputs:['text'],outputs:['text'],tasks:['chat'],features:[]};
  const rates=m?.pointRates||{inputRate:'',outputRate:''};
  const local=isLocalConnection(c);
  const costs=!local?{input:'',output:''}:m?.pricingCalculator?.localCostSource==='estimate'
   ?{input:m.pricingCalculator.localQuoteInput||'',output:m.pricingCalculator.localQuoteOutput||''}
   :m?.providerCosts?{input:String(m.providerCosts.input),output:String(m.providerCosts.output)}:{input:'',output:''};
  let initialCalculator={...defaultPricingCalculator(),currency:'CNY' as const,
   ...(m?.providerCosts&&!local?{externalInput:String(m.providerCosts.input),externalOutput:String(m.providerCosts.output)}:{}),...m?.pricingCalculator};
  if(m?.mediaBilling?.protocol==='qwen-audio-tts'&&m.mediaBilling.tokenRates&&pointBasis.basis&&
   (!initialCalculator.externalInput||!initialCalculator.externalOutput)){
   initialCalculator={...initialCalculator,currency:'CNY',multiplier:'1',
    externalInput:String(Number(m.mediaBilling.tokenRates.inputRate)*1000/pointBasis.basis),
    externalOutput:String(Number(m.mediaBilling.tokenRates.outputRate)*1000/pointBasis.basis)};
  }
  const parameterText=m?.mediaBilling?.parameters&&Object.keys(m.mediaBilling.parameters).length?JSON.stringify(m.mediaBilling.parameters,null,2):'';
  const choicesText={sizes:m?.mediaBilling?.imageChoices?.sizes?.join(', ')||'',qualities:m?.mediaBilling?.imageChoices?.qualities?.join(', ')||''};
  editSnapshot.current={original:m?JSON.stringify(m):'',draft:JSON.stringify([p,n,c,caps,rates,costs,m?.mediaBilling,initialCalculator,!!m?.mediaBilling,parameterText,choicesText])};
  setCalculator(initialCalculator);
  setMedia(m?.mediaBilling||(caps.tasks.some(t=>mediaTasks.includes(t as MediaTask))?{scope:isLocalConnection(c)?'local':'external',protocol:'gateway',endpoint:c.kind==='grsai'?'':c.endpoint||'',rates:{}}:undefined));
  setMediaProtocolChosen(!!m?.mediaBilling);
  setMediaParametersText(parameterText);
  setImageChoicesText(choicesText);
  setProviderCosts(costs);
  setPointRates(rates);
  setCapabilities(caps);
  setConfigSection(m&&!declaredTasks(m).length?'capabilities':'basic');setProvider(p);setName(n);setConnection(c);setEditing(m?.id??'new');setResult('');
 }
 function switchProtocol(kind:ConnectionKind){
  connectionDrafts.current[connection.kind]=connection;scopeKinds.current[connectionScope(connection)]=connection.kind;
  setConnection(connectionDrafts.current[kind]||(kind==='grsai'?{kind,region:'domestic'}:{kind,endpoint:''}));
  setReviewUpdate(false);setResult('');
 }
 function switchScope(scope:'external'|'local'){switchProtocol(scopeKinds.current[scope]||(scope==='local'?'local-compatible':'cloud-compatible'))}
 const qwenProvider=providers.find(p=>p.name===provider&&p.region);
 const qwenMatch=!!qwenProvider&&/^qwen-audio-3\.1-tts-flash$/i.test(name.trim())&&capabilities.tasks.includes('speech-synthesis');
 const wanMatch=!!qwenProvider&&/^wan2\.7-t2v(?:-2026-06-12)?$/.test(name.trim());
 const managedImage=!!qwenProvider&&media?.endpoint===qwenProvider.endpoint&&media?.protocol==='openai-image'&&/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(name.trim());
 useEffect(()=>{
  if(!qwenMatch||!qwenProvider||mediaProtocolChosen)return;
  setMedia(m=>({...m||{rates:{}},scope:'external',protocol:'qwen-audio-tts',endpoint:qwenProvider.endpoint,
   voice:m?.voice||'longanhuan_v3.1',rates:{}}));
  setMediaProtocolChosen(true);
 },[qwenMatch,qwenProvider,mediaProtocolChosen]);
 function switchMediaProtocol(protocol:MediaBilling['protocol'],confirmed=false){
  if(!media||mediaProtocolChosen&&protocol===media.protocol)return;
  if(mediaProtocolChosen){
   const hasSettings=!!(media.endpoint||media.paths?.create||media.paths?.result||mediaParametersText.trim()||imageChoicesText.sizes||imageChoicesText.qualities||media.imageOptions?.size||media.imageOptions?.quality||media.voice||media.custom);
   if(hasSettings&&!confirmed){setPendingMediaProtocol(protocol);return}
   setMediaParametersText('');setImageChoicesText({sizes:'',qualities:''});
  }
  setPendingMediaProtocol(null);
  setMediaProtocolChosen(true);
  setMedia({...media,protocol,...(mediaProtocolChosen?{endpoint:'',paths:undefined,imageOptions:undefined,voice:undefined,tokenRates:undefined}:{}),
   ...(protocol==='qwen-audio-tts'&&qwenProvider?{scope:'external',endpoint:qwenProvider.endpoint,voice:'longanhuan_v3.1',rates:{}}:{}),
   ...(protocol==='wan-t2v'&&qwenProvider?{scope:'external',endpoint:qwenProvider.endpoint}:{}), ...(protocol==='openai-image'&&qwenProvider&&/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(name.trim())?{scope:'external',endpoint:qwenProvider.endpoint}:{}),
   custom:protocol==='custom-json'?defaultCustomMedia():undefined});
  setResult('');
  if(confirmed)requestAnimationFrame(()=>document.querySelector<HTMLElement>('[data-media-field="endpoint"]')?.focus());
 }
 const original=store.models.find(m=>m.id===editing);
 const preset=providers.find(p=>p.name===original?.provider&&(
  original.connection?.endpoint===p.endpoint&&original.connection.kind===p.kind||
  !original.connection&&original.mediaBilling?.endpoint===p.endpoint));
 const managed=!!preset;
 function fail(section:ConfigSection,message:string,field?:string){
  if(section==='connection'&&(field||managed))section='capabilities';
  setConfigSection(section);setDiscardPrompt(false);setResult(message);
  requestAnimationFrame(()=>{
   if(managed&&section==='capabilities'){
    const advanced=document.querySelector<HTMLDetailsElement>('.vendor-advanced');if(advanced)advanced.open=true;
   }
   const target=field?document.querySelector<HTMLElement>('#model-panel-'+section+' [data-media-field="'+field+'"], #model-panel-'+section+' [data-markup-field="'+field+'"], #model-panel-'+section+' [data-local-cost="'+field+'"]'):null;
   if(target){let parent=target.parentElement;while(parent){if(parent instanceof HTMLDetailsElement)parent.open=true;parent=parent.parentElement}target.focus()}
   else document.getElementById('model-tab-'+section)?.focus();
  });
 }
 async function commitCatalog(next:Store){
  if(!store.school){setStore(next);return true}
  try{
   const saved=await publishWorkspace(store,next,'catalog');
   latestStore.current=saved;setStore(saved);return true;
  }catch(e){notify(e instanceof Error?e.message:'目录未确认，请检查连接。');return false}
 }
 async function save(confirmed=false){
  if(pendingMediaProtocol||pendingCurrency)return;
  const actor=authorized();if(!actor)return;
  const parameters=parseMediaParameters(mediaParametersText);
  const imageChoices=imageChoicesFromText(imageChoicesText.sizes,imageChoicesText.qualities);
  if(media&&mediaProtocolChosen&&media.protocol==='custom-json'&&(!validCustomMedia(media.custom)||mediaTasks.some(t=>capabilities.tasks.includes(t)&&!!media.rates[t]&&!customMediaSupports(media.custom!,t)))){
   const field=customMediaInvalidField(media.custom)||(!media.custom?.unitsField?'unitsField':!media.custom?.unitsPath?'unitsPath':'output');
   fail('connection','请检查自定义协议映射。图片 URL 仅支持图片，音视频需配置时长字段。','custom-'+field);return
  }
  if(media&&mediaProtocolChosen&&media.protocol==='custom-json'&&media.custom){
   const c=media.custom;
   if(mediaTasks.filter(t=>capabilities.tasks.includes(t)&&!!media.rates[t]).length>1&&!c.taskField){fail('connection','同一自定义接口配置多个用途时，请填写用途字段，或分别新增模型配置。','custom-taskField');return}
   const collision=[c.modelField,c.promptField,c.taskField,c.unitsField].filter(Boolean).find(k=>Object.hasOwn(parameters||{},k));
   if(collision){fail('connection','扩展参数与自定义映射字段「'+collision+'」重复，请保留一个。','parameters');return}
  }
  if(media&&mediaProtocolChosen&&!validMediaPaths(media.paths,media.protocol==='gateway',media.protocol==='grsai-image')){fail('connection','接口路径无效。请填写以 / 开头的相对路径，查询路径须包含 {id}。',validMediaPaths({create:media.paths?.create},true,false)?'result-path':'create-path');return}
  if(media&&mediaProtocolChosen&&!parameters){fail('connection','扩展参数须为有效 JSON 对象，仅支持普通标量参数，禁止密钥和受保护字段。','parameters');return}
  if(media&&mediaProtocolChosen&&protocolSupports(media.protocol,'image-generation')&&!imageChoices){fail('connection','用户可选图片尺寸或质量格式无效，最多各填写 12 项。',imageChoicesFromText(imageChoicesText.sizes,'')?'qualities':'sizes');return}
  const mediaMarkupPercent=media?.pricing?.markupPercent||'50',automaticMediaRates={...media?.rates},hasMediaCosts=mediaTasks.some(task=>capabilities.tasks.includes(task)&&!!media?.pricing?.costs[task]?.trim());
  if(media&&hasMediaCosts){if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(mediaMarkupPercent)||Number(mediaMarkupPercent)>10000){fail('pricing','请输入 0 至 10000 之间的媒体溢价比例。','media-markup');return}for(const task of mediaTasks){const cost=media.pricing?.costs[task];if(!capabilities.tasks.includes(task)||!cost?.trim())continue;const rate=mediaRateFromCost(cost,pointBasis.basis,mediaMarkupPercent);if(!rate){fail('pricing',pointBasis.error||'请检查供应商成本、平台积分兑换比例和溢价。','media-cost-'+task);return}automaticMediaRates[task]=rate}}
  const textEnabled=supportsText(capabilities);
  const speechPricing=media?.protocol==='qwen-audio-tts';
  const pricingDraft=markupDraft(calculator,providerCosts);
  const speechRates=speechPricing?calculateMarkupRates(markupCosts(pricingDraft,false,providerCosts),pointBasis.basis,markupPercent(pricingDraft.multiplier)):undefined;
  const cleanMedia=media&&capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))?{...media,roles:media.roles,...(speechPricing?{tokenRates:speechRates}:{}),pricing:hasMediaCosts?{costs:media.pricing?.costs||{},markupPercent:mediaMarkupPercent}:undefined,parameters:parameters&&Object.keys(parameters).length?parameters:undefined,imageChoices:protocolSupports(media.protocol,'image-generation')&&imageChoices&&(imageChoices.sizes?.length||imageChoices.qualities?.length)?imageChoices:undefined,endpoint:media.endpoint.trim().replace(/\/+$/,''),rates:Object.fromEntries(Object.entries(automaticMediaRates).filter(([t,r])=>capabilities.tasks.includes(t as MediaTask)&&!!r&&protocolSupports(media.protocol,t as MediaTask)))}:undefined;
  if(!provider.trim()||provider.trim().length>80||!validModelName(name.trim())){fail('basic','请填写供应商和有效模型标识。模型标识仅使用字母、数字及 . _ : / -。');return}
  if(!validCapabilities(capabilities)){fail('capabilities','请选择有效用途并检查上下文窗口上限。');return}
  if(textEnabled&&!validConnection(connection)){fail('connection','请填写有效的接口基础地址。外部接口须使用 HTTPS，本地接口须使用本机或内网地址。');return}
  if(store.school&&managedImage&&!cleanMedia?.roles?.length){fail('connection','请明确选择可在校园私聊使用此图片模型的身份。','image-roles');return}
  if(cleanMedia&&!mediaProtocolChosen){fail('connection','请根据服务商接口文档选择媒体协议。','protocol');return}
  if(cleanMedia&&mediaEndpointIssue(cleanMedia.protocol,cleanMedia.endpoint)){fail('connection',mediaEndpointIssue(cleanMedia.protocol,cleanMedia.endpoint),'endpoint');return}
  if(cleanMedia&&!validImageOptions(cleanMedia.imageOptions)){fail('connection','图片尺寸或质量格式无效，请检查服务商支持的值。',validImageOptions({size:cleanMedia.imageOptions?.size})?'quality':'size');return}
  if(cleanMedia?.protocol==='openai-speech'&&!/^[a-zA-Z0-9_-]{1,80}$/.test(cleanMedia.voice||'')){fail('connection','请填写服务商支持的有效音色标识。','voice');return}
  if(cleanMedia&&!validConnection({kind:cleanMedia.scope==='local'?'local-compatible':'cloud-compatible',endpoint:cleanMedia.endpoint})){fail('connection','外部接口须填写有效 HTTPS 基础地址，本地接口须使用本机或内网地址。','endpoint');return}
  if(cleanMedia?.protocol==='qwen-audio-tts'&&qwenProvider&&cleanMedia.endpoint!==qwenProvider.endpoint){fail('connection','百炼接口须使用当前供应商地址，请重新选择该协议。','protocol');return}
  if(cleanMedia?.protocol==='openai-image'&&qwenProvider&&/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(name.trim())&&cleanMedia.endpoint===qwenProvider.endpoint&&(!stored(user.id,qwenProvider)||!workspaceFor(user.id,qwenProvider))){fail('connection','请先保存百炼业务空间和服务端密钥。','protocol');return} if(cleanMedia?.protocol==='wan-t2v'&&(!wanMatch||!qwenProvider||cleanMedia.endpoint!==qwenProvider.endpoint||!stored(user.id,qwenProvider)||!workspaceFor(user.id,qwenProvider))){
   fail('connection','请使用匹配的百炼视频模型，并先保存供应商密钥和业务空间。','protocol');return;
  }
  if(cleanMedia?.protocol==='qwen-audio-tts'&&(!qwenMatch||!qwenProvider||!stored(user.id,qwenProvider)||!workspaceFor(user.id,qwenProvider))){
   fail('capabilities','请先在供应商配置中将百炼业务空间和密钥保存到服务端。','protocol');return}
  if(speechPricing&&!speechRates){
   const issue=markupIssue(pricingDraft.externalInput,pricingDraft.externalOutput,pricingDraft.currency==='USD'?pricingDraft.exchange:undefined,markupPercent(pricingDraft.multiplier),pointBasis.basis);
   fail('pricing',pointBasis.error||issue?.message||'请填写有效的语音 Token 成本和溢价。',issue?.field);return}
  if(cleanMedia&&cleanMedia.protocol!=='qwen-audio-tts'&&(!Object.keys(cleanMedia.rates).length||Object.values(cleanMedia.rates).some(r=>!validPointRate(r)))){const invalid=mediaTasks.find(t=>capabilities.tasks.includes(t)&&protocolSupports(cleanMedia.protocol,t)&&!!cleanMedia.rates[t]&&!validPointRate(cleanMedia.rates[t]!));fail('pricing','请至少填写一项有效的正数媒体费率，最多 4 位整数和 4 位小数。','rate-'+(invalid||mediaTasks.find(t=>capabilities.tasks.includes(t)&&protocolSupports(cleanMedia.protocol,t))));return}
  if(cleanMedia&&!capabilities.tasks.some(t=>protocolSupports(cleanMedia.protocol,t as MediaTask))){fail('connection','当前媒体协议不支持所选用途，请重新选择协议。','protocol');return}
  if(cleanMedia&&!validMediaBilling(capabilities,cleanMedia)){fail('connection','请填写有效的媒体接口地址和所选用途的正数积分费率。','endpoint');return}
  if(!textEnabled&&!cleanMedia&&capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))){fail('capabilities','媒体模型须配置媒体调用接口和费率后保存。');return}
  const autoCosts=markupCosts(pricingDraft,isLocalConnection(connection),providerCosts);
  const autoRates=calculateMarkupRates(autoCosts,pointBasis.basis,markupPercent(pricingDraft.multiplier));
  const localEstimate=isLocalConnection(connection)&&pricingDraft.localCostSource==='estimate';
  if(textEnabled&&!markupPercent(pricingDraft.multiplier)){fail('pricing','请填写 0 至 10000 之间的溢价比例。','percent');return}
  const hasAutoInput=localEstimate||(isLocalConnection(connection)?!!(providerCosts.input||providerCosts.output):!!(pricingDraft.externalInput||pricingDraft.externalOutput));
  if(textEnabled&&hasAutoInput&&!autoRates){
   if(localEstimate&&!estimateLocalCosts(pricingDraft)){const issue=localCostIssue(pricingDraft);fail('pricing',issue?.message||'请检查内部运行成本数据。',issue?.field);return}
   if(localEstimate){fail('pricing',pointBasis.error||'请检查溢价比例、平台积分基准及换算费率范围。','percent');return}
   const local=isLocalConnection(connection),issue=markupIssue(local?providerCosts.input:pricingDraft.externalInput,local?providerCosts.output:pricingDraft.externalOutput,!local&&pricingDraft.currency==='USD'?pricingDraft.exchange:undefined,markupPercent(pricingDraft.multiplier),pointBasis.basis);
   fail('pricing',pointBasis.error||issue?.message||'请检查成本和溢价。',issue?.field);return
  }
  if(textEnabled&&pointRates.inputRate&&!autoRates){fail('pricing','此模型已有历史费率，请先填写成本与溢价以转换为自动定价。');return}
  const rates=textEnabled?(autoRates||{inputRate:'',outputRate:''}):{inputRate:'',outputRate:''};
  if((rates.inputRate||rates.outputRate)&&!validModelPointRates(rates)){fail('pricing','请同时填写有效的输入和输出积分费率，或全部留空。费率须大于 0，最多 4 位整数和 4 位小数。');return}
  const savedCosts=textEnabled&&autoRates?{input:String(autoCosts.input),output:String(autoCosts.output)}:providerCosts;
  const costs={input:Number(savedCosts.input),output:Number(savedCosts.output)};
  if((savedCosts.input!==''||savedCosts.output!=='')&&(!savedCosts.input||!savedCosts.output||!validProviderCosts(costs))){fail('pricing','供应商成本须同时填写非负数字，或全部留空。');return}
  if(textEnabled&&connection.kind==='grsai'&&provider.trim().toLowerCase()!=='grsai'){fail('connection','已有专用接口须保留对应供应商。也可选择通用接入方式。');return}
  if(textEnabled&&connection.kind==='grsai'&&!validGrsaiModel(name.trim())){fail('basic','Grsai 模型标识无效。');return}
  if(textEnabled&&connection.kind==='gemini'&&name.includes('/')){fail('basic','请填写 Gemini 模型 ID，不包含 models/ 前缀。');return}
  const clean:ModelConnection=connection.kind==='grsai'?{kind:'grsai',region:connection.region||'domestic',transport:connection.transport||'direct',...(connection.transport==='proxy'?{endpoint:connection.endpoint?.trim()}: {})}:{kind:connection.kind,endpoint:connection.endpoint?.trim().replace(/\/+$/,'')};
  if(textEnabled&&!validConnection(clean)){fail('connection','接入地址无效。');return}
  if(store.models.some(m=>{if(m.id===editing||m.provider.trim().toLowerCase()!==provider.trim().toLowerCase()||m.name!==name.trim())return false;
   if(textEnabled){const c=modelConnection(m);return !!c&&connectionIdentity(c)===connectionIdentity(clean)}
   const b=m.mediaBilling;if(!cleanMedia)return !supportsText(m)&&!b;return !!b&&b.scope===cleanMedia.scope&&b.protocol===cleanMedia.protocol&&b.endpoint.replace(/\/+$/,'')===cleanMedia.endpoint;
  })){fail('basic','该供应商、模型标识和接入地址的配置已存在。');return}
  const old=store.models.find(m=>m.id===editing);
  if(typeof editing==='number'&&!old){setResult('模型已被删除，请关闭窗口后重新操作。');return}
  if(old&&JSON.stringify(old)!==editSnapshot.current.original){setResult('模型已在其他页面更新，请关闭窗口后重新打开配置。');return}
  const warnings:string[]=[];
  if(old&&!samePointRates(old.pointRates,rates))warnings.push('模型积分费率已修改，后续按模型计费的服务将使用新费率。');
  if(old&&JSON.stringify(old.mediaBilling)!==JSON.stringify(cleanMedia))warnings.push('媒体配置或费率已修改，将影响后续媒体生成。');
  if(cleanMedia&&cleanMedia.protocol!=='qwen-audio-tts'){const unavailable=mediaTasks.filter(t=>capabilities.tasks.includes(t)&&!cleanMedia.rates[t]);if(unavailable.length&&(!old||JSON.stringify(old.mediaBilling)!==JSON.stringify(cleanMedia)))warnings.push('以下用途尚未配置可用协议或费率：'+unavailable.map(t=>mediaTaskLabels[t]).join('、')+'。保存后这些用途无法生成。')}
  const changesReferences=!!old&&modelReferences(store,old.id).length>0&&(old.name!==name.trim()||old.provider!==provider.trim()||JSON.stringify(supportsText(old)?modelConnection(old):undefined)!==JSON.stringify(textEnabled?clean:undefined)||JSON.stringify({inputs:modelInputs(old),outputs:modelOutputs(old),tasks:declaredTasks(old),features:old.features||[],contextWindow:old.contextWindow})!==JSON.stringify(capabilities));
  if(!confirmed&&(changesReferences||warnings.length)){setReviewReferences(changesReferences);setReviewWarnings([...(changesReferences?['修改将影响以下引用。请确认新的模型和接口配置。']:[]),...warnings]);setReviewUpdate(true);setDiscardPrompt(false);setResult('');return}
  const id=old?.id??Math.max(store.nextModelId||1,...store.models.map(m=>m.id+1));
  const model:Model={id,provider:provider.trim(),name:name.trim(),enabled:(old?.enabled??true)&&(textEnabled||!!cleanMedia||preset?.kind==='cloud-compatible'&&capabilities.tasks.some(t=>t==='embedding'||t==='rerank')),...(textEnabled||managed?{connection:clean}:{}),...capabilities,...(cleanMedia?{mediaBilling:cleanMedia}:{}),...(textEnabled||speechPricing?{pricingMethod:'auto' as const}:{}),...(rates.inputRate?{pointRates:rates}:{}),...(savedCosts.input!==''&&savedCosts.output!==''?{providerCosts:costs}:{}),...((textEnabled&&autoRates||speechRates)?{pricingCalculator:{...pricingDraft,pointsPerYuan:String(pointBasis.basis)}}:calculator?{pricingCalculator:calculator}:{})};
  if(!await commitCatalog(audit({...store,...(!old?{nextModelId:id+1}:{}),models:old?store.models.map(m=>m.id===old.id?model:m):[...store.models,model]},actor,(old?'更新':'新增')+'模型 '+model.name)))return;
  if(!old||old.provider!==model.provider)chooseVendor('');
  resetFilters();setPage(Math.floor((old?(old.provider===model.provider?visibleModels:store.models).findIndex(m=>m.id===id):store.models.length)/12)+1);
  close();notify('模型配置已保存。');
 }
 async function toggle(m:Model,confirmed=false){
  const actor=authorized();if(!actor)return;
  if(m.enabled&&!confirmed){setDisabling(m.id);return}
  if(!m.enabled&&!configuredModel(m)&&!memoryModel(m)&&!validMediaBilling(m,m.mediaBilling)){notify('请先完成模型接入配置。');return}
  if(!await commitCatalog(audit({...store,models:store.models.map(x=>x.id===m.id?{...x,enabled:!x.enabled}:x)},actor,(m.enabled?'停用':'启用')+'模型 '+m.name)))return;
  if(confirmed)close();notify(m.enabled?'模型已停用。':'模型已启用。');
 }
 // Testing a connection does not publish it. Publish the saved provider
 // credential and the configured rates, never the temporary test key.
 async function publishTestedModel(){
  if(catalogGuard!=='ready'){setResult('请先处理模型目录同步状态。');return}
  const current=latestStore.current,m=current.models.find(x=>x.id===testing),actor=activeUser(current,user.id);
  if(publishing||!m||!actor||!canManageAdminPage(current,actor,'模型管理'))return;
  const p=providerFor(m);
  if(!p||!stored(actor.id,p)){setResult('请先将此供应商密钥保存到服务端，再发布模型。');return}
  if(!configuredModel(m)||!validModelPointRates(m.pointRates)){setResult('请先配置文本接入及有效的输入、输出积分费率。');return}
  const next=m.enabled?current:audit({...current,models:current.models.map(x=>x.id===m.id?{...x,enabled:true}:x)},actor,'启用模型 '+m.name);
  setPublishing(true);setResult('');
  try{
   if(current.school){
    if(await commitCatalog(next))setResult('模型已同步。');
    return;
   }
   if(next!==current){
    persistEditorStore(next,current);
    testSnapshot.current=JSON.stringify(next.models.find(x=>x.id===m.id));
    latestStore.current=next;setStore(next)
   }
   await syncPlatformModels(platformModelSnapshot(next,actor.id),false,platformSpeechSnapshot(next,actor.id),platformBailianMediaSnapshot(next,actor.id));
   setResult('模型已启用并同步，师生可使用此模型。');
  }catch(e){setResult('同步未完成，请重试。'+(e instanceof Error?e.message:''))}
  finally{setPublishing(false)}
 }
 async function confirmDelete(){
  if(deleting===null||!authorized())return;
  const next=removeModel(store,user,deleting);
  if(next===store){setResult('删除失败，请先解除模型引用并检查权限。');return}
  if(await commitCatalog(next)){close();notify('模型已删除。')}
 }
 async function test(){
  const m=store.models.find(x=>x.id===testing),c=m&&modelConnection(m);if(!m||busy||!authorized()||(testMode==='text'&&!c))return;
  if(JSON.stringify(m)!==testSnapshot.current){setKey('');setResult('模型配置已变更，请关闭后重新打开测试。');return}
  const controller=new AbortController();abort.current=controller;setBusy(true);setResult('');setPreview(undefined);setTestResponse(undefined);setCopyStatus('');
  try{
   if(store.school){
    // Keep school probes on the provider metering channel. Do not write a
    // second local token settlement or fall back to a browser credential.
    if(testMode!=='text'||key||!serverModel(user.id,m)||store.workspaceRevision===undefined)
     throw Error('学校试调需要已登记的服务端文本模型。');
    const r=await serverChat(user.id,m,'',question,controller.signal,store.workspaceRevision);
    if(!controller.signal.aborted)setTestResponse({text:r.text,model:r.model});
   }else if(testMode==='text'&&c){
    const auth=authorizeToken(store,user,m.id,'模型连接测试','平台');
    if(!auth)throw Error('请先配置模型的输入和输出积分费率。');
    const r=!key&&serverModel(user.id,m)?await serverChat(user.id,m,'',question,controller.signal):await testModelConnection(c,m.name,key||shared,question,controller.signal);
    if(!controller.signal.aborted){
     const current=latestStore.current,next=settleToken(current,user,auth,r);
     if(next===current)throw Error('本轮未结算，请检查模型配置。');
     if(!current.school)persistEditorStore(next,current);setStore(next);
     setTestResponse({text:r.text,model:r.model});
    }
   }else if(testMode!=='text'&&m.mediaBilling&&validMediaBilling(m,m.mediaBilling)){
    const r=m.mediaBilling.protocol==='qwen-audio-tts'?await managedQwenSpeech(m.id,question,controller.signal):isManagedBailianMedia(m,testMode)?
     await managedBailianMedia(m.id,testMode,question,testMode==='image-generation'?1:5,controller.signal):
     await generateMedia(m.mediaBilling,m.name,testMode,question,testMode==='image-generation'?1:5,key||shared,controller.signal);
    if(!controller.signal.aborted){setPreview({url:URL.createObjectURL(r.blob),task:testMode});setResult('媒体测试成功。')}
   }else throw Error('当前媒体接口未配置。');
   if(!controller.signal.aborted)setChecks(d=>({...d,[m.id]:{snapshot:JSON.stringify(m),ok:true,time:new Date().toLocaleTimeString()}}));
  }
  catch(e){if(!controller.signal.aborted){setResult(e instanceof Error?e.message:'测试失败。');setChecks(d=>({...d,[m.id]:{snapshot:JSON.stringify(m),ok:false,time:new Date().toLocaleTimeString()}}))}}
  finally{if(!controller.signal.aborted)setBusy(false)}
 }
 const current=store.models.find(m=>m.id===testing),currentConnection=current&&modelConnection(current);
 const shared=providerKey(user.id,current,testMode!=='text');
 const remoteTest=testMode==='text'&&serverModel(user.id,current);
 const nativeTest=testMode!=='text'&&(testMode==='speech-synthesis'&&current?.mediaBilling?.protocol==='qwen-audio-tts'||isManagedBailianMedia(current,testMode));
 const savedKey=!!(shared||remoteTest||nativeTest);
 const testProvider=providers.find(p=>p.name===current?.provider);
 const localTest=testMode==='text'?isLocalConnection(currentConnection):current?.mediaBilling?.scope==='local';
 const showKey=otherKey||(!savedKey&&!testProvider&&!localTest);
 const configureTestProvider=()=>{if(!testProvider)return;chooseVendor(testProvider.name);setProviderShortcut(n=>n+1);resetFilters();close()};
 const testModes:('text'|MediaTask)[]=current?[
  ...(configuredModel(current)?['text' as const]:[]),
  ...(validMediaBilling(current,current.mediaBilling)?mediaTasks.filter(t=>current.mediaBilling?.protocol==='qwen-audio-tts'?t==='speech-synthesis':!!current.mediaBilling?.rates[t]):[])
 ]:[];
 const testChanged=testing!==null&&(!current||JSON.stringify(current)!==testSnapshot.current);
 useEffect(()=>{if(testChanged){abort.current?.abort();setKey('');setResult('');setTestResponse(undefined);setPreview(undefined);setBusy(false)}},[testChanged]);
 const deleteModel=store.models.find(m=>m.id===deleting),references=deleting===null?[]:modelReferences(store,deleting);
 const disableModel=store.models.find(m=>m.id===disabling),disableRefs=disabling===null?[]:modelReferences(store,disabling);
 const updateRefs=typeof editing==='number'?modelReferences(store,editing):[];
 const [vendor,chooseVendor]=useState(store.models.length?'':providers[0].name);
 useProviderAccess(user.id);
 const [keysVersion,updateKeys]=useState(0);
 const providerState=platformProviderState(user.id);
 const syncSnapshot=JSON.stringify({text:platformModelSnapshot(store,user.id),speech:platformSpeechSnapshot(store,user.id),media:platformBailianMediaSnapshot(store,user.id)});
 const [syncError,setSyncError]=useState(''),[syncRetry,setSyncRetry]=useState(0);
 const [published,setPublished]=useState<Model[]|null>(null);
 const [catalogGuard,setCatalogGuard]=useState<'loading'|'ready'|'conflict'|'error'>('loading');
 const [catalogRetry,setCatalogRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  publishedModelCatalog(controller.signal).then(r=>{
   if(!controller.signal.aborted&&Array.isArray(r.models))setPublished(r.models);
   else if(!controller.signal.aborted)setCatalogGuard('error');
  }).catch(()=>{if(!controller.signal.aborted)setCatalogGuard('error')});
  return()=>controller.abort();
 },[user.id,catalogRetry]);
 useEffect(()=>{
  if(catalogGuard!=='loading'||published===null||providerState==='unavailable')return;
  const signature=(items:{id:number;provider:string;name:string;inputRate:string;outputRate:string}[])=>
   JSON.stringify(items.map(m=>[m.id,m.provider,m.name,Number(m.inputRate),Number(m.outputRate)]).sort((a,b)=>Number(a[0])-Number(b[0])));
  const remote=published.map(m=>({id:m.id,provider:m.provider,name:m.name,inputRate:m.pointRates?.inputRate||'',outputRate:m.pointRates?.outputRate||''}));
  setCatalogGuard(!remote.length||signature(remote)===signature(platformModelSnapshot(store,user.id))?'ready':'conflict');
 },[published,providerState,catalogGuard,store,user.id]);
 async function resolveCatalog(usePublished:boolean){
  if(!published||!window.confirm(usePublished?'恢复已发布模型的启用状态和费率？现有其他模型会保留。':'使用当前本地模型覆盖已发布目录？师生端将随之更新。'))return;
  try{
   const current=latestStore.current;
   let next=current;
   if(usePublished){
    const models=[...current.models];
    for(const remote of published){
     const i=models.findIndex(m=>m.id===remote.id);
     if(i<0){models.push(remote);continue}
     const local=models[i],lc=modelConnection(local),rc=modelConnection(remote);
     if(local.name!==remote.name||local.provider!==remote.provider||!lc||!rc||connectionIdentity(lc)!==connectionIdentity(rc))
      throw Error('模型编号 '+remote.id+' 的本地配置与已发布模型冲突，请先备份本地目录。');
     models[i]={...local,enabled:true,pointRates:remote.pointRates};
    }
    next={...current,models,nextModelId:Math.max(current.nextModelId||1,...models.map(m=>m.id+1))};
    if(!current.school){persistEditorStore(next,current);latestStore.current=next;setStore(next)}
   }
   if(current.school){if(!await commitCatalog(next))return}
   else await syncPlatformModels(platformModelSnapshot(next,user.id),false,platformSpeechSnapshot(next,user.id),platformBailianMediaSnapshot(next,user.id));
   setCatalogGuard('ready');setSyncError('');notify('模型目录已同步。');
  }catch(e){setSyncError(e instanceof Error?e.message:'同步失败，请重试。')}
 }
 const syncedSnapshot=useRef<string|undefined>(undefined);
 useEffect(()=>{
  if(store.school||catalogGuard!=='ready'||providerState==='unavailable'||!canManageAdminPage(store,user,'模型管理'))return;
  const signature=JSON.stringify([syncSnapshot,providerState,keysVersion,syncRetry]);
  const initial=syncedSnapshot.current===undefined;
  if(initial&&!JSON.parse(syncSnapshot).text.length&&!JSON.parse(syncSnapshot).speech.length&&!JSON.parse(syncSnapshot).media.length)return;
  if(syncedSnapshot.current===signature)return;
  let active=true;
  const timer=window.setTimeout(()=>{
   const snapshot=JSON.parse(syncSnapshot);
   syncPlatformModels(snapshot.text,initial,snapshot.speech,snapshot.media).then(()=>{if(active){syncedSnapshot.current=signature;setSyncError('')}})
    .catch(e=>{if(active)setSyncError(e instanceof Error?e.message:'模型目录同步失败。')});
  },400);
  return()=>{active=false;window.clearTimeout(timer)};
 },[user.id,providerState,syncSnapshot,keysVersion,syncRetry,catalogGuard]);
 const [cap,filterCap]=useState('');
 const filters=[...modelTasks.map(t=>[t,taskLabels[t]]),['image','视觉理解'],['video','视频理解'],['audio','音频理解'],...modelFeatures.map(t=>[t,featureLabels[t]])];
 const matches=(m:Model,k:string)=>!k||declaredTasks(m).some(t=>t===k)||!!m.features?.some(f=>f===k)||supportsText(m)&&!!m.inputs?.some(t=>t===k);
 const selectedProvider=providers.find(p=>p.name===vendor);
 const visibleModels=store.models.filter(m=>!vendor||m.provider===vendor);
 const filtered=visibleModels.filter(m=>{
  const c=modelConnection(m),ready=configuredModel(m)||memoryModel(m)||validMediaBilling(m,m.mediaBilling);
  const modelScope=!supportsText(m)&&m.mediaBilling?m.mediaBilling.scope:c?connectionScope(c):undefined;
  return matches(m,cap)&&(scope==='all'||modelScope===scope)&&
   (statusFilter==='all'||statusFilter==='unknown'&&!declaredTasks(m).length||statusFilter==='pending'&&!ready||statusFilter==='enabled'&&ready&&m.enabled||statusFilter==='disabled'&&ready&&!m.enabled)&&
   [m.name,m.provider,c?connectionLabels[c.kind]:''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 });
 const pages=Math.max(1,Math.ceil(filtered.length/12)),currentPage=Math.min(page,pages);
 const resetFilters=()=>{filterCap('');setQuery('');setScope('all');setStatusFilter('all');setPage(1)};
 const connectionFields=editing!==null?<> {!managed&&supportsText(capabilities)&&<><div className="model-config-guide"><strong>文本接口</strong><p>按服务文档选择协议。外部服务使用 HTTPS，校内或本机服务可选择内部接口。填写基础地址后系统会追加请求路径。</p></div><label className="field">接入类型<select value={connectionScope(connection)} onChange={e=>switchScope(e.target.value as 'external'|'local')}><option value="external">外部接口</option><option value="local">内部接口（本地 / 内网）</option></select></label>
 <label className="field">接口协议<select value={connection.kind} onChange={e=>switchProtocol(e.target.value as ConnectionKind)}>{connectionKinds.filter(k=>k==='grsai'?typeof editing==='number'&&modelConnection(store.models.find(m=>m.id===editing)||{provider:''})?.kind==='grsai':connectionScope({kind:k})===connectionScope(connection)).map(k=><option key={k} value={k}>{connectionLabels[k]}</option>)}</select></label>
 <ConfigHelp>协议决定请求格式。兼容 OpenAI 的服务选 OpenAI 兼容协议，使用 Anthropic 或 Gemini 原生接口时选择对应协议。</ConfigHelp>
 {connection.kind==='grsai'?<><label className="field">Grsai 节点<select value={connection.region||'domestic'} onChange={e=>setConnection({...connection,region:e.target.value as GrsaiRegion})}><option value="domestic">国内节点</option><option value="global">全球节点</option></select></label>
 <label className="field">连接通道<select value={connection.transport||'direct'} onChange={e=>setConnection({...connection,transport:e.target.value as 'direct'|'proxy',endpoint:'/api/grsai'})}><option value="direct">浏览器直连</option><option value="proxy">服务端代理</option></select></label>
 {connection.transport==='proxy'&&<label className="field">代理地址<input required value={connection.endpoint||''} onChange={e=>setConnection({...connection,endpoint:e.target.value})} placeholder="https://服务域名/api/grsai"/><small className="muted">静态站点须填写已部署的可信代理地址。</small></label>}</>:
 <label className="field">{connection.kind==='ollama'?'Ollama 服务地址':'接口基础地址'}<input required type="url" value={connection.endpoint||''} placeholder={connection.kind==='ollama'?'http://localhost:11434':isLocalConnection(connection)?'http://localhost:8000/v1':'https://api.example.com/v1'} onChange={e=>setConnection({...connection,endpoint:e.target.value})}/><small className="muted">{connection.kind==='ollama'?'自动请求 /api/chat。':connection.kind==='anthropic'?'自动追加 /messages。':connection.kind==='gemini'?'填写版本基础地址，自动追加模型路径。':'自动追加 /chat/completions。'}{isLocalConnection(connection)?' 使用本机或内网地址。':' 外部地址须使用 HTTPS。'}</small></label>}
 {connection.kind!=='grsai'&&!!connection.endpoint&&!validConnection(connection)&&<p role="alert">请填写有效的{isLocalConnection(connection)?'本机或内网':'HTTPS'}基础地址。地址不能包含密钥、查询参数或完整请求路径。</p>}
 </>}

<ConfigHelp>仅同一供应商的匹配地址可复用密钥。自定义地址需单独提供密钥。</ConfigHelp></>:null;

 const mediaFields=editing!==null?<>
 {capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))&&<section className="media-config">
  <div className="media-config-header"><div><h4>媒体接口</h4><p>已选择媒体用途，请配置接口。积分费率在「计费设置」中统一管理。</p></div></div>
   {media&&<div className="media-config-body"><div className="media-config-grid"><label className="field">接入类型<select value={media.scope} onChange={e=>setMedia({...media,scope:e.target.value as MediaBilling['scope']})}><option value="external">外部接口</option><option value="local">本地接口</option></select></label>
   <label className="field">媒体接口协议<select data-media-field="protocol" value={mediaProtocolChosen?media.protocol:''} onChange={e=>switchMediaProtocol(e.target.value as MediaBilling['protocol'])}>
    <option value="" disabled>请选择服务商支持的接口协议</option>
    {([['通用协议',['openai-image','openai-speech','gateway','custom-json']],['厂商专用协议',['grsai-image','qwen-audio-tts','wan-t2v']]] as const).map(([group,items])=>{
     const options=items.filter(p=>(p!=='qwen-audio-tts'||qwenMatch)&&(p!=='wan-t2v'||wanMatch)&&(mediaProtocolChosen&&p===media.protocol||capabilities.tasks.some(t=>protocolSupports(p,t as MediaTask))));
     return options.length?<optgroup key={group} label={group}>{options.map(p=><option key={p} value={p} disabled={!capabilities.tasks.some(t=>protocolSupports(p,t as MediaTask))}>{mediaProtocols[p].label}</option>)}</optgroup>:null;
    })}</select></label></div>
   <p className="media-hint">按服务商文档选择协议。未列出的同步 JSON 接口可选择「自定义 JSON 接口」。</p>
   {pendingMediaProtocol&&<div className="media-switch-notice" role="alert">
     <div><strong>切换至 {mediaProtocols[pendingMediaProtocol].label}</strong><p>将清除当前地址、路径、扩展参数及图片设置。请重新核对计费设置。</p></div>
    <div className="media-switch-actions"><button type="button" ref={protocolCancelRef} onClick={cancelMediaSwitch}>保留当前协议</button>
     <button type="button" className="primary" onClick={()=>switchMediaProtocol(pendingMediaProtocol,true)}>确认切换</button></div>
   </div>}
   {!mediaProtocolChosen&&<details className="model-protocol-help"><summary>如何选择接口协议</summary><p>兼容 /images/generations 或 /audio/speech 时选择对应协议。同步 JSON 接口可映射字段。异步任务可通过自建媒体任务网关接入。厂商专用协议须与文档匹配。</p></details>}
   {mediaProtocolChosen&&<>
   {media.protocol==='qwen-audio-tts'&&<div className="model-config-guide"><strong>百炼接口已匹配</strong><p>复用供应商服务端密钥和业务空间。{qwenProvider&&workspaceFor(user.id,qwenProvider)?'业务空间已配置。':'请先在供应商配置保存业务空间和密钥。'}</p></div>}
   {(media.protocol==='wan-t2v'||managedImage)&&<div className="model-config-guide"><strong>百炼服务端接入</strong><p>使用供应商保存的密钥与业务空间。{media.protocol==='wan-t2v'?'视频按秒计费，固定 720P、16:9。':'图片使用模型默认尺寸，按张计费。'}</p></div>}
   {store.school&&managedImage&&<fieldset className="media-school-roles"><legend>校园私聊使用身份</legend>
    {(['教师端','学生端'] as const).map(role=><label key={role}><input type="checkbox" data-media-field="image-roles" checked={media.roles?.includes(role)??false}
     onChange={e=>setMedia({...media,roles:e.target.checked?[...(media.roles??[]),role]:(media.roles??[]).filter(r=>r!==role)})}/>{role}</label>)}
    <small>只允许选中的身份；还需在模型分配中启用图片生成。</small></fieldset>}
   {media.protocol==='qwen-audio-tts'&&<label className="field">默认音色 ID<input data-media-field="voice" value={media.voice||''} placeholder="例如 longanhuan_v3.1" onChange={e=>setMedia({...media,voice:e.target.value})}/><small className="muted">填写与模型和地域匹配的百炼音色 ID。</small></label>}
   {media.protocol==='openai-speech'&&<label className="field">音色标识<input required data-media-field="voice" value={media.voice||''} placeholder="例如 alloy" onChange={e=>setMedia({...media,voice:e.target.value})}/></label>}
   {media.protocol!=='qwen-audio-tts'&&<label className="field">媒体接口基础地址<input required type="url" data-media-field="endpoint" value={media.endpoint} placeholder={media.scope==='local'?'http://localhost:8000':'https://api.example.com/v1'} onChange={e=>setMedia({...media,endpoint:e.target.value})}/></label>}
   {media.protocol!=='qwen-audio-tts'&&connection.kind!=='grsai'&&!!connection.endpoint&&media.endpoint!==connection.endpoint&&validConnection(connection)&&<div className="media-endpoint-reuse"><button type="button" onClick={()=>setMedia({...media,scope:isLocalConnection(connection)?'local':'external',endpoint:connection.endpoint||''})}>使用文本接口地址</button><small className="muted">仅在媒体服务使用同一基础地址时选择。</small></div>}
   {media.protocol!=='grsai-image'&&media.protocol!=='qwen-audio-tts'&&media.protocol!=='wan-t2v'&&!managedImage&&<details className="model-protocol-help"><summary>自定义接口路径（选填）</summary>
    <label className="field">生成路径<input data-media-field="create-path" value={media.paths?.create||''} placeholder={media.protocol==='custom-json'?'/generate':media.protocol==='gateway'?'/jobs':media.protocol==='openai-image'?'/images/generations':'/audio/speech'} onChange={e=>setMedia({...media,paths:{...media.paths,create:e.target.value||undefined}})}/></label>
    {media.protocol==='gateway'&&<label className="field">任务查询路径<input data-media-field="result-path" value={media.paths?.result||''} placeholder="/jobs/{id}" onChange={e=>setMedia({...media,paths:{...media.paths, result:e.target.value||undefined}})}/></label>}
    <p>{media.protocol==='gateway'?'路径相对于基础地址，查询路径须包含 {id}。':'生成路径相对于基础地址。'}请求和响应格式须与所选协议兼容。</p>
    {!validMediaPaths(media.paths,media.protocol==='gateway',false)&&<p role="alert">路径格式无效。</p>}
   </details>}
   {media.protocol==='custom-json'&&<CustomMediaFields value={media.custom||defaultCustomMedia()} timed={capabilities.tasks.some(t=>t==='speech-synthesis'||t==='video-generation')} multiple={mediaTasks.filter(t=>capabilities.tasks.includes(t)&&!!media.rates[t]).length>1} onChange={custom=>setMedia({...media,custom})}/>}
   <p className="media-hint">{mediaProtocols[media.protocol]?.help}</p>
   {!!media.endpoint&&!validConnection({kind:media.scope==='local'?'local-compatible':'cloud-compatible',endpoint:media.endpoint})&&<p role="alert">外部接口须使用 HTTPS；本地接口须为本机或内网地址。请移除密钥、查询参数和片段。</p>}
   {media.protocol!=='wan-t2v'&&!managedImage&&<details className="model-protocol-help"><summary>高级请求参数（选填）</summary><label className="field">扩展参数 JSON<textarea data-media-field="parameters" aria-label="扩展参数 JSON" value={mediaParametersText} maxLength={8000} placeholder={'{\n  "seed": 123\n}'} onChange={e=>setMediaParametersText(e.target.value)}/></label><p>按服务商文档填写普通字符串、数字或布尔值。模型、提示词、密钥和计费控制字段由平台管理。</p>{!parseMediaParameters(mediaParametersText)&&<p role="alert">参数格式无效，请检查 JSON 和受保护字段。</p>}</details>}
   {!capabilities.tasks.some(t=>protocolSupports(media.protocol,t as MediaTask))&&<p role="alert">用途已变更，请选择支持当前用途的媒体协议。</p>}
   {capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask)&&!protocolSupports(media.protocol,t as MediaTask))&&<p role="status" className="muted">当前协议不支持所选的部分媒体用途。请使用支持这些用途的网关，或为其他用途单独新增模型配置。</p>}
   {!!media.endpoint&&!mediaEndpointIssue(media.protocol,media.endpoint)&&validMediaPaths(media.paths,media.protocol==='gateway',media.protocol==='grsai-image')&&<div className="media-endpoint-preview"><small>请求地址预览</small><code>{mediaRequestDestination(media.protocol,media.endpoint,media.paths)}</code></div>}
   {mediaEndpointIssue(media.protocol,media.endpoint)&&<small className="muted">{mediaEndpointIssue(media.protocol,media.endpoint)}</small>}
   {(media.protocol==='grsai-image'||media.protocol==='openai-image')&&!managedImage&&<>
    <label className="field">图片尺寸或比例（选填）<input data-media-field="size" value={media.imageOptions?.size||''} maxLength={12} placeholder={media.protocol==='grsai-image'?'默认 1024x1024':'由服务商决定，例如 1024x1024'} onChange={e=>setMedia({...media,imageOptions:{...media.imageOptions,size:e.target.value||undefined}})}/></label>
    <label className="field">图片质量（选填）<input data-media-field="quality" value={media.imageOptions?.quality||''} maxLength={24} placeholder={media.protocol==='grsai-image'?'默认 auto':'填写服务商支持的值'} onChange={e=>setMedia({...media,imageOptions:{...media.imageOptions,quality:e.target.value||undefined}})}/></label>
    <p className="muted">尺寸和质量须符合所选模型文档。浏览器下载图片需要图片服务允许跨域。</p>
    <details className="model-protocol-help"><summary>允许用户调整图片参数（选填）</summary>
     <label className="field">可选尺寸<input data-media-field="sizes" value={imageChoicesText.sizes} placeholder="例如 1024x1024, 1536x1024" onChange={e=>setImageChoicesText({...imageChoicesText,sizes:e.target.value})}/></label>
     <label className="field">可选质量<input data-media-field="qualities" value={imageChoicesText.qualities} placeholder="例如 auto, high" onChange={e=>setImageChoicesText({...imageChoicesText,qualities:e.target.value})}/></label>
     <p>按服务商文档用逗号分隔，留空则使用管理员设置。当前按张统一计费，请仅开放同费率的选项。</p>
     {!imageChoicesFromText(imageChoicesText.sizes,imageChoicesText.qualities)&&<p role="alert">选项格式无效或重复，每项最多填写 12 个值。</p>}
    </details>
   </>}
   <p className="media-hint">模型供平台按业务流程调用，访问权限由具体服务管理。</p>
   </>}</div>}
 </section>}
 </>:null;
 return <section className="table-wrap model-catalog"><div className="course-list-toolbar"><div><h2>模型目录</h2><p className="muted">共 {store.models.length} 个模型 · {store.models.filter(m=>m.enabled).length} 个已启用 · {store.models.filter(m=>!declaredTasks(m).length).length} 个待确认能力</p><p className="muted">课程答疑和技能创建自动使用已启用、具备文本能力和积分费率的服务端模型。</p>{syncError&&<p role="alert">模型目录同步失败 · {syncError} <button onClick={()=>setSyncRetry(n=>n+1)}>重试同步</button></p>}</div><button className="primary" onClick={()=>edit()}>＋ 新增模型</button></div>
   {catalogGuard==='conflict'&&<div className="model-catalog-recovery" role="status">
    <strong>本地目录与已发布目录不同</strong>
    <p>服务端保存了 {published?.length||0} 个已发布模型。可恢复其启用状态和费率，无需重新输入密钥。同步前请先选择使用哪份配置。</p>
    <div className="actions"><button className="primary" onClick={()=>void resolveCatalog(true)}>恢复已发布模型</button>
     <button onClick={()=>void resolveCatalog(false)}>使用本地目录同步</button></div>
   </div>}
   {catalogGuard==='error'&&<p role="alert">无法读取已发布模型目录，同步暂缓。 <button onClick={()=>{setPublished(null);setCatalogGuard('loading');setCatalogRetry(n=>n+1)}}>重新检查</button></p>}
   <div className="vendor-layout">
 <ProviderList owner={user.id} models={store.models} value={vendor} onChange={v=>{chooseVendor(v);setProviderShortcut(0);resetFilters()}}/>
 <div className="vendor-main">
 {selectedProvider?<ProviderPanel key={vendor+':'+providerShortcut} startWithKey={providerShortcut>0} p={selectedProvider} models={store.models} onChange={()=>updateKeys(n=>n+1)} owner={user.id} onImport={async(p,names,hints)=>{
  const actor=authorized();if(!actor)return;
  const added=newModels(store.models,store.nextModelId||1,p,names,hints);
  const updated=backfillModels(store.models,p,names,hints);
  if(!added.length&&!updated.length){notify('这些模型已存在。');return}
  const byId=new Map(updated.map(m=>[m.id,m]));
  const result='新增 '+added.length+' 个，补齐能力 '+updated.length+' 个，跳过 '+(names.length-added.length-updated.length)+' 个。';
  if(!await commitCatalog(audit({...store,nextModelId:added.length?added[added.length-1].id+1:store.nextModelId,
   models:[...store.models.map(m=>byId.get(m.id)??m),...added]},actor,'同步 '+p.name+' · '+result)))return;
  resetFilters();setPage(Math.floor((added.length?visibleModels.length:visibleModels.findIndex(m=>byId.has(m.id)))/12)+1);
  notify(result);
 }}/>:<div className="vendor-overview"><strong>{vendor||'全部模型'}</strong><span>选择供应商可配置密钥、同步模型</span></div>}
 {visibleModels.length>0?<><div className="course-filters"><input aria-label="搜索模型" placeholder={vendor?"搜索当前供应商模型":"搜索模型或供应商"} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
 <select aria-label="按能力筛选" value={cap} onChange={e=>{filterCap(e.target.value);setPage(1)}}><option value="">全部能力</option>{filters.map(([k,label])=><option key={k} value={k}>{label}（{visibleModels.filter(m=>matches(m,k)).length}）</option>)}</select>
 <select aria-label="接入类型筛选" value={scope} onChange={e=>{setScope(e.target.value);setPage(1)}}><option value="all">全部接入类型</option><option value="external">外部接口</option><option value="local">本地接口</option></select>
 <select aria-label="模型状态筛选" value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(1)}}><option value="all">全部状态</option><option value="unknown">待确认能力</option><option value="pending">待配置</option><option value="enabled">已启用</option><option value="disabled">已停用</option></select>
 {(cap||query||scope!=='all'||statusFilter!=='all')&&<button onClick={resetFilters}>清除筛选</button>}</div>
 {filtered.length>0&&<CatalogBatch key={JSON.stringify([vendor,query,scope,statusFilter,cap])} pointBasis={pointBasis.basis} store={store} models={filtered} apply={async(changes,label)=>{
   const actor=authorized();if(!actor)return;
   const byId=new Map(changes.map(m=>[m.id,m]));
   if(!await commitCatalog(audit({...store,models:store.models.map(m=>byId.get(m.id)||m)},actor,label+' · '+changes.map(m=>m.id).join(','))))return;
   notify(label+'完成，共 '+changes.length+' 个模型。');
 }}/>}
 <table className="model-catalog-table"  aria-label="模型目录"><tbody>
 {filtered.slice((currentPage-1)*12,currentPage*12).map(m=><ModelCatalogRow key={m.id} model={m} check={checks[m.id]}
  onEdit={()=>edit(m)} onTest={()=>{testSnapshot.current=JSON.stringify(m);setTesting(m.id);
   setTestMode(configuredModel(m)?'text':m.mediaBilling?.protocol==='qwen-audio-tts'?'speech-synthesis':mediaTasks.find(t=>!!m.mediaBilling?.rates[t])!);
   setQuestion(configuredModel(m)?'你好，请介绍一下你的能力。':'请生成一个简洁的教学示例。');setResult('');setKey('');setPreview(undefined)}}
  onToggle={()=>toggle(m)} onDelete={()=>{setDeleting(m.id);setResult('')}}/>)}
 </tbody></table>
 {!filtered.length&&<p className="empty">{store.models.length?'没有符合筛选条件的模型。':'暂无模型，请新增模型。'}</p>}
 {!!filtered.length&&<div className="points-pagination"><span>共 {filtered.length} 个模型{pages>1&&(' · 第 '+currentPage+'/'+pages+' 页')}</span>{pages>1&&<><button disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</button></>}</div>}
 </>:<div className="vendor-empty"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M16 3 30 10 16 17 2 10Z M2 16l14 7 14-7M2 22l14 7 14-7"/></svg><strong>暂无已导入的模型</strong><p>{selectedProvider?'同步供应商目录，或手动添加模型 ID。':'点击新增模型配置接入方式。'}</p></div>}
 </div></div>
 {showing&&<div className="overlay" onClick={dismiss}><div className={'modal '+(editing!==null?'model-config-modal'+(managed?' managed-drawer':''):testing!==null?'model-test-modal':'')} ref={dialog} role="dialog" aria-modal="true" aria-label={disabling!==null?'停用模型':deleting!==null?'删除模型':editing!==null?'模型配置':'测试模型'} onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>{disabling!==null?'停用模型':deleting!==null?'删除模型':editing==='new'?'新增模型':editing!==null?'配置模型':'测试模型'}</h2><button onClick={dismiss} aria-label="关闭">×</button></div>
 {disabling!==null?<><p>确定停用模型「{disableModel?.name||'已移除模型'}」？</p>
 <p className="muted">停用后，服务将无法继续调用此模型，已配置的备用模型可能接替。</p>
 {!!disableRefs.length&&<ul>{disableRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul>}
 <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!disableModel?.enabled} onClick={()=>disableModel&&toggle(disableModel,true)}>确认停用</button></div></>:deleting!==null?<><p>确定删除模型「{deleteModel?.name||'已移除模型'}」？</p>
 {references.length?<><p role="alert">此模型仍被以下配置引用，请先更换模型。</p><ul>{references.map(ref=><li key={ref}>{ref}</li>)}</ul></>:<p className="muted">删除后无法恢复，相关连接配置也将移除。</p>}
 {result&&<p role="alert">{result}</p>}<div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!!references.length||!deleteModel} onClick={confirmDelete}>确认删除</button></div></>:editing!==null?<form noValidate onChange={()=>{setReviewUpdate(false);setDiscardPrompt(false);setResult('')}} onSubmit={e=>{e.preventDefault();save()}}>
 <div className="model-config-layout"><ModelConfigTabs managed={managed} active={configSection} onChange={section=>{if(section!==configSection){setPendingCurrency(null);setConfigSection(section);setResult('');setReviewUpdate(false);setDiscardPrompt(false)}}}/><div className="model-config-content" key={configSection}><ModelConfigPanel id="basic" active={configSection}>{preset?<div className="managed-summary">
 <strong>{name}</strong><dl>
 <dt>供应商</dt><dd>{provider}</dd><dt>模型 ID</dt><dd>{name}</dd>
 <dt>接口协议</dt><dd>{connectionLabels[preset.kind]}</dd><dt>基础地址</dt><dd>{preset.endpoint}</dd>
 <dt>启用状态</dt><dd>{original?.enabled?'已启用':'已停用'}</dd>
 <dt>模型用途</dt><dd>{capabilities.tasks.map(t=>taskLabels[t]).join('、')||'待确认'}</dd></dl>
 <ConfigHelp>接入信息继承自供应商。启用和停用请在目录操作。</ConfigHelp>
 </div>:<><div className="model-config-guide"><strong>先填写这两项</strong><p>供应商是提供服务的公司或部署单位，例如「校内模型服务」。模型标识须与接口请求中的 model 值完全一致，例如 qwen3-8b。名称可在服务商文档或模型列表中查找。</p></div><div className="model-config-field"><label className="field">供应商或部署方<input aria-describedby="provider-help" required maxLength={80} value={provider} placeholder="填写供应商或部署单位名称" onChange={e=>setProvider(e.target.value)}/></label><small id="provider-help">用于在模型目录中识别服务来源，例如「校内推理服务」。</small></div>
 <div className="model-config-field"><label className="field">模型标识<input aria-describedby="model-id-help" required maxLength={150} value={name} placeholder="服务端使用的模型 ID" onChange={e=>setName(e.target.value)}/></label><small id="model-id-help">填写服务端识别的 ID，区分大小写。可从服务商模型列表复制。</small></div>
</>}</ModelConfigPanel>
 {!managed&&<ModelConfigPanel id="connection" active={configSection}>{connectionFields}</ModelConfigPanel>}
 <ModelConfigPanel id="capabilities" active={configSection}><div className="model-config-guide"><strong>按模型文档选择</strong><p>先勾选模型用途，所需的输入和输出类型会自动选中。只有模型确实支持时才开启高级能力。</p></div> <ModelCapabilityEditor value={capabilities} mediaConfiguration={mediaFields} onChange={next=>{
   setCapabilities(next);
   const hasMedia=next.tasks.some(t=>mediaTasks.includes(t as MediaTask));
   if(hasMedia&&!media){
    setMedia(mediaDraft.current||{scope:isLocalConnection(connection)?'local':'external',protocol:'gateway',endpoint:connection.kind==='grsai'?'':connection.endpoint||'',rates:{}});
    setMediaProtocolChosen(mediaProtocolDraft.current);
   }else if(!hasMedia&&media){
    mediaDraft.current=media;mediaProtocolDraft.current=mediaProtocolChosen;
    setMedia(undefined);setMediaProtocolChosen(false);setPendingMediaProtocol(null);
   }
  }}/>
 </ModelConfigPanel>
 <ModelConfigPanel id="pricing" active={configSection}>
 {(supportsText(capabilities)||media?.protocol==='qwen-audio-tts')&&<>
  <ModelMarkupEditor pendingCurrency={pendingCurrency} setPendingCurrency={setPendingCurrency} local={media?.protocol==='qwen-audio-tts'?false:isLocalConnection(connection)} draft={markupDraft(calculator,providerCosts)} basis={pointBasis.basis} basisLoading={pointBasis.loading} basisError={pointBasis.error} onRefresh={pointBasis.refresh} localCosts={providerCosts} onLocalCosts={setProviderCosts} onChange={setCalculator}/>
  {pointRates.inputRate&&!calculateMarkupRates(markupCosts(markupDraft(calculator,providerCosts),isLocalConnection(connection),providerCosts),pointBasis.basis,markupPercent(markupDraft(calculator,providerCosts).multiplier))&&<p className="muted">此模型已有历史费率。请填写有效成本后保存，以启用自动定价。</p>}
 </>}
 {media&&mediaProtocolChosen&&media.protocol!=='qwen-audio-tts'&&<section className="model-config-guide media-pricing-guide">
  <strong>媒体成本与积分定价</strong><p>填写供应商的人民币单价，平台按兑换比例和溢价自动计算扣分；也可以只填写手动积分费率。</p>
  <label className="field media-markup-field">平台溢价（%）<input inputMode="decimal" data-media-field="markup" value={media.pricing?.markupPercent||'50'} placeholder="例如 50" onChange={e=>setMedia({...media,pricing:{costs:media.pricing?.costs||{},markupPercent:e.target.value}})}/><small>50% 表示在供应商成本上加价 50%。平台兑换比例：{pointBasis.basis===undefined?'读取中…':'1 元 = '+pointBasis.basis+' 积分'}。</small></label>
  <div className="media-config-grid">{mediaTasks.filter(t=>capabilities.tasks.includes(t)&&protocolSupports(media.protocol,t)).map(t=>{const cost=media.pricing?.costs[t]||'',markup=media.pricing?.markupPercent||'50',rate=mediaRateFromCost(cost,pointBasis.basis,markup);return <div className="media-price-item" key={t}>
   <label className="field">{mediaTaskLabels[t]}供应商成本（元 / {mediaUnits[t]}）<input inputMode="decimal" data-media-field={'cost-'+t} value={cost} placeholder="填写供应商单价" onChange={e=>setMedia({...media,pricing:{costs:{...media.pricing?.costs,[t]:e.target.value},markupPercent:media.pricing?.markupPercent||'50'}})}/></label>
   {rate?<div className="media-rate-result"><span>自动扣费</span><strong>{rate} 积分 / {mediaUnits[t]}</strong><small>成本 ×（1 + 溢价）× 平台兑换比例</small></div>:<label className="field">平台积分费率（积分 / {mediaUnits[t]}）<input inputMode="decimal" data-media-field={'rate-'+t} value={media.rates[t]||''} placeholder="填写正数费率" onChange={e=>setMedia({...media,rates:{...media.rates,[t]:e.target.value}})}/>{cost.trim()&&<small>{pointBasis.basis===undefined?'平台兑换比例尚未读取，请稍后再填。':'成本或溢价格式无效，请检查后自动计算。'}</small>}</label>}
  </div>})}</div>
 </section>}
 {!supportsText(capabilities)&&!media&&<ConfigHelp>当前用途无需配置 Token 费率。</ConfigHelp>}
 </ModelConfigPanel></div></div>{(result||discardPrompt||reviewUpdate)&&<div className="model-config-feedback">{result&&<p role="alert">{result}</p>}
 {discardPrompt&&<div role="alert"><strong>放弃尚未保存的修改？</strong><p>本次填写的内容将丢失。</p></div>}
 {reviewUpdate&&<div role="alert"><strong>请确认保存</strong>{reviewWarnings.map(w=><p key={w}>{w}</p>)}{reviewReferences&&!!updateRefs.length&&<ul>{updateRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul>}</div>}</div>}
 <div className="modal-actions">{discardPrompt?<><button type="button" autoFocus onClick={()=>setDiscardPrompt(false)}>继续编辑</button><button type="button" className="danger" onClick={close}>放弃修改</button></>:reviewUpdate?<><button type="button" onClick={()=>setReviewUpdate(false)}>返回修改</button><button className="primary" type="button" onClick={()=>save(true)}>确认保存</button></>:<><button type="button" onClick={dismiss}>取消</button><button className="primary" type="submit" disabled={!!pendingMediaProtocol||!!pendingCurrency}>保存模型</button></>}</div>
 </form>:current&&(currentConnection||validMediaBilling(current,current.mediaBilling))?<form className="model-test-workspace" onSubmit={e=>{e.preventDefault();void test()}}>
 <div className="model-test-columns">
 <section className="model-test-input">
 <div className="model-test-section-title"><h3>测试配置</h3><p>选择能力并输入测试内容。</p></div>
 <div className="model-test-model"><small>当前模型</small><strong>{current.name}</strong><span>{current.provider}</span></div>
 {testModes.length>1?<label className="field">测试类型<select value={testMode} disabled={busy||testChanged} onChange={e=>{const mode=e.target.value as 'text'|MediaTask;setTestMode(mode);setQuestion(mode==='text'?'你好，请介绍一下你的能力。':'请生成一个简洁的教学示例。');setResult('');setTestResponse(undefined);setPreview(undefined);setKey('');setOtherKey(false)}}>
 {configuredModel(current)&&<option value="text">文本对话</option>}
 {validMediaBilling(current,current.mediaBilling)&&mediaTasks.filter(t=>current.mediaBilling?.protocol==='qwen-audio-tts'?t==='speech-synthesis':!!current.mediaBilling?.rates[t]).map(t=><option key={t} value={t}>{mediaTaskLabels[t]}</option>)}
 </select></label>:<p className="muted">测试类型 · {testMode==='text'?'文本对话':mediaTaskLabels[testMode]}</p>}
 <details className="model-test-endpoint"><summary>查看请求地址</summary><code>{testMode==='text'&&currentConnection?modelDestination(currentConnection,current.name):current.mediaBilling?mediaRequestDestination(current.mediaBilling.protocol,current.mediaBilling.endpoint,current.mediaBilling.paths):'未配置'}</code></details>
 <p className="model-test-notice">{(testMode==='text'?isLocalConnection(currentConnection):current.mediaBilling?.scope==='local')?'请求将从当前浏览器发送至配置的本地服务。localhost 指当前设备。HTTPS 页面可能无法访问 HTTP 服务。':testMode==='text'&&currentConnection?.transport==='proxy'?'测试将通过配置的代理发送密钥，可能产生费用。请确认代理可信。':'测试会向配置的云端发送问题和密钥，可能产生费用。请使用限额测试密钥。'}</p>
 {busy&&<p className="muted">停止等待后，服务仍可能已处理请求并计费。</p>}
 {testChanged&&<p role="alert">模型配置已变更。请关闭窗口并重新测试。</p>}
 {testMode!=='text'&&current.mediaBilling?.protocol==='qwen-audio-tts'?<p role="status" className="muted">通过服务端使用已发布的百炼配置，无需输入密钥。</p>:savedKey&&!otherKey&&<p role="status" className="muted">已使用供应商密钥，无需重复输入。</p>}
 {current.mediaBilling?.protocol!=='qwen-audio-tts'&&!savedKey&&!localTest&&testProvider&&!otherKey&&<p role="status" className="muted">未识别到可复用的供应商密钥。<button type="button" onClick={configureTestProvider}>前往供应商配置</button></p>}
 {!nativeTest&&!localTest&&(savedKey||testProvider)&&<button type="button" disabled={busy} onClick={()=>{setOtherKey(!otherKey);setKey('');setResult('');setTestResponse(undefined);setPreview(undefined)}}>{otherKey?'取消临时密钥':'使用其他密钥'}</button>}
 {showKey&&<label className="field">{otherKey?'临时 API Key':'API Key'}{localTest?'（可选）':''}<input type="password" autoComplete="off" disabled={busy||testChanged} required={!localTest} value={key} onChange={e=>{setKey(e.target.value);setResult('');setTestResponse(undefined);setPreview(undefined)}}/>{otherKey&&<small className="muted">仅用于本次测试，关闭窗口后清除。</small>}</label>}
 <label className="field">{testMode==='text'?'测试问题':'生成内容'}<textarea required disabled={busy||testChanged} maxLength={2000} value={question} onChange={e=>{setQuestion(e.target.value);setResult('');setTestResponse(undefined);setCopyStatus('');setPreview(undefined)}}/></label>
 {testMode!=='text'&&<p className="muted">测试将生成真实媒体，可能产生供应商费用。{testMode==='image-generation'?'请求生成 1 张图片。':['openai-speech','qwen-audio-tts'].includes(current.mediaBilling?.protocol||'')?'语音长度由输入内容决定。':'请求的音视频时长上限为 5 秒。'}此测试不扣平台积分。</p>}
 </section>
 <section className="model-test-output" aria-label="测试结果">
  <div className="model-test-output-head"><div className="model-test-section-title"><h3>测试结果</h3><p>模型回复和生成的媒体将在这里显示。</p></div>
   {testResponse&&<button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(testResponse.text);setCopyStatus('已复制')}catch{setCopyStatus('复制失败，请手动选择文本')}}}>{copyStatus||'复制回复'}</button>}</div>
  <div className="model-test-result-scroll" role="status" aria-live="polite">
   {busy?<div className="model-test-placeholder" role="status">正在等待模型响应…</div>:<>
    {testResponse&&<><div className="model-test-result-meta">响应模型 · {testResponse.model} · 平台用量已记录</div><ModelTestResponse text={testResponse.text}/></>}
    {preview&&(preview.task==='image-generation'?<img src={preview.url} alt="测试生成的图片"/>:preview.task==='speech-synthesis'?<audio controls src={preview.url}/>:<video controls src={preview.url}/>)}
    {result&&<p role="status" className="model-test-result-message">{result}</p>}
    {!testResponse&&!preview&&!result&&<div className="model-test-placeholder">发送测试后查看结果</div>}
   </>}
  </div>
  {testMode==='text'&&testResponse&&<div className="model-test-publish">
   <p className="muted">{current.enabled?'模型已启用，可重新同步到师生端。':'测试成功仅代表接口可用。启用并同步后，师生才能使用。'}</p>
   <button type="button" disabled={publishing||testChanged||busy} onClick={()=>void publishTestedModel()}>{publishing?'正在同步…':current.enabled?'同步到师生端':'启用并同步到师生端'}</button>
  </div>}
 </section>
 </div>
 <div className="modal-actions model-test-actions"><button type="button" onClick={close}>{busy?'停止并关闭':'关闭'}</button><button type="submit" className="primary" disabled={busy||testChanged||!question.trim()||!localTest&&(showKey?!key.trim():!savedKey)}>{busy?'测试中…':'发送测试'}</button></div>
 </form>:<><p role="alert">模型已删除或接入配置已失效。</p><div className="modal-actions"><button onClick={close}>关闭</button></div></>}</div></div>}
 </section>
}

export function GrsaiExportPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [region,setRegion]=useState<GrsaiRegion>('domestic');
 const available=exportGrsaiProducts(store,user,region);
 if(!available||!store.platformServices?.length)return null;
 function download(){const products=exportGrsaiProducts(store,user,region);if(!products)return;if(!products.length){notify('暂无符合条件的 Grsai 服务。');return}
  if(!window.confirm('导出文件包含服务提示词和知识内容，请仅交给可信运维人员。继续？'))return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(products,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='grsai-products.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setStore(audit(store,user,'导出 Grsai 商用服务配置'));notify('已导出服务配置。');
 }
 return <section className="table-wrap"><h2>Grsai 商用服务导出</h2><p className="muted">静态网关支持不依赖知识库和动态参考文件的官方分身。其他分身请通过平台会话使用。</p><label className="field">旧模型默认节点<select value={region} onChange={e=>setRegion(e.target.value as GrsaiRegion)}><option value="domestic">国内节点</option><option value="global">全球节点</option></select></label>{available.length?<button onClick={download}>导出商用服务配置（{available.length} 个）</button>:<p className="muted">当前没有符合导出条件的服务。</p>}</section>
}
