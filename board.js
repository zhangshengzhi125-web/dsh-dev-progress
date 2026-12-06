import {mkdir,readFile,readdir,rename,writeFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const queues=new Map();
function fail(message){throw new Error(message)}
function str(value,max,label,allowEmpty=false){
  if(typeof value!=='string'||value.trim().length>max||(!allowEmpty&&!value.trim())) fail(`${label}须为${allowEmpty?'':'非空'}文本，最多 ${max} 字。`);
  return value.trim();
}
const stamp=()=>new Date().toISOString();
const states=['todo','doing','blocked','done'];
const projectId=/^p-[a-f0-9-]{36}$/;
export function parseChecklist(raw){
  const text=str(raw,100000,'清单'); let module='',tasks=[],requirements=[];
  for(let line of text.split(/\r?\n/)){
    line=line.trim(); if(!line)continue;
    const heading=/^#{1,6}\s+(.+)$/.exec(line); if(heading){module=str(heading[1],160,'板块');continue;}
    const item=/^(?:[-*+]\s+|\d+[.)、]\s*)(.+)$/.exec(line);
    const body=item?item[1]:line, box=/^\[([ xX])\]\s*(.+)$/.exec(body);
    if(!box&&(!item||/^(?:.*需求(?:说明|清单)?|requirements?)$/i.test(module))){requirements.push({module,text:str(body,2000,'需求')});continue;}
    let title=box?box[2]:body,owner='';const suffix=/\s+@([^\s@]+)$/.exec(title);
    if(suffix){owner=str(suffix[1],160,'负责人');title=title.slice(0,suffix.index);}
    tasks.push({module,title:str(title,500,'任务'),owner,status:box&&box[1]!==' '?'done':'todo'});
  }
  if(!tasks.length&&!requirements.length)fail('没有可导入的内容；请在板块标题下填写需求或任务。');
  return {tasks,requirements};
}
function append(p,text,actor){
  const parsed=parseChecklist(text), key=(a,b)=>JSON.stringify([a,b]);
  const seenT=new Set(p.tasks.map(t=>key(t.module,t.title))),seenR=new Set(p.requirements.map(r=>key(r.module,r.text)));
  for(const r of parsed.requirements){const k=key(r.module,r.text);if(!seenR.has(k)){p.requirements.push(r);seenR.add(k)}}
  for(const t of parsed.tasks){const k=key(t.module,t.title);if(seenT.has(k))continue;seenT.add(k);p.tasks.push({...t,id:`T${p.tasks.length+1}`,progress:t.status==='done'?100:0,revision:1,updatedAt:stamp(),updatedBy:actor,notes:[]})}
  if(p.tasks.length>2000||p.requirements.length>2000)fail('单个项目最多保存 2000 条任务和 2000 条需求。');
}
function update(p,r,actor){
  const t=p.tasks.find(t=>t.id===r.taskId);if(!t)fail('找不到任务；请重新读取项目。');
  if(r.expectedRevision!==undefined&&r.expectedRevision!==t.revision)fail('任务已被其他窗口更新。请重新读取最新版本后再保存。');
  if(!['title','owner','module','status','progress','note'].some(k=>r[k]!==undefined))fail('请至少提供一个调整字段或一条备注。');
  if(r.title!==undefined)t.title=str(r.title,500,'任务');
  for(const k of ['owner','module'])if(r[k]!==undefined)t[k]=str(r[k],160,k==='owner'?'负责人':'板块',true);
  if(r.status!==undefined&&!states.includes(r.status))fail('未知任务状态。');
  if(r.progress!==undefined&&(!Number.isInteger(r.progress)||r.progress<0||r.progress>100))fail('进度须为 0 至 100 的整数。');
  if(r.progress!==undefined&&r.status!==undefined&&((r.status==='todo'&&r.progress!==0)||(r.status==='done'&&r.progress!==100)||(['blocked','doing'].includes(r.status)&&r.progress===100)))fail('状态与进度不一致：待开始为 0%，已完成为 100%，进行中或受阻须低于 100%。');
  if(r.status==='done'){t.progress=100;t.status='done'}
  else if(r.status==='todo'){t.progress=0;t.status='todo'}
  else if(r.status!==undefined){t.status=r.status;t.progress=Math.min(99,r.progress??(t.progress===100?0:t.progress))}
  else if(r.progress!==undefined){t.progress=r.progress;t.status=r.progress===100?'done':t.status==='blocked'?'blocked':r.progress===0?'todo':'doing'}
  if(r.note!==undefined){if(t.notes.length>=1000)fail('此任务备注已达 1000 条上限。');t.notes.push({text:str(r.note,4000,'备注'),by:actor,at:stamp()})}
  t.revision++;t.updatedBy=actor;t.updatedAt=stamp();
}
// All callers in one DSH Host share this queue. Persist before acknowledging a mutation.
export function openBoard(dir){
  const file=id=>join(dir,`${id}.json`);
  async function load(id){if(typeof id!=='string'||!projectId.test(id))fail('项目 ID 无效。');let raw;try{raw=await readFile(file(id),'utf8')}catch(e){if(e.code==='ENOENT')fail('找不到项目。');throw e}const p=JSON.parse(raw);if(p.format!==1||p.id!==id)fail('未知项目文件版本或 ID 不匹配。');return p;}
  async function run(r,actor){
    if(!r||typeof r!=='object')fail('请求格式无效。');await mkdir(dir,{recursive:true});
    if(r.action==='list'){
      const projects=[],warnings=[];
      for(const name of await readdir(dir)){
        const id=name.replace(/\.json$/,'');if(name===id||!projectId.test(id))continue;
        try{const p=await load(id);if(typeof p.updatedAt!=='string'||typeof p.name!=='string')fail('格式无效');projects.push({id,name:p.name,updatedAt:p.updatedAt})}
        catch{warnings.push(`项目文件 ${name} 暂时无法读取，原文件未修改。`)}
      }
      return {ok:true,projects:projects.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),...(warnings.length?{warnings}:{})};
    }
    if(!['get','create','import','update'].includes(r.action))fail('未知操作。');
    let p;if(r.action==='create'){p={format:1,id:`p-${randomUUID()}`,name:str(r.name,160,'项目名称'),revision:0,tasks:[],requirements:[]};if(r.text!==undefined&&r.text!=='')append(p,r.text,actor)}else{p=await load(r.projectId);if(r.action==='get')return {ok:true,project:p};if(r.action==='import')append(p,r.text,actor);else update(p,r,actor)}
    p.updatedAt=stamp();p.revision++;const tmp=file(p.id)+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(p),{flag:'wx',mode:0o600});await rename(tmp,file(p.id))}finally{await unlink(tmp).catch(()=>{})}return {ok:true,project:p};
  }
  return (r,actor='未知来源')=>{const next=(queues.get(dir)??Promise.resolve()).then(()=>run(r,actor)).catch(e=>({ok:false,error:e.message}));queues.set(dir,next.then(()=>{}));return next;};
}
