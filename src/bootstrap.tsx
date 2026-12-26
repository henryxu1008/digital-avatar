import {createRoot} from 'react-dom/client';

// Select the data source before loading any demo state, drafts or styles.
// A deployment configured for remote teaching cannot downgrade via the URL.
async function boot(){
 const remote=import.meta.env.VITE_TEACHING_MODE==='remote'||new URLSearchParams(location.search).get('teaching')==='remote';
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
