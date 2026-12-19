import type {ReactNode} from 'react';
import './visitor-auth-layout.css';

export function VisitorAuthLayout({children}:{children:ReactNode}){
 return <div className="visitor-auth-layout">
  <section className="visitor-auth-intro">
   <div className="visitor-auth-intro-copy"><span className="visitor-auth-eyebrow">数字分身 · 访客工作空间</span>
    <h1>探索 AI 学习伙伴</h1><p>浏览公开分身与智能体，开启对话，随时查看服务记录与学习作品。</p>
   </div>
   <div className="visitor-orbit-scene" aria-hidden="true"><div className="visitor-orbit-ring ring-one"/><div className="visitor-orbit-ring ring-two"/>
    <div className="visitor-orbit-cube">{['front','back','right','left','top','bottom'].map(side=><div key={side} className={'visitor-cube-face '+side}>◈</div>)}</div>
   </div>
  </section>
  <div className="visitor-auth-form-side">{children}</div>
 </div>;
}
