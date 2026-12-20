import assert from 'node:assert/strict';
import {runDocker} from '../server/skill-execution-service.mjs';

// Explicit integration test. Requires the documented local images and Docker daemon.
const run=(backend,script,parameters={},browserImage='')=>new Promise(resolve=>runDocker({backend,script,parameters,browserImage},resolve));
const python=await run('Python',`import os, socket
assert os.getuid() == 65534
try:
    open('/etc/skill-test', 'w').close()
    raise AssertionError('root filesystem writable')
except OSError:
    pass
s = socket.socket(); s.settimeout(1)
assert s.connect_ex(('1.1.1.1', 443)) != 0
s.close()
print('python-result', input['x'] + 1)` ,{x:2});
assert.equal(python.status,'已完成',JSON.stringify(python));assert.match(python.logs.join('\n'),/python-result 3/);
const node=await run('Node.js','return input.x + 1',{x:2});
assert.equal(node.status,'已完成',JSON.stringify(node));assert.match(node.logs.join('\n'),/"result":3/);
if(process.argv.includes('--browser')){
 const browser=await run('无头浏览器',`const browser=await playwright.chromium.launch({args:['--disable-dev-shm-usage']});
 try {const page=await browser.newPage();await page.setContent('<h1>隔离测试</h1>');return await page.locator('h1').textContent()} finally {await browser.close()}`,{},'skill-browser:1');
 assert.equal(browser.status,'已完成',JSON.stringify(browser));assert.match(browser.logs.join('\n'),/隔离测试/);
}
const cancelled=await new Promise(resolve=>{const stop=runDocker({backend:'Node.js',script:'while(true){}',parameters:{}},resolve);setTimeout(stop,800)});
assert.equal(cancelled.status,'已取消',JSON.stringify(cancelled));
console.log('Docker integration passed: Python, Node.js, isolation, cancellation'+(process.argv.includes('--browser')?', browser':''));
