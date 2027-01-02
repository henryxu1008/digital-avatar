import {translate} from './i18n';

export function KnowledgeFileError({reason}:{reason:string}){
 return <small role="alert" className="knowledge-danger knowledge-source">{translate(reason)}</small>;
}

export function KnowledgeIllustration(){
 return <svg className="knowledge-illustration" viewBox="0 0 260 142" fill="none" aria-hidden="true">
  <defs>
   <linearGradient id="knowledge-cover" x1="66" y1="24" x2="174" y2="126" gradientUnits="userSpaceOnUse"><stop stopColor="#fff"/><stop offset="1" stopColor="#d9d5ff"/></linearGradient>
   <linearGradient id="knowledge-edge" x1="80" y1="25" x2="184" y2="130" gradientUnits="userSpaceOnUse"><stop stopColor="#a79df8"/><stop offset="1" stopColor="#6859d4"/></linearGradient>
  </defs>
  <ellipse cx="136" cy="128" rx="88" ry="9" fill="#7769ce" opacity=".12"/>
  <g transform="translate(17 5) rotate(9 130 72)"><rect x="83" y="24" width="103" height="99" rx="11" fill="#c5beff" stroke="#a39aef"/></g>
  <g transform="translate(2 4) rotate(-7 125 72)">
   <rect x="73" y="21" width="108" height="101" rx="11" fill="url(#knowledge-edge)"/>
   <rect x="69" y="17" width="108" height="101" rx="11" fill="url(#knowledge-cover)" stroke="#b2a9f1"/>
   <rect x="83" y="31" width="27" height="25" rx="6" fill="#e7e3ff"/>
   <path d="M90 38h13v11H90z M93 35h10v3 M93 41h7 M93 44h5" stroke="#7665db" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
   <path d="M84 68h71 M84 77h62 M84 86h70 M84 95h43" stroke="#a79be7" strokeWidth="3" strokeLinecap="round" opacity=".75"/>
  </g>
  <path d="M210 30v10m-5-5h10M42 71v8m-4-4h8" stroke="#8d7ce7" strokeWidth="1.5" strokeLinecap="round"/>
  <circle cx="220" cy="82" r="2.5" fill="#a396ef"/><circle cx="53" cy="29" r="2" fill="#b3a8f1"/>
 </svg>;
}

export function KnowledgeIcon({large=false}:{large?:boolean}){
 return <span className={'knowledge-symbol'+(large?' knowledge-symbol-large':'')} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
  <path d="M4 7.5 12 4l8 3.5-8 3.6-8-3.6Z M4 12l8 3.6 8-3.6 M4 16.5l8 3.5 8-3.5"/>
 </svg></span>;
}
