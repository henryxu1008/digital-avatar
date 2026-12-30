import {useState} from 'react';
import {personalityFields} from '../personality-fields';
import {downloadStudioFile} from '../studio-download';
import {avatarTransferMaxBytes,parseAvatarTransfer,type AvatarTransfer} from '../avatar-transfer.ts';
import type {AvatarCommand,AvatarFields} from '../../shared/avatar-api.ts';

const fields=[
 ['name','分身名称',60],['intro','分身简介',300],
 ...personalityFields.map(({key,label})=>[key,label,1000] as const),
] as const;
export function textOf({name,intro,identity,values,style,boundaries}:AvatarFields){
 return {name,intro,identity,values,style,boundaries};
}

export function downloadText(value:AvatarFields){
 const text=fields.map(([key,label])=>label+'\n'+value[key]).join('\n\n');
 downloadStudioFile(new Blob([text],{type:'text/plain;charset=utf-8'}),'avatar-private.txt');
}

export function AvatarText({value,change}:{value:AvatarFields;change?:(value:AvatarFields)=>void}){
 if(!change)return <dl>{fields.map(([key,label])=><div key={key}><dt>{label}</dt><dd>{value[key]||'—'}</dd></div>)}</dl>;
 return <div className="av-fields">{fields.map(([key,label,maxLength])=>{
   const props={value:value[key],maxLength,'aria-label':label,placeholder:personalityFields.find(f=>f.key===key)?.placeholder,
   onChange:(event:React.ChangeEvent<HTMLTextAreaElement|HTMLInputElement>)=>change({...value,[key]:event.target.value})};
  return <label key={key}>{label}
   {key==='name'?<input required {...props}/>:<textarea rows={3} {...props}/>}
  </label>;
 })}</div>;
}

export function TransferPreview({cancel,submit}:{cancel:()=>void;submit:(command:AvatarCommand)=>void}){
 const [data,setData]=useState<AvatarTransfer>(),[index,setIndex]=useState(0),[error,setError]=useState('');
 const [reading,setReading]=useState(false),[confirmed,setConfirmed]=useState(false);
 async function load(file?:File){
  setData(undefined);setIndex(0);setConfirmed(false);setError('');
  if(!file)return;
  setReading(true);
  try{
   if(file.size>avatarTransferMaxBytes)throw Error('分身迁移文件过大。');
   setData(parseAvatarTransfer(await file.text()));
  }catch(e){setError(e instanceof Error?e.message:'无法读取迁移文件。')}
  finally{setReading(false)}
 }
 const item=data?.items[index];
 return <>
  <h3>导入本机分身</h3>
  <p>在原工作台下载私人文本后选择文件。核对分身与当前校园账号，每次只导入所选分身。</p>
  <label>分身迁移文件<input type="file" accept=".json,application/json" disabled={reading}
   onChange={e=>void load(e.target.files?.[0])}/></label>
  {error&&<p role="alert">{error}</p>}
  {item&&<>
   <label>选择分身<select value={index} onChange={e=>{setIndex(Number(e.target.value));setConfirmed(false)}}>
    {data.items.map(({source,fields},i)=><option key={source.legacyId} value={i}>{fields.name} · {source.legacyId}</option>)}
   </select></label>
   <small>来源 {item.source.space.slice(0,12)}… · 本机编号 {item.source.legacyId}</small>
   <AvatarText value={item.fields}/>
   <p>未迁移的关联　{item.omitted.join('、')||'无登记项'}</p>
   <label className="av-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
    我确认有权将以上私人文本导入当前账号。只保存文本及来源编号，不发布、不启用关联服务。</label>
  </>}
  <div className="rt-row">
   <button disabled={!item||!confirmed} className="rt-primary" onClick={()=>item&&submit({kind:'create',
    body:{...item.fields,source:item.source,expectedRevision:0}})}>确认导入</button>
   <button onClick={cancel}>取消导入</button>
  </div>
 </>;
}
