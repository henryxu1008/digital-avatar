import type {Language} from './i18n';

const messages:Record<string,Record<Language,string>>={
 knowledgeDuplicateFiles:{zh:'已跳过 {count} 份原件相同的文件',en:'Skipped {count} files with identical original contents'},
 missingChatFiles:{zh:'有 {count} 个对话、媒体、知识库或课程附件缺少原件，仅保留记录。',en:'Original files are missing for {count} chat, media, knowledge base or course attachments. Only their records are available. '},
 personalityPublished:{zh:'关联的已发布商品（{count}）',en:'Published products ({count})'},
 personalitySelected:{zh:'本次涉及 {count} 件商品',en:'Products selected: {count}'},
 personalityServices:{zh:'{count} 件服务',en:'Services affected: {count}'},
 personalityRevision:{zh:' · 变更{status}',en:' · Change: {status}'},
 personalityChange:{zh:'人格变更 {status}',en:'Personality change: {status}'},
 graphStats:{zh:'{nodes} 个节点 · {links} 条关系',en:'Nodes: {nodes} · Links: {links}'},
 graphEditPoint:{zh:'编辑知识点 {name}',en:'Edit topic {name}'},
 graphRemovePoint:{zh:'删除知识点 {name}',en:'Delete topic {name}'},
 graphDeletePoint:{zh:'删除「{name}」及其关联的 {count} 条关系？原始资料和自测题会保留。',en:'Delete “{name}” and its {count} links? Original materials and practice questions will be kept.'},
 graphEditLink:{zh:'编辑关系 {from} → {to}',en:'Edit link {from} → {to}'},
 graphRemoveLink:{zh:'删除关系 {from} → {to}',en:'Delete link {from} → {to}'},
 graphDeleteRelation:{zh:'删除「{from}」指向「{to}」的关系？',en:'Delete the link from “{from}” to “{to}”?'},
 graphAdopt:{zh:'添加为知识点 {name}',en:'Add as topic {name}'},
 graphBankSource:{zh:'关联题库知识点「{name}」',en:'Linked question bank topic: {name}'},
 graphTermSource:{zh:'关联资料关键词「{name}」',en:'Linked keyword: {name}'},
 graphPreExample:{zh:'先学习「{from}」，再学习「{to}」。',en:'Study “{from}” before “{to}”.'},
 graphDepExample:{zh:'「{to}」依赖「{from}」。',en:'“{to}” depends on “{from}”.'},
 graphPartial:{zh:'局部视图 · {count} / {total} 个节点',en:'Local view · {count} of {total} nodes'},
 graphResults:{zh:'搜索结果（{count}）',en:'Search results ({count})'},
 graphOpen:{zh:'查看资料',en:'Open material'},
 graphQuiz:{zh:'关联 {count} 道自测题',en:'Related practice questions: {count}'},
 graphNeighbors:{zh:'直接关联（{count}）',en:'Direct links ({count})'},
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
