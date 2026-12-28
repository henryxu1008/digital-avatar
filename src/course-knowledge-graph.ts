import {upstreamPracticeEnabled} from '../shared/upstream-questions.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {cleanMaterialAssets} from './course-file-meta.ts';
import {materialSections} from './course-materials.ts';
import {quizQuestionsForCourse,studentQuestions} from './course-quiz.ts';
import {addQuestionPoints,type GraphNode,type KnowledgeGraph} from './knowledge-graph-data.ts';
import {readKnowledgeModel} from './knowledge-model.ts';
import {projectKnowledgeModel} from './knowledge-paths.ts';

export function courseKnowledgeGraph(store:Store,user:User,courseId:number):KnowledgeGraph{
 const graph:KnowledgeGraph={nodes:[],edges:[]};
 const actor=activeUser(store,user.id);
 if(!actor||!['学生端','教师端'].includes(actor.role)||!courseIds(store,actor).includes(courseId))return graph;
 const course=store.courses.find(c=>c.id===courseId);
 if(!course)return graph;

 const id=(kind:GraphNode['kind'],...path:string[])=>JSON.stringify([courseId,kind,...path]);
 const root=id('课程');
 graph.nodes.push({id:root,kind:'课程',label:course.name,description:course.courseIntro});
 const include=(parent:string,node:GraphNode)=>{
  graph.nodes.push(node);
  graph.edges.push({source:parent,target:node.id,relation:'包含'});
  return node.id;
 };
 const assets=cleanMaterialAssets(course.materials,course.materialAssets);
 const materials=new Map<string,string>();
 const addMaterial=(parent:string,name:string)=>{
  if(materials.has(name))return;
  const node:GraphNode={id:id('资料',name),kind:'资料',label:name};
  if(assets[name]?.id)node.sourceId=name;
  materials.set(name,include(parent,node));
 };
 const {books,unassigned}=materialSections(course);
 for(const {book,chapters} of books){
  const bookId=books.length===1&&book===course.name?root:
   include(root,{id:id('教材',book),kind:'教材',label:book});
  for(const {chapter,files} of chapters){
   const repeated=files.length===1&&files[0].replace(/\.[^.]+$/,'')===chapter;
   const chapterId=repeated?bookId:include(bookId,{id:id('章节',book,chapter),kind:'章节',label:chapter});
   for(const name of files)addMaterial(chapterId,name);
  }
 }
 for(const name of unassigned)addMaterial(root,name);

 // A teacher may see the points assessed in their class even when another
 // teacher manages the shared bank. Never copy question text or answer keys.
 const questions=actor.role==='学生端'?studentQuestions(store,actor,courseId):quizQuestionsForCourse(store,courseId).filter(upstreamPracticeEnabled);
 addQuestionPoints(graph,courseId,materials,questions);
 return projectKnowledgeModel(graph,readKnowledgeModel(store,{scope:'course',user:actor,courseId}));
}
