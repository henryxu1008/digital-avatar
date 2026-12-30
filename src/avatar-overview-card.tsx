import {productReference} from './directory-state.ts';
import type {Avatar,Store,User} from './identity';
import {avatarVisibilityLabel,mountedKnowledge} from './personal-avatar';
import {skillsFor} from './student-skills';
import {avatarBlocked} from './avatar-moderation';
import {avatarServices} from './avatar-service-review';
import {trainingPublishIssue} from './training-commerce';

export function AvatarOverviewCard({avatar,primary,store,user,onTest,onConfig,onReview}:{avatar:Avatar;primary:boolean;store:Store;user:User;onTest:()=>void;onConfig:()=>void;onReview:()=>void}){
 const skills=skillsFor(store,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id));
 const bases=mountedKnowledge(store,user,avatar.id),services=avatarServices(store,user,avatar.id);
 const count=(status:string)=>productReference(store,'avatar-status',user.id,avatar.id,status)??services.filter(p=>p.status===status).length;
 const published=avatar.school?count('已发布'):productReference(store,'avatar-status',user.id,avatar.id,'已发布')??services.filter(p=>p.status==='已发布'&&!trainingPublishIssue(store,user,p,true)).length;
 const paused=avatar.school?0:services.filter(p=>p.status==='已发布'&&!!trainingPublishIssue(store,user,p,true)).length;
 const pending=count('待审核'),returned=count('审核未通过'),drafts=count('草稿');
 const hasServices=!!(services.length||published||pending||returned||drafts||count('已下架'));
 const blocked=avatarBlocked(store,user.id,avatar.id);
 const status=blocked?'限制对外发布':pending?'审核中 '+pending+' 项':returned?'审核未通过 '+returned+' 项':drafts?'草稿 '+drafts+' 项':paused?'暂停使用 '+paused+' 项':published?'已发布':count('已下架')?'已下架':'未提交';
 return <article className="personal-avatar-card avatar-overview-card">
  <div className="personal-avatar-card-head">
   <div className="personal-avatar-face">{avatar.image?<img src={avatar.image} alt={avatar.name+'头像'}/>:<span>{avatar.name.trim().slice(0,1)||'AI'}</span>}</div>
   <div className="avatar-card-identity"><h3 title={avatar.name}>{avatar.name}</h3><div className="avatar-card-meta">{primary&&<span className="avatar-main-label">主分身</span>}<small>{avatarVisibilityLabel(avatar.visibility)}</small></div></div>
  </div>
  <p className="avatar-card-intro">{avatar.intro||'暂无简介，可在配置中补充。'}</p>
  <div className="avatar-overview-facts">
   <div><small>挂载技能</small><strong>{skills.length} 个</strong></div>
   <div><small>知识库</small><strong>{bases.length} 个</strong></div>
   <div><small>公开服务</small><strong>{published} 个</strong></div>
  </div>
  <div className="avatar-overview-status"><span>服务状态</span><b className={status==='已发布'?'published':''}>{status}</b></div>
  <div className="avatar-card-actions">
   <button className="primary" onClick={onTest}>对话测试</button>
   <button onClick={onConfig}>配置</button>
   <button onClick={onReview} disabled={blocked&&!hasServices}>{hasServices?'服务与审核':'提交审核'}</button>
  </div>
 </article>;
}
