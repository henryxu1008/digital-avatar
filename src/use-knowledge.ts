import {useMemo} from 'react';
import type {Store} from './identity.ts';
import {readResource} from './resource-reader.ts';
import {useRead} from './artifact-reader.ts';

export function useKnowledgeBody<T extends {id:string}>(store:Store,row?:T){
 return useRead(useMemo(()=>row?()=>readResource(store,row):undefined,[store,row]));
}
