import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate';
import {DOMParser} from '@xmldom/xmldom';
globalThis.DOMParser=DOMParser;
import {checkDocxLayoutPackage} from '../src/school-docx-package.ts';
import {wordLesson} from './course-original-fixtures.mjs';

test('Word-compatible layout admits a real Word package with inline raster media',()=>{
 assert.doesNotThrow(()=>checkDocxLayoutPackage(wordLesson()));
 const paths=unzipSync(wordLesson());paths['drawings/capture.png']=paths['word/media/red.png'];delete paths['word/media/red.png'];
 paths['word/_rels/document.xml.rels']=strToU8(strFromU8(paths['word/_rels/document.xml.rels']).replace('media/red.png','../drawings/capture.png'));
 assert.doesNotThrow(()=>checkDocxLayoutPackage(zipSync(paths)));
 const ordinary=paths['drawings/capture.png'];paths['drawings/capture.png']=ordinary.slice();new DataView(paths['drawings/capture.png'].buffer).setUint32(16,25000000);
 assert.throws(()=>checkDocxLayoutPackage(zipSync(paths)));paths['drawings/capture.png']=ordinary;
 paths['[Content_Types].xml']=strToU8(strFromU8(paths['[Content_Types].xml']).replace('image/png','image/jpeg'));
 assert.throws(()=>checkDocxLayoutPackage(zipSync(paths)));
 for(const path of ['word/fontTable.xml','/word/no-such-part.xml']){
  const fixture=unzipSync(wordLesson());fixture['[Content_Types].xml']=strToU8(strFromU8(fixture['[Content_Types].xml']).replace('/word/fontTable.xml',path));
  assert.throws(()=>checkDocxLayoutPackage(zipSync(fixture)));
 }
});
test('optional layout refuses incomplete, unsupported or oversized material without touching the original',()=>{
 const original=unzipSync(wordLesson());
 for(const [name,value] of [['word/media/vector.emf',new Uint8Array(4)],['word/embeddings/sheet.xlsx',new Uint8Array(1)],['word/fonts/x.odttf',new Uint8Array(1)],['word/media/strange.jpg',strToU8('not an image')]]){
  assert.throws(()=>checkDocxLayoutPackage(zipSync({...original,[name]:value})));
 }
 const huge=original['word/media/red.png'].slice();new DataView(huge.buffer).setUint32(16,25000000);
 assert.throws(()=>checkDocxLayoutPackage(zipSync({...original,'word/media/red.png':huge})));
 assert.throws(()=>checkDocxLayoutPackage(zipSync({'word/document.xml':strToU8('incomplete')})));
 assert.throws(()=>checkDocxLayoutPackage(new Uint8Array(12*1024*1024+1)));
 assert.doesNotThrow(()=>checkDocxLayoutPackage(wordLesson()));
});
