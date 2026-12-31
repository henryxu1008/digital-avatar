export const courseLists=['courses','archivedCourses','archivedDemoCourses'] as const;
export const courseFields=['materials','materialOutline','materialAssets','sharedMaterialNames'] as const;
export const settings=['notes','memorySettings','memorySessions','memoryProcessedRefs','memoryDistillTasks'] as const;
export const privateFields=[...settings,'learningNotes','publishedStudentMaterials','memories','knowledgeBases'] as const;
