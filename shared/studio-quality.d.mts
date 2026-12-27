import type {StudioSource,StudioCard,StudioQuestion} from './studio-batch.mjs';
export type StudioIssue='equivalent-options'|'ambiguous-value'|'missing-total'|'case-scope'|'option-category'|'missing-condition'|'overstatement'|'topic-overlap';
export type StudioCheck={issues:StudioIssue[];relatedStep?:number};
type Item=StudioQuestion|StudioCard;
type Source=Pick<StudioSource,'material'|'text'>;
export function screenStudioItem(item:Item,previous?:Item[],sources?:Source[]):StudioCheck;
export function screenStudioBatch(items:Item[],sources:Source[]):StudioCheck[];
