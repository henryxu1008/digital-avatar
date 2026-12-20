import {createPortal} from 'react-dom';
import {CourseDocumentPreview} from './course-document-ui';
import type {Course} from './identity';
import type {MaterialAsset} from './course-file-meta';

export function TeacherSourcePreview({asset,content,name,courseName,onClose}:{asset?:MaterialAsset;content?:string;name:string;courseName:string;onClose:()=>void}){
 if(asset){
  const course:Course={id:0,name:courseName,classId:'',teacher:'',welcome:'',thinking:false,search:false,materials:[name],materialAssets:{[name]:asset}};
  return createPortal(<CourseDocumentPreview course={course} name={name} onClose={onClose} fitToWidth/>,document.body);
 }
 const text=content||'';
 return <div className="teacher-inline-preview" aria-live="polite">
  {text?<><p>{text.slice(0,3000)}</p>{text.length>3000&&<small>预览前 3000 字，导入后可在资料详情查看解析分段。</small>}</>:<p>暂无可预览文本。</p>}
 </div>;
}
