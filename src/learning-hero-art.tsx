import './learning-hero-art.css';

/** Decorative CSS 3D book and rotating AI core. */
export function LearningHeroArt(){
 return <div className="learning-hero-art" aria-hidden="true">
  <div className="learning-art-glow"/>
  <div className="learning-art-orbit orbit-back"/>
  <div className="learning-art-book-float"><div className="learning-art-book">
   <div className="learning-art-page page-left"><i/></div>
   <div className="learning-art-page page-right"><i/></div>
  </div></div>
  <div className="learning-art-core-float"><div className="learning-art-core">
   {['front','back','right','left','top','bottom'].map(face=><span key={face} className={'core-face core-'+face}>{face==='front'&&<i/>}</span>)}
  </div></div>
  <div className="learning-art-orbit orbit-front"/>
  <span className="learning-art-spark spark-one"/><span className="learning-art-spark spark-two"/><span className="learning-art-spark spark-three"/>
 </div>;
}
