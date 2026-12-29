import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {parse} from 'yaml';

const workflow=parse(readFileSync(new URL('../.github/workflows/pages-preview.yml',import.meta.url),'utf8'));
const {build,deploy}=workflow.jobs;
const guard=deploy.steps.find(step=>step.name.startsWith('Verify tested revision'));
const verify=deploy.steps.find(step=>step.name==='Verify public release and bundle');
// Prefer Git Bash on Windows. bash.exe on PATH may be the WSL launcher.
const bash=process.platform==='win32'
 ?resolve(execFileSync('git',['--exec-path'],{encoding:'utf8'}).trim(),'../../../bin/bash.exe')
 :'/bin/bash';
const site='https://school.example/renamed';
const expected='e'.repeat(40),previous='a'.repeat(40),newer='b'.repeat(40);

// Run the actual two shell steps without credentials or network access.
// In this fixture curl returns the scalar that jq would extract from release.json.
const fixtures=`
gh(){
 case "$2" in
  repos/team/renamed/git/ref/heads/main) echo "$CURRENT";;
  repos/team/renamed/pages) echo "$SITE";;
  "repos/team/renamed/compare/$EXPECTED_SHA...$CURRENT") echo "$ON_MAIN";;
  "repos/team/renamed/compare/$PREVIOUS...$EXPECTED_SHA") echo ahead;;
  "repos/team/renamed/compare/$EXPECTED_SHA...$EXPECTED_SHA") echo identical;;
  "repos/team/renamed/compare/$NEWER...$EXPECTED_SHA") echo behind;;
  *) return 1;;
 esac
}
curl(){
 local url="" file="/dev/stdout"
 while (($#)); do
  case "$1" in
   -o) shift; file="$1";;
   https://*) url="$1";;
  esac
  shift
 done
 echo "$url" >> requests
 case "$url" in
  "$ORIGIN/release.json?v="*) echo "$LIVE";;
  */release.json*) echo "$UPSTREAM";;
  "$ORIGIN/?v="*) echo '<script src="/renamed/assets/bundle.js"></script>';;
  "$ORIGIN/assets/bundle.js") echo '请输入学号或校园账号 请输入密码';;
  *) return 1;;
 esac > "$file"
}
jq(){ if [[ $# -eq 3 ]]; then cat "$3"; else cat; fi; }
sleep(){ :; }
`;

function run(t,step,overrides={}){
 const cwd=mkdtempSync(join(tmpdir(),'pages-guard-'));
 t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const result=spawnSync(bash,['--noprofile','--norc','-s'],{
  cwd,encoding:'utf8',timeout:15000,
  env:{SystemRoot:process.env.SystemRoot,PATH:'/usr/bin:/bin',GITHUB_REPOSITORY:'team/renamed',
   GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'2',GITHUB_OUTPUT:'output',EXPECTED_SHA:expected,
   ON_MAIN:'ahead',CURRENT:'c'.repeat(40),SITE:site,ORIGIN:site,PAGE_URL:site+'/',CHECKED_BASE:site+'/',
   PREVIOUS:previous,NEWER:newer,LIVE:previous,UPSTREAM:newer,...overrides},
  input:fixtures+step.run.replaceAll('/tmp/','./')
 });
 if(result.error)throw result.error;
 const read=name=>readFileSync(join(cwd,name),'utf8').trim();
 return {...result,read};
}

test('Pages compares the fork release even when upstream has already advanced',t=>{
 const result=run(t,guard);
 assert.equal(result.status,0,result.stderr);
 assert.equal(result.read('output'),'base='+site+'/');
 assert.equal(result.read('requests'),site+'/release.json?v=123-2');
 assert.equal(run(t,guard,{SITE:site+'/',LIVE:expected}).status,0);
});

test('a stale upstream cannot authorize replacing a newer fork release',t=>{
 const result=run(t,guard,{LIVE:newer,UPSTREAM:previous});
 assert.equal(result.status,1);
 assert.match(result.stderr,/Refusing to replace/);
});

test('Pages rejects a detached revision, missing site, non-HTTPS site and malformed live revision',t=>{
 for(const env of [{ON_MAIN:'diverged'},{SITE:''},{SITE:'http://school.example'},{LIVE:'invalid'}]){
  const result=run(t,guard,env);
  assert.equal(result.status,1,JSON.stringify(env));
 }
});

test('deployment must return the checked site and fetch the nested asset exactly once',t=>{
 assert.equal(verify.env.CHECKED_BASE,'${{ steps.'+guard.id+'.outputs.base }}');
 const other=run(t,verify,{PAGE_URL:'https://other.example/'});
 assert.equal(other.status,1);
 assert.match(other.stderr,/Deployment URL differs/);
 const ok=run(t,verify,{PAGE_URL:site,LIVE:expected});
 assert.equal(ok.status,0,ok.stderr);
 assert.deepEqual(ok.read('requests').split('\n'),[
  site+'/release.json?v='+expected,site+'/?v='+expected,site+'/assets/bundle.js'
 ]);
});

test('PR and teaching branch checks retain deep links without publishing Pages',()=>{
 assert.deepEqual(workflow.on.push.branches,['main']);
 const upload=build.steps.find(step=>step.uses?.startsWith('actions/upload-pages-artifact@'));
 assert.equal(upload.if,deploy.if);
 assert.equal(workflow.on.workflow_dispatch.inputs.confirm_preview.default,false);
 assert.match(deploy.if,/github\.event_name == 'push' && !contains\(github\.event\.head_commit\.message, '\[skip pages\]'\)/);
 assert.match(deploy.if,/github\.event_name == 'workflow_dispatch' && inputs\.confirm_preview == true/);
 assert.equal(build.if,undefined);
 assert.equal(workflow.jobs.browser.if,undefined);
 for(const step of [upload,deploy]){
  assert.match(step.if,/^github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'(?: && |$)/);
 }
 assert.ok(build.steps.some(step=>step.run?.includes('deploy/pages-entrypoints.mjs')));
});
