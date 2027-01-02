import {useEffect,useRef,useState} from 'react';
import {schoolSession} from './school-session';
import {configureSchoolDictation} from './school-dictation';
import {attachmentIssue} from './chat-attachments';

type Recognition={processLocally?:boolean;lang:string;interimResults:boolean;onresult:((e:{resultIndex?:number;results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null;onerror:((e:{error:string})=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void;abort:()=>void};
type SpeechWindow=Window&{SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
export function ComposerTools({onInsert,onFile,attachmentLimitMB,disabled=false,onListeningChange,compact=false,accept,helpText,attachmentDisabled=false}:{onInsert:(text:string)=>boolean;onFile:(file:File)=>void;attachmentLimitMB:number;disabled?:boolean;compact?:boolean;onListeningChange?:(listening:boolean)=>void;accept?:string;helpText?:string;attachmentDisabled?:boolean}){
 const file=useRef<HTMLInputElement>(null),recognition=useRef<Recognition|null>(null),insert=useRef(onInsert);
 insert.current=onInsert;
 const [listening,setListening]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>()=>{const r=recognition.current;recognition.current=null;r?.abort()},[]);
 useEffect(()=>{onListeningChange?.(listening);return()=>onListeningChange?.(false)},[listening,onListeningChange]);
 useEffect(()=>{
  if(disabled&&recognition.current){const r=recognition.current;recognition.current=null;r.abort();setListening(false);setNotice('语音输入已停止。')}
 },[disabled]);
 function voice(){
  if(listening){recognition.current?.stop();return}
  const Speech=(window as SpeechWindow).SpeechRecognition||(window as SpeechWindow).webkitSpeechRecognition;
  if(!Speech){setNotice('当前浏览器不支持语音转文字，请使用支持语音识别的浏览器或手动输入。');return}
  let r:Recognition;
  try{r=new Speech()}catch{setNotice('无法使用语音识别，请手动输入。');return}
  // A school microphone must not silently use the browser vendor's cloud.
  if(schoolSession&&!configureSchoolDictation(r)){setNotice('此浏览器没有可用的设备端语音识别。校园模式不会将录音发送至浏览器在线服务，请手动输入。');return}
  if(!window.confirm(schoolSession?'只在本设备上将语音转为草稿。是否开启麦克风？':'语音识别可能由浏览器的在线服务处理。是否开启麦克风？'))return;
  recognition.current=r;r.lang='zh-CN';r.interimResults=false;
  let consumed=0;
  r.onresult=e=>{if(recognition.current!==r)return;let value='';for(let i=Math.max(consumed,e.resultIndex||0);i<e.results.length;i++)value+=e.results[i][0].transcript;consumed=e.results.length;if(!value)return;setNotice(insert.current(value)?'已转为文字，请检查后发送。':'消息超过 2000 字，请缩短后重试。')};
  r.onerror=e=>{if(recognition.current!==r)return;setNotice(schoolSession&&e.error==='language-not-supported'?'此设备未安装中文识别语言包，请手动输入。':e.error==='not-allowed'||e.error==='service-not-allowed'?'麦克风权限未开启，请在浏览器设置中授权。':e.error==='no-speech'?'未识别到语音，请重试。':e.error==='audio-capture'?'未找到可用麦克风。':e.error==='network'?'语音服务网络连接失败，请稍后重试。':e.error==='aborted'?'语音输入已停止。':'语音识别失败，请检查麦克风权限或网络。');setListening(false)};
  r.onend=()=>{if(recognition.current!==r)return;setListening(false);recognition.current=null;setNotice(old=>old==='正在聆听，点击停止结束。'?'语音输入已停止。':old)};
  try{setListening(true);setNotice('正在聆听，点击停止结束。');r.start()}catch{recognition.current=null;setNotice('无法启动麦克风。');setListening(false)}
 }
 return <div className={"composer-tools"+(compact?" composer-tools-compact":"")}><button type="button" disabled={disabled} onClick={voice} aria-pressed={listening}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8"/></svg>{listening?'停止语音':'语音输入'}</button>
 <button type="button" disabled={disabled||attachmentDisabled} onClick={()=>file.current?.click()}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m9 12 6-6a4 4 0 0 1 6 6l-8 8a6 6 0 0 1-8-8l8-8m-5 10 7-7"/></svg>上传文件</button>
 <input ref={file} type="file" disabled={attachmentDisabled||disabled} accept={accept||".png,.jpg,.jpeg,.gif,.webp,.bmp,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.zip,.rar,.7z,.mp3,.wav,.m4a,.mp4,.mov"} hidden onChange={e=>{const f=e.target.files?.[0];if(f&&!attachmentDisabled&&!disabled){const issue=attachmentIssue(f,attachmentLimitMB);if(issue)setNotice(issue);else{setNotice('');onFile(f)}}e.target.value=''}}/>
 {compact?<details className="composer-help"><summary aria-label="输入工具说明">使用说明</summary><small>{!attachmentDisabled&&<>单个文件不超过 {attachmentLimitMB} MB。附件保存在当前浏览器。</>}{helpText||'课程对话可匹配文档文本，其他服务暂不读取正文。'}{schoolSession?'校园语音输入仅使用设备端识别，结果只填入草稿。':'语音识别可能使用浏览器在线服务。'}</small></details>:<small>{!attachmentDisabled&&<>单个文件不超过 {attachmentLimitMB} MB。附件保存在当前浏览器。</>}{helpText||'课程对话可匹配文档文本，其他服务暂不读取正文。'}</small>}
 {notice&&<small role="status">{notice}</small>}</div>;
}
