const sectionNames = [
 '教学目标','重点难点','重点与难点','知识结构','课堂流程','课堂导入','教学过程',
 '互动练习','课后巩固','教学评价','教学准备','总结与反思','学习目标','核心概念',
 '优先复习知识点','优先复习的知识点','建议复习顺序','知识点复习顺序','复习重点','复习顺序',
 '容易混淆的地方','易错点','自查任务','自测任务','自我检查','自我检查问题'
];

/** Normalize compact or flattened model output into readable Markdown blocks. */
export function formatTeachingResponse(value: unknown): string {
 if (typeof value !== 'string') return '';
 let text = value.trim().replace(/\r\n?/g, '\n');
 if (!text) return '';

 // Answer-bank entries often use full-width brackets as section labels instead
 // of Markdown. Promote them to real blocks so all teaching answers share the
 // same hierarchy, including content added to the answer bank later.
 text = text.replace(/^【([^】\n]{2,36})】\s*/u, (label, title: string) => {
  if (/问答库|教师发布|课程资料|资料来源|来源/u.test(title)) return `> ${title.trim()}\n\n`;
  return `## ${title.trim()}\n\n`;
 });
 text = text.replace(/([^\n])\s*【([^】\n]{2,36})】\s*/gu, (_match, before: string, title: string) => {
  if (/问答库|教师发布|课程资料|资料来源|来源/u.test(title)) return `${before}\n\n> ${title.trim()}\n\n`;
  return `${before}\n\n## ${title.trim()}\n\n`;
 });

 // Models sometimes emit Markdown headings and bullets without line breaks.
 text = text
  .replace(/\s+(#{1,6})\s+(?=[^#\s])/g, '\n\n$1 ')
  .replace(/(^|\n)\s*#\s*#?\s*(\d+[.、]\s*(?:教学目标|重点难点|重点与难点|知识结构|课堂流程|课堂导入|教学过程|互动练习|课后巩固|教学评价|教学准备|总结与反思|学习目标|核心概念))/g, '$1## $2')
  .replace(/\s+[•·]\s+/g, '\n- ')
  .replace(/\s+[-–—]\s+(?=\S)/g, '\n- ');

 // Turn inline section labels into actual headings, keeping their following text.
 const sectionPattern = sectionNames.join('|');
 const sectionLabel = new RegExp(`(^|[。；;])\\s*(${sectionPattern})\\s*[：:]`, 'gm');
 text = text.replace(sectionLabel, (_match, punctuation: string, title: string) => `${punctuation}\n\n## ${title}\n`);

 // Review advice is often returned as a numbered title followed by its
 // explanation on the same line. Promote only known review labels to headings
 // so the renderer can show the title and body as separate blocks.
 const numberedReviewHeading = new RegExp(`^[ \\t]*(\\d+[.、)）][ \\t]*)(?:\\*\\*|__)?(${sectionPattern})(?:\\*\\*|__)?(?=[ \\t]*[:：]?(?:[ \\t]+|$))[:：]?[ \\t]*(.*)$`, 'gm');
 text = text.replace(numberedReviewHeading, (_match, number: string, title: string, body: string) =>
  `## ${number}${title}${body.trim() ? `\n\n${body.trim()}` : ''}`
 );

 // Also normalize model-defined bold labels when they use a colon, even if
 // the wording is new and is not in the known review-heading list.
 const numberedBoldLabel = /^[ \t]*(\d+[.、)）][ \t]*)(?:\*\*|__)([^*\n_]{2,36})(?:\*\*|__)[ \t]*[:：][ \t]*(.*)$/gm;
 text = text.replace(numberedBoldLabel, (_match, number: string, title: string, body: string) =>
  `## ${number}${title.trim()}${body.trim() ? `\n\n${body.trim()}` : ''}`
 );

 // Split inline numbered sections only when their title is a known section name.
 const numberedSection = new RegExp(`(?<![#])\\s+(\\d+[.、)）]\\s*(?:${sectionPattern}))`, 'g');
 text = text.replace(numberedSection, '\n\n## $1');

 return text
  .split('\n')
  .map(line => line.replace(/[ \t]+$/g, ''))
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();
}
