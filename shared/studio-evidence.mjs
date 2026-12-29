import BigNumber from 'bignumber.js';

// Compare explicit measurements only. Section numbers, slide numbers and
// calculated examples need not be literal substrings of a quotation.
const units=new Map();
function register(kind,factor,...names){
 for(const name of names)units.set(name,{kind,factor});
}
register('学时',1,'学时','课时');
register('学分',1,'学分');
// Bind the classifier to its noun. A bare 条 could instead count rules,
// examples or a numbered section in the surrounding course text.
register('记录数',1,'条记录','条数据');
register('温度',1,'度','°','°C','摄氏度');
register('比例',1,'%');
register('比例','0.1','‰');
register('百分点',1,'个百分点');
register('人民币',1,'元','人民币','元人民币','¥');
register('美元',1,'美元','美金','$');
register('时间',3600,'小时','h');
register('时间',60,'分钟','min');
register('时间',1,'秒','s');
register('质量',1000,'千克','公斤','kg');
register('质量',1,'克','g');
register('质量','0.001','毫克','mg');
register('长度',1000,'公里','千米','km');
register('长度',1,'米','m');
register('长度','0.01','厘米','cm');
register('长度','0.001','毫米','mm');
const names=[...units.keys()].filter(name=>name!=='$'&&name!=='¥').sort((a,b)=>b.length-a.length).join('|');
const suffix=new RegExp('^ *(千|万|亿)? *('+names+')(?![a-zA-Z])','u');
const prefix=/(人民币|美元|¥|\$) *$/u;
const magnitude={千:1000,万:10000,亿:100000000};

function facts(value){
 const text=value.normalize('NFKC').replace(/−/gu,'-').replace(/° *[cC]/gu,'°C');
 const result=[];
 for(const match of text.matchAll(/(?<![\d.A-Za-z])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gu)){
  const before=text.slice(Math.max(0,match.index-48),match.index).split('\n').at(-1);
  const after=text.slice(match.index+match[0].length);
  const currency=before.match(prefix);
  const left=before.slice(0,currency?.index).trimEnd();
  const tail=after.match(suffix);
  if(!tail&&!currency)continue;
  // A point inside a range or an example above a lower bound can be valid.
  // Do not compare either endpoint as if it were the sole stated value.
  if(/(?:第|约|约为|至少|至多|超过|以上|不低于|不超过|不到|低于|高于|[<>≤≥~]|\d *[\p{L}%‰°]{0,5} *[-–—至到])$/u.test(left)||
   /^[+-]/u.test(match[0])&&/\d *[\p{L}%‰°]{0,5}$/u.test(left)||
   /^ *(?:[-–—~至到/]|以上|以下|左右)/u.test(after.slice(tail?.[0].length??0)))continue;
  const unit=units.get(tail?.[2]??currency[1]);
  const scale=tail?.[1]??(currency?after.trimStart()[0]:undefined);
  const amount=new BigNumber(match[0].replaceAll(',','')).times(magnitude[scale]??1).times(unit.factor);
  const label=left.replace(/(?:合计|总共|共有|[共为是达计:\s])+$/u,'').match(/\p{L}{1,16}$/u)?.[0]??'';
  result.push({kind:unit.kind,amount,label});
 }
 return result;
}

// This flags a disagreement about the same quantity, not a missing fact.
// If several metrics share a unit, only compare the explicitly named one.
export function studioEvidenceConflict(content,evidence){
 if(typeof content!=='string'||typeof evidence!=='string')return false;
 const reference=facts(evidence);
 return facts(content).some(claim=>{
  const named=reference.filter(f=>claim.label&&f.label&&(f.label===claim.label||
   Math.min(claim.label.length,f.label.length)>=2&&(f.label.endsWith(claim.label)||claim.label.endsWith(f.label))));
  const same=reference.filter(f=>claim.kind===f.kind);
  const candidates=named.length?named:same;
  if(candidates.length!==1)return false;
  const fact=candidates[0];
  if(!named.length&&claim.label&&fact.label)return false;
  // “课程共 64 学时，4 学分” supports “课程为 4 学分”. Distinct
  // measurements can coexist; only flag a direct change of the unit.
  if(claim.kind!==fact.kind)return !same.length&&claim.amount.eq(fact.amount);
  return !claim.amount.eq(fact.amount);
 });
}
