// Count UTF-16 code units consistently with the editor and saved strings.
export const teachingQuestionLimit=mode=>mode==='实验验收'?48000:mode==='批阅'?12000:2000;

export function teachingQuestionTooLong(mode,question){
 return question.length>teachingQuestionLimit(mode);
}
