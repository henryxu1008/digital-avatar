import type {Derivation} from './studio-lesson.mjs';
import type {StudioBatchOutput} from './studio-batch.mjs';
export function lessonClaimIssues(output:StudioBatchOutput):{topic:string;issue:string}[];
type Lesson={heading:string;explain:string;application:string;derivation?:Derivation};
export function lessonIssue(lesson:Lesson,evidence:string,passages?:string[]):string|null;
export function layeredDerivationIssue(lesson:Omit<Lesson,'derivation'>&{derivation?:Derivation|null},evidence:string):string|undefined;
export function needsDerivation(evidence:string):boolean;
export function derivationIssue(derivation:Derivation|null|undefined,evidence:string):string|null;
export function lessonFormulaConflict(content:string,evidence:string):boolean;
