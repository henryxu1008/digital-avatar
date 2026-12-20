import type {BrandIssue} from './platform-brand';

export const brandIssueText:Record<BrandIssue,[string,string]>={
 'name-required':['请填写中英文名称。','Enter both the Chinese and English names.'],
 'name-too-long':['中文名称最多 40 字，英文名称最多 80 字。','The Chinese name may contain up to 40 characters and the English name up to 80.'],
 'invalid-language':['请选择有效的默认语言。','Select a supported default language.'],
 'invalid-logo':['标志格式无效，请重新上传。','The logo is invalid. Please upload it again.']
};
export const brandText=(language:'zh'|'en',zh:string,en:string)=>language==='en'?en:zh;
export const brandFeedbackText:Record<BrandIssue|'file-type'|'image-read'|'save'|'storage'|'conflict',[string,string]>={
 ...brandIssueText,
 'file-type':['请选择不超过 2 MB 的 PNG、JPG 或 WebP 图片。','Choose a PNG, JPG or WebP image up to 2 MB.'],
 'image-read':['图片无法读取，请重新选择。','Unable to read the image. Please choose another file.'],
 save:['保存失败，请检查权限和配置。','Unable to save. Check your permissions and settings.'],
 storage:['保存失败，请检查浏览器存储或刷新后重试。','Could not save. Check browser storage or reload and try again.'],
 conflict:['配置已在其他页面更新，请重新加载。','Settings changed in another tab. Reload before saving.']
};
