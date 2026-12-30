import type {ConsultationInput} from '../src/consultation.ts';
export function validateConsultation(input:ConsultationInput):string{
 if(!input.consent)return '请先确认联系方式的使用授权。';
 if(input.name.trim().length>40)return '称呼不得超过40个字。';
 const contact=input.contact.trim();
 if(!contact)return '请填写联系方式。';
 if(input.contactType==='手机号'&&!/^1990000\d{4}$/.test(contact))return '当前仅支持1990000开头的11位测试号码，请勿填写真实手机号。';
 if(input.contactType==='电子邮箱'&&!/^[a-z0-9._%+-]+@example\.(com|org|net)$/i.test(contact))return '请使用 example.com、example.org 或 example.net 测试邮箱。';
 if(input.contactType==='微信'&&!/^test_[a-z0-9_-]{1,30}$/i.test(contact))return '请使用 test_ 开头的测试微信号。';
 if(!['手机号','微信','电子邮箱'].includes(input.contactType))return '请选择联系方式类型。';
 if(!input.need.trim()||input.need.trim().length>1000)return '请填写咨询需求，最多1000字。';
 if(!input.requestId)return '请求无效，请重新打开表单。';
 return '';
}
