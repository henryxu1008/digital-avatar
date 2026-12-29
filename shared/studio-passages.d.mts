export function plain(text:string):string;
export function lines(text:string):string[]|undefined;
export function options(chapter:{id:string;sources:{id:string;text:string}[]},sentences:Intl.Segmenter,
 include?:(row:{source:string;evidence:string})=>boolean):{source:string;ref:string;evidence:string}[];
