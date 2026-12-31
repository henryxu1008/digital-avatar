import {canonicalJson} from '../../shared/canonical-json.ts';
import {createHash} from 'node:crypto';

export function digest(command:unknown){
 // Object key order is immaterial. Array order (especially options) is part of the request.
 const json=canonicalJson(command);
 return createHash('sha256').update(json).digest('hex');
}
