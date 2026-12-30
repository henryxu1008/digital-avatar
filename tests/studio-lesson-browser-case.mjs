import assert from 'node:assert/strict';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {checkStudioRecord,studioHash} from '../src/studio-record.ts';
import {courseUsageUnits,documentOutput,studioPlanInput,studioRequest,studioDigestInput} from '../shared/studio-batch.mjs';
import {me,config} from './studio-revision-cases.mjs';

// CI does not need the private paired textbooks. The two books deliberately
// use the same section label so linking by title alone cannot pass.
export async function lessonBrowserCase(){
 const files=[
  {material:'甲册.docx',sections:[{label:'检验',text:'精确率是预测为正的样本中实际为正的比例，计算式为 TP/(TP+FP)。'}]},
  {material:'乙册.docx',sections:[{label:'检验',text:'召回率反映实际正例中被发现的比例，漏检的正例会导致召回率下降。'}]}
 ];
 const source={courseId:11,canEdit:false,materials:files.map(f=>f.material),questions:[],
  model:{revision:2,entities:[],relations:[]}};
 const single={...source,studio:prepareCatalogue(source,files.slice(0,1)).data};
 source.studio=prepareCatalogue(source,files).data;
 const response={title:'分类结果的评价',objective:'根据预测目标选择合适的评价指标。',
  modules:{A:{heading:'精确率与召回率',check:'D1',question:'误报增多会如何影响精确率？',
   answer:'真正例数不变时，误报使预测正例总数变大，因此精确率下降。',
   comparison:{left:'D1',right:'D2',axis:'统计范围',common:'两种指标都关注被正确识别的正例。',
    difference:'精确率统计预测为正的样本，而召回率统计实际为正的样本。'}}},
  lessons:{
   D1:{theme:'A',passage:'A',heading:'理解精确率',explain:'精确率衡量报出的正例中有多少判断正确，误报会降低这一比例。',
    application:'若检出的真阳性数不变，误报增多会怎样？',
    derivation:{condition:'至少预测出一个正例',symbols:'TP 为真正例数，FP 为误报数',start:'预测正例共有 TP+FP 个',
     step:'只有真正例才是判对的正例，故分子为 TP',result:'精确率为 TP/(TP+FP)'}},
   D2:{theme:'A',passage:'A',heading:'召回率与漏检',explain:'召回率越低，说明漏掉的样本在所有实际正例中占比越高。',
    application:'检查筛查报告中是否有应发现却漏掉的样本。',derivation:null}
  }};
 const sample=publishedSample(source),plan=publicationPlan(me,source,sample,'教学讲解',config,undefined,'评估[分类] <结果>');
 const {id}=plan,text=JSON.stringify(response),output=documentOutput(plan,text);
 assert.ok(output?.teaching);
 const step={text,model:config.model,digest:await studioHash(studioDigestInput(studioRequest(plan,[]))),
  inputRate:config.inputRate,outputRate:config.outputRate,inputTokens:120,outputTokens:50,points:courseUsageUnits(config,120,50)/10000};
 const record=await checkStudioRecord({id,plan,digest:await studioHash(studioPlanInput(plan)),state:'completed',attempt:1,
  steps:[step],events:[],artifact:{id,output}},id,source.courseId);
 return {source,record,single};
}
