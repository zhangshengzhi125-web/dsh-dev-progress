import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {openBoard} from './board.js';

export const inject = ['commands', 'tools', 'connection'];
const string = description => ({type:'string',description});
const parameters = {type:'object',additionalProperties:false,required:['action'],properties:{
  action:{type:'string',enum:['list','get','create','import','update'],description:'list projects; get project tasks/requirements or a single task; create a project; import a checklist into a project; update a task.'},
  projectId:string('Project ID from list; required for get, import and update.'),
  taskId:string('Task ID from get; required for update. With get, returns this task and a page of its notes.'),
  name:string('New project name, for create.'),
  text:string('Markdown checklist for import; optional for create. Headings group tasks, lists/checkboxes add tasks, plain lines add requirements. End a task with @owner to assign it.'),
  title:string('Replacement task title.'), owner:string('Responsible person or agent; empty clears. This does not set the report author.'),module:string('Task module; empty clears.'),
  status:{type:'string',enum:['todo','doing','blocked','done']},progress:{type:'integer',description:'Completion percentage 0–100.'},note:string('Append a progress note, blocker or test result.'),
  expectedRevision:{type:'integer',description:'Latest task revision from get; pass on update to avoid overwriting another report.'},
  offset:{type:'integer',description:'Zero-based page offset for list or get; defaults to 0 (both project arrays use this offset).'}
}};
const fail=error=>({ok:false,error});
const summary=({id,name,revision,updatedAt})=>({id,name,revision,updatedAt});
const taskSummary=({notes,...task})=>({...task,noteCount:notes.length});
const page=(items,offset,count)=>({items:items.slice(offset,offset+count),total:items.length,nextOffset:offset+count<items.length?offset+count:null});

// Presentation only: all mutations and snapshots go through the same board transaction.
function toolView(r,result,offset){
  if(!result.ok)return result;
  if(r.action==='list')return {ok:true,projects:page(result.projects,offset,20)};
  const p=result.project,project={...summary(p),taskCount:p.tasks.length,requirementCount:p.requirements.length};
  if(r.action==='get'&&r.taskId){
    const t=p.tasks.find(t=>t.id===r.taskId);
    return t?{ok:true,project,task:taskSummary(t),notes:page(t.notes,offset,3)}:fail('找不到任务。');
  }
  if(r.action==='get'){
    const tasks=page(p.tasks,offset,8);tasks.items=tasks.items.map(taskSummary);
    return {ok:true,project,tasks,requirements:page(p.requirements,offset,8)};
  }
  if(r.action==='update')return {ok:true,project,task:taskSummary(p.tasks.find(t=>t.id===r.taskId))};
  return {ok:true,project};
}
function dataDir(){
  const root=process.env.DSH_PROFILE_DIR || process.env.DSH_HOME || join(homedir(),'.dsh');
  if(!isAbsolute(root))throw new Error('DSH data root must be absolute.');
  return join(root,'data','local-dev-progress');
}
export function apply(ctx){
  const run=openBoard(dataDir());
  ctx.effect(()=>ctx.tools.register({name:'dev_progress',description:'Read a shared development board or report task progress across Harness sessions and subagents. Updates are saved to the shared project, not the chat todo list.',parameters,
    output:{schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:true},render:(_,value)=>[{type:'text',text:JSON.stringify(value)}]},
    async execute(args,exec){
      if(!exec.agent?.id)return fail('缺少会话来源。');
      if(!args||typeof args!=='object')return fail('请求格式无效。');
      const {offset=0,...r}=args;
      if(!Number.isSafeInteger(offset)||offset<0)return fail('offset 须为非负整数。');
      exec.signal?.throwIfAborted();
      let actor=`会话 ${exec.agent.id}`;
      try{const member=ctx.get('subagents')?.namesOf(exec.agent);if(member?.parent)actor=`子智能体 ${member.self} · ${exec.agent.id}`;}catch{/* Session ID remains authoritative when no live tree is available. */}
      return toolView(r,await run(r,actor),offset);
    }
  }));
  ctx.effect(()=>ctx.commands.register({name:'dev-progress',description:'查看或更新共享开发进度板。',input:{hint:'JSON request'},recordInput:false,
    async handler({agent,rawInput,signal}){
      let r;try{r=JSON.parse(rawInput);}catch{return {kind:'error',text:JSON.stringify(fail('命令参数须为 JSON 对象。'))};}
      signal?.throwIfAborted();
      const result=await run(r,`窗口 ${agent.id}`);
      const value=result.ok&&result.project&&!['get','list'].includes(r.action)?{ok:true,project:summary(result.project)}:result;
      return {kind:value.ok?'success':'error',text:JSON.stringify(value)};
    }
  }));
  // Connection admits only owner peers for exact Fetch routes (Web and Desktop).
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/local-dev-progress/board',methods:['GET'],requestBody:'buffered',
    async fetch(request){
      const id=new URL(request.url).searchParams.get('projectId');
      const result=await run(id===null?{action:'list'}:{action:'get',projectId:id},'窗口读取');
      return Response.json(result,{headers:{'cache-control':'no-store'}});
    }
  }));
}
