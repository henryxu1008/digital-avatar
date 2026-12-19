import {useEffect,useRef,useState} from 'react';
import {attachmentIssue} from './chat-attachments';

type Recognition={lang:string;interimResults:boolean;onresult:((e:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null;onerror:((e:{error:string})=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void;abort:()=>void};
type SpeechWindow=Window&{SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
export function ComposerTools({onInsert,onFile,disabled=false}:{onInsert:(text:string)=>boolean;onFile:(file:File)=>void;disabled?:boolean}){
 const file=useRef<HTMLInputElement>(null),recognition=useRef<Recognition|null>(null),insert=useRef(onInsert);
 insert.current=onInsert;
 const [listening,setListening]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>()=>{recognition.current?.abort()},[]);
 useEffect(()=>{
  if(disabled&&recognition.current){recognition.current.abort();recognition.current=null;setListening(false);setNotice('语音输入已停止。')}
 },[disabled]);
 function voice(){
  if(listening){recognition.current?.stop();return}
  const Speech=(window as SpeechWindow).SpeechRecognition||(window as SpeechWindow).webkitSpeechRecognition;
  if(!Speech){setNotice('当前浏览器不支持语音转文字，请使用支持语音识别的浏览器或手动输入。');return}
  if(!window.confirm('语音识别可能由浏览器的在线服务处理。是否开启麦克风？'))return;
  const r=new Speech();recognition.current=r;r.lang='zh-CN';r.interimResults=false;
  r.onresult=e=>{let value='';for(let i=0;i<e.results.length;i++)value+=e.results[i][0].transcript;setNotice(insert.current(value)?'已转为文字，请检查后发送。':'消息超过 2000 字，请缩短后重试。')};
  r.onerror=()=>{setNotice('语音识别失败，请检查麦克风权限或网络。');setListening(false)};
  r.onend=()=>{setListening(false);recognition.current=null};
  try{setListening(true);setNotice('正在聆听，点击停止结束。');r.start()}catch{setNotice('无法启动麦克风。');setListening(false)}
 }
 return <div className="composer-tools"><button type="button" disabled={disabled} onClick={voice} aria-pressed={listening}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8"/></svg>{listening?'停止语音':'语音输入'}</button>
 <button type="button" disabled={disabled} onClick={()=>file.current?.click()}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m9 12 6-6a4 4 0 0 1 6 6l-8 8a6 6 0 0 1-8-8l8-8m-5 10 7-7"/></svg>上传文件</button>
 <input ref={file} type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.bmp,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.zip,.rar,.7z,.mp3,.wav,.m4a,.mp4,.mov" hidden onChange={e=>{const f=e.target.files?.[0];if(f){const issue=attachmentIssue(f);if(issue)setNotice(issue);else{setNotice('');onFile(f)}}e.target.value=''}}/>
 <small>单个文件不超过 10 MB。附件保存在当前浏览器。课程对话可匹配文档文本，其他商品暂不读取正文。</small>
 {notice&&<small role="status">{notice}</small>}</div>;
}
