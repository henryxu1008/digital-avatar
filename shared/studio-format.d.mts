export const studioTextKinds:string[];
export function studioSystem(kind:string,cardCount?:number,avoidHeadings?:string[]):string;
export function studioOutputTokens(kind:string,cardCount?:number):number;
export function studioCardsIssue(raw:string,sources:{id:string;text:string}[],kind?:string,expectedCount?:number):string|null;
export function parseStudioCards(raw:string,sources:{id:string;text:string}[],kind?:string,expectedCount?:number):{heading:string;text:string;source:string;evidence:string;parent?:number|null}[]|undefined;
