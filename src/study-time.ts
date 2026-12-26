import {validTeachingDate} from './course-lifecycle.ts';

// Date.parse alone accepts bare numbers and normalizes impossible dates.
export function studyTime(value?:string){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value)||!validTeachingDate(value.slice(0,10)))return NaN;
 return Date.parse(value);
}
