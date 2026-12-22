export function ExperimentTextSection({title,text}:{title:string;text?:string}){
 return <section className="experiment-text-section">
  <h3>{title}</h3><div>{text||'暂无内容'}</div>
 </section>;
}
