import {readBuildMode} from '../server/build-profile.mjs';
import {parseExecutionConfig,parseWebConfig} from '../server/deployment-config.mjs';

const mode=process.argv[2]||'web';
const report=process.argv[3]==='--pilot-report';
try{
 const pilot=process.env.PILOT_ISOLATION==='true';
 if(process.argv.length>4||process.argv[3]&&!report&&!(mode==='web'&&process.argv[3]==='--startup'))
  throw Error('配置检查参数无效');
 if(report&&!pilot)throw Error('需要单校隔离');
 const build=mode==='web'?await readBuildMode(undefined,pilot):undefined;
 let config;
 if(mode==='web')config=parseWebConfig(process.env,build);
 else if(mode==='execution')config=parseExecutionConfig(process.env);
 else throw Error('参数应为 web 或 execution');
 if(pilot){
  const {pilotStores,verifyPilotFiles}=await import('../server/pilot-isolation.mjs');
  if(mode==='web')await pilotStores(process.env,{startup:process.argv[3]==='--startup'});
  else verifyPilotFiles(process.env,'execution');
 }
 if(report){
  const {serviceEvidence}=await import('./pilot-service.mjs');
  console.log(JSON.stringify(await serviceEvidence(mode,process.env,config,build)));
 }else console.log(mode+(pilot?' 配置和试点存储绑定检查通过':' 配置格式检查通过')+'，请继续验证 /readyz 和实际业务流程。');
}catch(error){
 console.error(report?'单校进程验收失败，请核对站点、运行授权、构建、依赖及版本。':error.message);
 process.exitCode=1;
}
