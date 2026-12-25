const sectionNames = [
 '教学目标','重点难点','重点与难点','知识结构','课堂流程','课堂导入','教学过程',
 '互动练习','课后巩固','教学评价','教学准备','总结与反思','学习目标','核心概念'
];

/** Normalize compact or flattened model output into readable Markdown blocks. */
export function formatTeachingResponse(value: unknown): string {
 if (typeof value !== 'string') return '';
 let text = value.trim().replace(/\r\n?/g, '\n');
 if (!text) return '';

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
