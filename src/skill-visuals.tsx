import {useId} from 'react';

export function SkillIllustration(){
 const id=useId().replace(/:/g,'');
 return <svg className="skill-library-illustration" viewBox="0 0 260 142" fill="none" aria-hidden="true">
  <defs>
   <linearGradient id={id+'cover'} x1="66" y1="24" x2="174" y2="126" gradientUnits="userSpaceOnUse"><stop stopColor="#fff"/><stop offset="1" stopColor="#d9d5ff"/></linearGradient>
   <linearGradient id={id+'edge'} x1="80" y1="25" x2="184" y2="130" gradientUnits="userSpaceOnUse"><stop stopColor="#a79df8"/><stop offset="1" stopColor="#6859d4"/></linearGradient>
  </defs>
  <ellipse cx="136" cy="128" rx="88" ry="9" fill="#7769ce" opacity=".12"/>
  <g transform="translate(17 5) rotate(9 130 72)"><rect x="83" y="24" width="103" height="99" rx="12" fill="#c5beff" stroke="#a39aef"/></g>
  <g transform="translate(2 4) rotate(-7 125 72)">
   <rect x="73" y="21" width="108" height="101" rx="12" fill={'url(#'+id+'edge)'}/>
   <rect x="69" y="17" width="108" height="101" rx="12" fill={'url(#'+id+'cover)'} stroke="#b2a9f1"/>
   <rect x="82" y="30" width="31" height="29" rx="8" fill="#e7e3ff"/>
   <path d="m88 40 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4m-18 5 9 4 9-4" stroke="#7665db" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
   <path d="m145 31-8 13h8l-4 11 15-17h-9l4-7" fill="#9283ec" stroke="#7969db" strokeWidth="1.2" strokeLinejoin="round"/>
   <path d="M84 70h71 M84 80h62 M84 90h70 M84 100h43" stroke="#a79be7" strokeWidth="3" strokeLinecap="round" opacity=".75"/>
  </g>
  <path d="M210 30v10m-5-5h10M42 71v8m-4-4h8" stroke="#8d7ce7" strokeWidth="1.5" strokeLinecap="round"/>
  <circle cx="220" cy="82" r="2.5" fill="#a396ef"/><circle cx="53" cy="29" r="2" fill="#b3a8f1"/>
 </svg>;
}
