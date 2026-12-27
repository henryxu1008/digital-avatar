import {createRoot} from 'react-dom/client';
import {relativePath} from './app-paths.ts';
import {browser} from './browser-history.ts';

// Select the data source before loading any demo state, drafts or styles.
// A deployment configured for remote teaching cannot downgrade via the URL.
async function boot(){
 const {pathname,search}=browser.location;
 const path=relativePath(pathname);
 const remote=import.meta.env.VITE_TEACHING_MODE==='remote'||new URLSearchParams(search).get('teaching')==='remote'||
  path==='/teaching'||path?.startsWith('/teaching/');
 if(!remote){await import('./main');return}
 const root=createRoot(document.getElementById('root')!);
 try{
  const {default:RemoteTeaching}=await import('./remote-teaching/App');
  root.render(<RemoteTeaching/>);
 }catch{
  root.render(<main role="alert">教学页面加载失败，请检查连接后刷新。</main>);
 }
}
void boot();
