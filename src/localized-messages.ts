import type {Language} from './i18n';

const messages:Record<string,Record<Language,string>>={
 routingMediaRate:{zh:'{rate} 积分 / {unit}',en:'{rate} credits / {unit}'},
 routingAdded:{zh:'已添加 {count} 人，保存配置后生效。',en:'Added {count} users. Save the configuration to apply.'},
 routingRemoved:{zh:'已移除 {count} 人，保存配置后生效。',en:'Removed {count} users. Save the configuration to apply.'},
 routingAutomatic:{zh:'全自动匹配：{group}',en:'Automatic match: {group}'},
 routingSmart:{zh:'智能匹配：{group}',en:'Intelligent match: {group}'},
 routingBackups:{zh:'候选备用：{names}',en:'Backup candidates: {names}'},
 routingDefaultWarning:{zh:'更改默认模型可能影响 {count} 门在部分场景使用默认模型的课程。确定保存？',en:'Changing the default model may affect {count} courses that use it in some scenarios. Save?'},
 routingSensitiveWarning:{zh:'有 {count} 门敏感课程尚未在所有场景使用本地模型。相关调用将被拒绝。',en:'{count} sensitive courses lack local models in some scenarios. Related calls will be rejected.'},
 routingCandidateCount:{zh:'符合条件 {count} 个模型',en:'{count} eligible models'},
 routingBackupCount:{zh:'另有 {count} 个备用模型',en:'{count} backup models'},
 routingBackupIndex:{zh:'备用 {index}',en:'Backup {index}'}
};

export function formatLocalized(language:Language,key:string,values:Record<string,string|number>){
 const template=messages[key]?.[language];
 if(!template)throw new Error('Unknown message: '+key);
 return template.replace(/\{(\w+)\}/g,(_,name:string)=>String(values[name]??''));
}
