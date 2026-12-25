import './learning-hero-art.css';

/** Open book with a rotating knowledge orbit. */
export function LearningHeroArt(){
 const lines=<svg viewBox="0 0 68 96" fill="none" aria-hidden="true">
  <path d="M12 17h28M12 25h43M12 34h43M12 43h36M12 52h43M12 61h43M12 70h30" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
 </svg>;
 return <div className="learning-hero-art" aria-hidden="true">
  <div className="knowledge-art-halo"/>
  <div className="knowledge-art-scene">
   <div className="knowledge-art-orbit"/>
   <div className="knowledge-art-book">
    <div className="knowledge-art-page knowledge-page-left"><div>{lines}</div></div>
    <div className="knowledge-art-page knowledge-page-right"><div>{lines}</div></div>
   </div>
   <div className="knowledge-art-satellites"><span className="knowledge-art-node node-one"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3l2.1 6.9L21 12l-6.9 2.1L12 21l-2.1-6.9L3 12l6.9-2.1L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg></span>
   <span className="knowledge-art-node node-two"><svg viewBox="0 0 24 24" fill="none"><circle cx="6" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.8"/><circle cx="17" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.8"/><circle cx="17" cy="18" r="2.5" stroke="currentColor" strokeWidth="1.8"/><path d="m8 11 7-4m-7 6 7 4" stroke="currentColor" strokeWidth="1.8"/></svg></span>
   <span className="knowledge-art-dot"/></div>
  </div>
 </div>;
}

