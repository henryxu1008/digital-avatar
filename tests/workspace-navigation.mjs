import {pagePath} from '../src/semantic-paths.ts';

// Exercise the legacy in-tab transition. Opening /#/... from a semantic
// path would reload the document and discard transient workspace state.
export async function switchWorkspacePage(page,origin,role,title){
 const path=pagePath(role,title);
 const hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(title);
 await page.evaluate(hash=>{location.hash=hash},hash);
 await page.waitForURL(origin+path);
}
