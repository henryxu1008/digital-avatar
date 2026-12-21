import type {Course,Store} from './identity';

/** Course IDs are class-specific even when their shared names match. */
export function courseDisplayLabel(store:Store,course:Course){
 const cls=store.classes.find(c=>c.id===course.classId);
 return [course.name,cls?cls.name+'（'+cls.id+'）':course.classId||'未分班'].join(' · ');
}
