import {readPersistedStore} from './persisted-store.mjs';
import {waitForProject} from './project-ready.mjs';
export async function seedPublishedProduct(page){
 await waitForProject(page);
 await page.evaluate(async stored=>{
  const i=await import('/src/identity.ts'),a=await import('/src/platform-agents.ts');
  let s=stored||i.seedStore();
  if(!s.models.length)s.models=i.seedStore().models;
  const model=s.models.find(m=>m.enabled);model.name='test-model';model.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};model.pointRates={inputRate:'1',outputRate:'2'};
  s=a.savePlatformProductWithAgent(s,i.activeUser(s,'A001'),[],{agentId:'',name:'测试学习商品',description:'学习问答服务',category:'经济学与管理学',inputRate:'1',outputRate:'2'},{name:'测试学习助手',intro:'学习问答',prompt:'解释学习问题',modelId:s.models.find(m=>m.enabled).id,knowledge:'',skillIds:[],welcome:'你好'},true);
  if(!s.platformServices?.some(x=>x.name==='测试学习商品'&&x.published))throw Error('Product fixture failed');
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 },await readPersistedStore(page));
 await page.reload();await waitForProject(page);
}
