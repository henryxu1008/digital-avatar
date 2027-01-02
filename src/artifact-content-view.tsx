import './artifact-content-view.css';

type WrongAnswer={question:string;answer:string;correct:string;explanation:string};
type PointResult={name:string;correct:number;total:number};
function reportData(content:string){
 const lines=content.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),number=(label:string)=>{const line=lines.find(item=>item.startsWith(label+'：'));const value=Number(line?.slice(label.length+1));return Number.isFinite(value)?value:undefined};
 const answered=number('已答题目'),correct=number('正确题目'),wrongCount=number('当前错题');if(answered===undefined||correct===undefined||wrongCount===undefined)return;
 const wrongs:WrongAnswer[]=[],points:PointResult[]=[];let current:WrongAnswer|undefined,inWrong=false;
 for(const line of lines){
  const wrong=line.match(/^错题：\s*(.*)$/);if(wrong){current={question:wrong[1],answer:'',correct:'',explanation:''};wrongs.push(current);inWrong=true;continue}
  const point=line.match(/^(.+?)：\s*(\d+)\s*\/\s*(\d+)$/);if(!inWrong&&point){points.push({name:point[1],correct:Number(point[2]),total:Number(point[3])});continue}
  if(!current)continue;
  const answer=line.match(/^我的答案：\s*(.*)$/),expected=line.match(/^正确答案：\s*(.*)$/),explanation=line.match(/^解析：\s*(.*)$/);
  if(answer)current.answer=answer[1];else if(expected)current.correct=expected[1];else if(explanation)current.explanation=explanation[1];
 }
 return {answered,correct,wrongCount,points,wrongs};
}

export function ArtifactContentView({kind,content}:{kind:string;content:string}){
 const report=kind==='自测报告'?reportData(content):undefined;
 if(!report)return <div className="note-full-content">{content}</div>;
 const accuracy=report.answered?Math.round(report.correct/report.answered*100):0;
 return <section className="artifact-self-test-report" aria-label="自测报告内容">
  <header className="artifact-report-intro"><span>最近作答概况</span><b>自测表现一览</b><small>按每道题最近一次作答统计</small></header>
  <div className="artifact-report-stats">
   <article><span>已答题目</span><b>{report.answered}</b><small>道</small></article>
   <article><span>正确题目</span><b>{report.correct}</b><small>道</small></article>
   <article><span>当前错题</span><b>{report.wrongCount}</b><small>道</small></article>
   <article className="artifact-report-accuracy"><span>正确率</span><b>{accuracy}<small>%</small></b><div role="progressbar" aria-label="最近作答正确率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={accuracy}><i style={{width:accuracy+'%'}}/></div></article>
  </div>
  {!!report.points.length&&<section className="artifact-report-points"><header><div><span>知识点表现</span><small>显示各知识点最近一次作答情况</small></div></header><div className="artifact-report-point-list">{report.points.map(point=>{const rate=point.total?Math.round(point.correct/point.total*100):0;return <article key={point.name}><div><b>{point.name}</b><span>{point.correct} / {point.total} 题正确</span></div><div className="artifact-report-point-track" role="progressbar" aria-label={point.name+'正确率'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={rate}><i style={{width:rate+'%'}}/></div></article>})}</div></section>}
  {!!report.wrongs.length&&<section className="artifact-report-wrongs"><header><div><span>错题复盘</span><small>先回想作答思路，再查看参考答案与解析</small></div><b>{report.wrongs.length} 道</b></header><div className="artifact-report-wrong-list" tabIndex={0} aria-label="错题复盘列表">{report.wrongs.map((item,index)=><article key={index}><div className="artifact-report-question"><span>第 {index+1} 题</span><b>{item.question||'题目内容未记录'}</b></div><div className="artifact-report-answer-grid"><section><small>我的答案</small><p>{item.answer||'未记录'}</p></section><section><small>参考答案</small><p>{item.correct||'未记录'}</p></section></div>{item.explanation&&<div className="artifact-report-explanation"><small>解析</small><p>{item.explanation}</p></div>}</article>)}</div></section>}
  {!report.points.length&&!report.wrongs.length&&<p className="artifact-report-empty">目前还没有可展示的知识点或错题详情。</p>}
 </section>;
}
