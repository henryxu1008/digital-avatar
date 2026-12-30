import {createRoot} from 'react-dom/client';
import './browser-history.ts';
import {mode} from './teaching-mode.ts';
import {marketEnabled,marketRoute} from './service-market-route';

// Select the data source before loading any demo state, drafts or styles.
// A deployment configured for remote teaching cannot downgrade via the URL.
async function boot(){
 const market=marketRoute(location);
 if(market.enabled){
  const root=createRoot(document.getElementById('root')!);
  if(!marketEnabled||market.expired){
   root.render(<main role="alert">此分享已失效，请联系发布者获取新链接。</main>);
   return;
  }
  try{
   const {default:ServiceMarket}=await import('./service-market');
   root.render(<ServiceMarket standalone share={market.share}/>);
  }catch{
   root.render(<main role="alert">服务市场加载失败，请检查连接后刷新。</main>);
  }
  return;
 }
 if(mode==='demo'){await import('./main');return}
 const root=createRoot(document.getElementById('root')!);
 try{
  const {default:RemoteTeaching}=await import('./remote-teaching/App');
  root.render(<RemoteTeaching/>);
 }catch{
  root.render(<main role="alert">教学页面加载失败，请检查连接后刷新。</main>);
 }
}
void boot();
