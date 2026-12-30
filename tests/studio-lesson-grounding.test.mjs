import {test} from 'node:test';
import assert from 'node:assert/strict';
import capture from './fixtures/studio-lesson.json' with {type:'json'};
import {calculationIssue} from '../shared/studio-lesson-grounding.mjs';

const evidence='平方误差对把 T 恤（1）误判为短靴（10）的惩罚，会是误判为裤子（2）的 81 倍。';
const sample=capture.response.lessons.D4.derivation;
const online={
 symbols:'1表示T恤编号；2表示裤子编号；10表示短靴编号。',
 start:'计算(10−1)^2和(2−1)^2。',
 step:'(10−1)^2=81，(2−1)^2=1；再用81÷1求比，因为平方误差按差值的',
 result:'误判T恤为短靴的平方误差是误判为裤子的81倍，说明编号式回归不适合无序类别。',
};

test('两次错分的平方及倍数可由算式或文字表达',()=>{
 // The online response has an unfinished sentence. The arithmetic is
 // correct and is checked separately from sentence completeness.
 for(const d of [online,sample,
  {...online,start:'(10−1)² 和 (2−1)²。',step:'分别算得81和1，再用两个平方值相除比较惩罚倍数。'},
  {...online,start:'(10−1)²与(2−1)²。',step:'先得81和1，再相除。',result:'误判为短靴的平方误差是误判为裤子的81倍，说明编号间距会误导回归。'},
  {...online,start:'10-1=9，2-1=1。',step:'9²=81，1²=1；81÷1=81。'},
  {...online,step:'(1−10)²=81，(1−2)²=1。'},
  {...online,start:'编号差分别为9和1。',step:'两次平方误差分别为81和1。'},
  {...online,step:'(10-1)^{2}/(2-1)^{2}=81',result:'说明类别编号没有距离意义。'},
 ])assert.equal(calculationIssue(d,evidence),undefined,JSON.stringify(d));
});

test('带下标的两项平方误差保留右侧的数值等式',()=>{
 const d={symbols:'a表示短靴编号，b表示裤子编号，e表示平方误差。',start:'e₁=(10−1)²，e₂=(2−1)²。',
  step:'分别平方得81和1，再做比81÷1。',result:'81÷1=81，说明把T恤误判为短靴的惩罚是误判为裤子的81倍。'};
 assert.equal(calculationIssue(d,evidence),undefined);
 assert.equal(calculationIssue({...d,start:'e_1=(10−1)²=81，e_2=(2−1)²=1。'},evidence),undefined);
 for(const start of ['e₁=(10−1)²=1，e₂=(2−1)²。','1=(10−1)²，2=(2−1)²。'])
  assert.match(calculationIssue({...d,start},evidence),/平方误差/u);
});

test('正确倍数不能掩盖错误平方、分母、换例或仅报结论',()=>{
 for(const d of [
  {...online,start:'(10−1)²与(2−1)²。',step:'先得9和1，再相除。'},
  {...online,start:'(10−1)² 和 (2−1)²。',step:'分别算得1和81，再用两个平方值相除比较惩罚倍数。'},
  {...online,step:'(10−1)^2=9，(2−1)^2=1；再用81÷1求比。'},
  {...online,step:'(10−1)^2=81，(2−1)^2=81；再用81÷1求比。'},
  {...online,step:'(10−1)²/(2−1)²=9。'},
  {...online,step:'(10−1)²/(2−1)²=-81。'},
  {...online,step:'(2−1)²/(10−1)²=81。'},
  {...online,result:'误差是9倍。'},
  {...online,step:'5.5落在外套和凉鞋之间，说明编号不能表示顺序距离。'},
  {...online,start:'把5.5看作预测值。',step:'编号不能表示顺序距离。'},
  {...online,step:'比较两次平方误差。'},
 ])assert.match(calculationIssue(d,evidence),/平方误差/u,JSON.stringify(d));
});

test('根据证据计算非单位分母，正确的比值不能从其他算式借用',()=>{
 const source='平方误差对把2误判为8的惩罚，会是误判为4的9倍。';
 const d={start:'比较两者',step:'(8-2)²=36，(4-2)²=4，36÷4=9。',result:'两者相差9倍。'};
 assert.equal(calculationIssue(d,source),undefined);
 assert.match(calculationIssue({...d,step:'(8-2)²=36，(4-2)²=4，9÷1=9。'},source),/平方误差/u);
});
