import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openBoard} from './board.js';
const dir=await mkdtemp(join(tmpdir(),'dev-progress-test-'));
try{
 const a=openBoard(dir),b=openBoard(dir);const text=await readFile(new URL('./example.md',import.meta.url),'utf8');
 const {project:p}=await a({action:'create',name:'验收',text},'窗口A'); assert.equal(p.tasks.length,4);assert.equal(p.requirements.length,2);assert.equal(p.tasks[0].status,'done');assert.equal(p.tasks[0].progress,100);assert.equal(p.tasks[2].owner,'ui');
 const projectId=p.id, taskId=p.tasks[2].id, u={action:'update',projectId,taskId};
 const q=await b({action:'import',projectId,text});assert.equal(q.project.tasks.length,4);assert.equal(q.project.requirements.length,2);
 let [x,y]=await Promise.all([a({...u,expectedRevision:1,progress:60,note:'列表完成'},'窗口B/ui'),b({...u,expectedRevision:1,status:'done'},'QA')]);assert.equal(x.ok,true);assert.equal(y.ok,false);
 let task=x.project.tasks[2];assert.equal(task.progress,60);assert.equal(task.status,'doing');assert.equal(task.notes[0].by,'窗口B/ui');
 assert.equal((await b({...u,title:'不得部分保存',progress:-1})).ok,false);assert.equal((await b({...u,status:'todo',progress:65})).ok,false);
 await Promise.all(Array.from({length:12},(_,i)=>b({...u,note:`并发备注${i}`},'QA')));
 const reopened=(await openBoard(dir)({action:'get',projectId})).project;task=reopened.tasks[2];assert.equal(task.notes.length,13);assert.equal(task.title,p.tasks[2].title);
 assert.equal((await a({...u,status:'blocked'})).project.tasks[2].progress,60);assert.equal((await a({...u,status:'done'})).project.tasks[2].progress,100);
 assert.equal((await a({action:'get',projectId:'../x'})).ok,false);assert.equal((await a({action:'import',projectId,text:'# 空标题'})).ok,false);
 await writeFile(join(dir,'p-00000000-0000-4000-a000-000000000000.json'),'{');const list=await a({action:'list'});assert.equal(list.projects[0].id,p.id);assert.equal(list.warnings.length,1);console.log('PASS: import, requirements, owners, deduplication, progress, attribution, conflict, concurrent notes, invalid-update rollback, reopen, damaged-project isolation and ID validation.');
}finally{await rm(dir,{recursive:true,force:true})}
