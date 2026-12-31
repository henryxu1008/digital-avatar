import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

export async function localDevice(binary,env,backend){
 if(backend==='cpu')return;
 assert.ok(['vulkan','cuda'].includes(backend),'Unknown local model backend');
 const id=backend==='vulkan'?'Vulkan0':'CUDA0';
 const {stdout,stderr}=await promisify(execFile)(binary,['--list-devices'],{env,windowsHide:true,timeout:20000});
 const line=(stdout+'\n'+stderr).split(/\r?\n/).map(s=>s.trim()).find(s=>s.startsWith(id+': '));
 assert.ok(line,'Requested GPU is not available in this llama.cpp build');
 const name=line.slice(id.length+2).split(' (')[0].trim();
 assert.ok(name&&!/llvmpipe|swiftshader|lavapipe|software|basic render|virtual gpu/i.test(name),
  'Software devices cannot be used for GPU measurements');
 return {id,name};
}

// Accept only positive proof of full layer offload on the selected device.
// A successful health check alone can also come from a CPU fallback.
export function verifyOffload(log,device){
 const layers=/offloaded\s+(\d+)\s*\/\s*(\d+)\s+layers to GPU\b/i.exec(log);
 assert.ok(layers&&Number(layers[1])>0&&layers[1]===layers[2],'Missing or partial llama.cpp GPU layer offload');
 const selected=log.split(/\r?\n/).some(line=>line.includes('using device '+device.id+' ')&&line.includes(device.name));
 const buffer=log.split(/\r?\n/).some(line=>line.includes(device.id+' ')&&/model buffer size\s*=\s*[1-9]/i.test(line));
 assert.ok(selected||buffer,'No llama.cpp allocation on the selected device');
 return {...device,offloaded:Number(layers[1]),layers:Number(layers[2])};
}
