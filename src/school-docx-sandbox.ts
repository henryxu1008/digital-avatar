/// <reference types="vite/client" />
// These pinned UMD distributions are compiled into a lazy local Vite chunk.
// No renderer code or document is fetched from an external service.
import zip from '../node_modules/jszip/dist/jszip.min.js?raw';
import renderer from '../node_modules/docx-preview/dist/docx-preview.min.js?raw';
import runtime from './school-docx-sandbox-runtime.js?raw';

export function docxSandbox(){
 const nonce=crypto.randomUUID().replaceAll('-','');
 const script=(v:string)=>'<script nonce="'+nonce+'">'+v.replace(/<\/script/gi,'<\\/script')+'\n</script>';
 return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-'+nonce+'\'; style-src \'unsafe-inline\'; img-src data:; font-src \'none\'; connect-src \'none\'; object-src \'none\'; frame-src \'none\'; form-action \'none\'; base-uri \'none\'"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;background:#eee;font-family:sans-serif}#paper{width:max-content;min-width:100%}.docx-wrapper{padding:8px!important}</style></head><body><main id="paper"></main>'+script(zip)+script(renderer)+script(runtime)+'</body></html>';
}

