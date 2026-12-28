import {Bot} from 'lucide-react';
import type {Store} from './identity';
import {activeCourseAvatar} from './course-avatar-link';
import './course-avatar-badge.css';

export function CourseAvatarBadge({store,courseId}:{store:Store;courseId:number}){
 const link=activeCourseAvatar(store,courseId);
 if(!link)return null;
 const image=store.personal[link.ownerId]?.avatars.find(a=>a.id===link.avatarId)?.image;
 return <div className="course-avatar-badge" aria-label={'当前课程分身：'+link.name}>
  <span className="course-avatar-badge-icon" aria-hidden="true">{image?<img src={image} alt=""/>:<Bot size={17}/>}</span>
  <span className="course-avatar-badge-label">课程分身</span><strong>{link.name}</strong>
 </div>;
}
