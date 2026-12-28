// Run "npm run test:teaching-history -- <ref>" in a full clone with Git
// supporting merge-tree --merge-base. CI source archives lack the two histories.
// Pin the original incidents, never a moving origin/main or a live site.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';

const main='2ba17e5332c7122f1598f3548f931bda0a17c4f1'; // #14
const teaching='a24bbb8efaab0862e6a9be98f43c82dd4b435d49'; // #27
const joined='ef4b392b6fbb584566f466117c3b3b4f0c03cfad';
const git=(...args)=>execFileSync('git',['--no-replace-objects',...args],{encoding:'utf8'}).trim();
const rev=ref=>git('rev-parse','--verify','--end-of-options',ref);
const target=rev((process.argv[2]||'HEAD')+'^{commit}');
const tree=ref=>rev(ref+'^{tree}');

test('independent copies of #12 and #5 have the same tree but the original tips conflict',()=>{
 const oldMain=rev(main+'^1'),oldTeaching='a3b809ebbb51ade308dc66bec0b4a0377b197b02';
 assert.notEqual(oldMain,oldTeaching);
 assert.equal(tree(oldMain),tree(oldTeaching));
 assert.equal(git('merge-base',teaching,oldTeaching),oldTeaching);
 assert.notEqual(git('merge-base',teaching,main),oldMain);
 const preview=spawnSync('git',['--no-replace-objects','merge-tree','--write-tree','--no-messages',main,teaching],{encoding:'utf8'});
 assert.equal(preview.status,1,preview.stderr);
 const rows=preview.stdout.trim().split(/\r?\n/).slice(1);
 const paths=stage=>new Set(rows.filter(r=>r.includes(' '+stage+'\t')).map(r=>r.split('\t')[1]));
 const common=paths(1),both=paths(2);
 assert.deepEqual(both,paths(3));
 assert.equal(both.size,59);
 assert.equal(common.size,24);
 assert.equal(both.size-common.size,35);
});

test('the join preserves both lineages and exactly the three-way tree including #14',()=>{
 const sync=rev(joined+'^1');
 assert.equal(rev(sync+'^'),teaching);
 assert.equal(git('show','-s','--format=%P',joined),sync+' '+main);
 assert.equal(git('diff','--name-only',teaching,sync),'.github/workflows/pages-preview.yml');
 const expected=git('merge-tree','--write-tree','--merge-base='+rev(main+'^1'),teaching,main);
 assert.equal(tree(sync),expected);
 assert.equal(tree(joined),expected);
});

test('the candidate retains the join and ordinary merging no longer replays old conflicts',()=>{
 for(const ancestor of [main,teaching,joined])assert.equal(git('merge-base','--all',ancestor,target),ancestor);
 assert.equal(git('merge-tree','--write-tree',main,target),tree(target));
});
