import type {Course,Store} from './identity';

/** Course IDs are class-specific even when their shared names match. */
export function courseDisplayLabel(store:Store,course:Course){
 const cls=store.classes.find(c=>c.id===course.classId);
 return [course.name,cls?cls.name+'（'+cls.id+'）':course.classId||'未分班'].join(' · ');
}

/** Same names do not imply shared authority. School groups additionally require a known term. */
export function scopedCourseGroup(c:Pick<Course,'id'|'courseGroupId'|'semester'>,school:boolean){
 if(!c.courseGroupId||school&&!c.semester?.trim())return 'course:'+c.id;
 return school?JSON.stringify([c.courseGroupId,c.semester]):c.courseGroupId;
}
