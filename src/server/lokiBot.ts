import type { Express, Request } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFirestoreDb } from './firestoreIo.ts';
import { getDurableStorageMode } from './store.ts';

const DOMAIN = 'bots.lokizenith.com';
const key = (s:string) => createHash('sha256').update(s).digest('hex');
const id = /^[a-zA-Z0-9_-]{1,48}$/;
class Problem extends Error {
  status:number;
  constructor(status:number, msg:string) { super(msg); this.status=status; }
}
function requireInput(test:unknown, msg='Invalid request'): asserts test {
  if (!test) throw new Problem(400,msg);
}
function str(value:unknown, max:number, optional=false) {
  requireInput(typeof value==='string' && value.length<=max && (optional || value.trim()));
  return value.trim();
}

export function validateWorkspace(w:any) {
  requireInput(Array.isArray(w?.bots) && w.bots.length && w.bots.length<=8);
  const ids = new Set<string>(), names = new Set<string>();
  for(const b of w.bots) {
    requireInput(b && id.test(str(b.id,48)) && !ids.has(b.id));
    requireInput(/^[\p{L}\p{N}_-]{1,24}$/u.test(str(b.name,24)) && !names.has(b.name.toLowerCase()), 'Use unique names without spaces');
    ids.add(b.id); names.add(b.name.toLowerCase());
    str(b.skills,2400,true);
    if(b.memory!==undefined)str(b.memory,1400,true);
    if(b.portrait!==undefined) requireInput(/^data:image\/webp;base64,[a-zA-Z0-9+/=]+$/.test(str(b.portrait,32000)));
    requireInput(['heart','star','cloud','moon','drop','bloom','horn'].includes(b.kind) && ['none','cap','crown','beanie'].includes(b.hat) && /^#[a-f0-9]{6}$/i.test(b.color));
  }
  requireInput(Array.isArray(w.groups) && w.groups.length<=16);
  for(const g of w.groups){
    requireInput(g && id.test(str(g.id,48)) && !ids.has(g.id) && str(g.name,48));
    requireInput(Array.isArray(g.members) && g.members.length>=2 && g.members.length<=8 &&
      new Set(g.members).size===g.members.length && g.members.every((m:string)=>w.bots.some((b:any)=>b.id===m)));
    ids.add(g.id);
  }
  requireInput(Array.isArray(w.messages) && w.messages.length<=250);
  for(const m of w.messages) {
    requireInput(m && ids.has(m.room) && (m.by==='me' || w.bots.some((b:any)=>b.id===m.by)));
    str(m.text,20000);
  }
  requireInput(Buffer.byteLength(JSON.stringify(w))<720000,'Workspace full. Export and clear older chats.');
}

// The client cannot supply or overwrite provider IDs. Atomic updates also serialize
// provisioning claims across Cloud Run instances without doing network I/O in a transaction.
type Resource = {vm?:string; inbox?:string; email?:string; lease?:number};
type RecordData = {revision?:number; workspace?:any; resources?:Record<string,Resource>; sent?:number[]};
async function account(uid:string, update?:(data:RecordData)=>void):Promise<RecordData> {
  const name=key(uid);
  if(getDurableStorageMode()==='firestore'){
    const db=getFirestoreDb(), ref=db.collection('lz_lokibot').doc(name);
    return db.runTransaction(async tx=>{
      const d:RecordData=JSON.parse((await tx.get(ref)).get('json') || '{}');
      if(update){update(d);tx.set(ref,{json:JSON.stringify(d)});}
      return d;
    });
  }
  const dir=path.join(process.env.LZ_DATA_DIR || path.join(os.homedir(),'.lokizenith-data'),'lokibot');
  const file=path.join(dir,name+'.json');
  const d=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  if(update){
    update(d);
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const temp=file+'.'+randomUUID();
    fs.writeFileSync(temp,JSON.stringify(d),{mode:0o600});
    fs.renameSync(temp,file);
  }
  return d;
}
function resource(d:RecordData, bot:string) {
  requireInput(id.test(bot) && d.workspace?.bots.some((b:any)=>b.id===bot),'Save this bot first');
  d.resources ||= {};
  return d.resources[key(bot)] ||= {};
}
function enabled(uid:string){
  // Explicit entitlement for metered providers. Never launch paid resources on login.
  const allow=(process.env.LOKIBOT_USERS || '').split(',').map(x=>x.trim());
  const ok=allow.includes(uid) || allow.includes('*');
  return {vm:ok && !!process.env.E2B_API_KEY,mail:ok && !!process.env.AGENTMAIL_API_KEY,domain:DOMAIN};
}
export function registerLokiBot(app:Express, identify:(req:Request)=>{id:string}|undefined|null){
  app.post('/api/lokibot',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const user=identify(req);
      if(!user) return res.status(401).json({error:'Sign in to use LokiBot.'});
      const uid=user.id, access=enabled(uid), p=req.body || {}, action=p.action;
      if(action==='load'){
        const d=await account(uid);
        return res.json({revision:d.revision||0,workspace:d.workspace,access});
      }
      if(action==='save'){
        validateWorkspace(p.workspace);
        const d=await account(uid,d=>{
          if((d.revision||0)!==p.revision) throw new Problem(409,'This workspace changed on another device. Reopen LokiBot.');
          for(const old of d.workspace?.bots||[]) {
            if(d.resources?.[key(old.id)]) requireInput(p.workspace.bots.some((b:any)=>b.id===old.id),'Keep bots with linked resources.');
          }
          d.workspace=p.workspace;d.revision=p.revision+1;
        });
        return res.json({revision:d.revision});
      }
      const bot=str(p.bot,48);
      const d=await account(uid);
      const r=resource(d,bot);
      if(action==='status') return res.json({access,email:r.email,computer:!!r.vm});
      if(action==='provision'){
        requireInput(req.is('application/json') && p.approved===true && req.headers['x-lz-token']);
        const botName=d.workspace.bots.find((b:any)=>b.id===bot)?.name||'bot';
        const out:any={mail:{state:r.email?'ready':'unavailable',email:r.email},vm:{state:r.vm?'ready':'unavailable'}};
        const attempt=async(kind:'mail'|'vm')=>{
          if(kind==='mail'?!access.mail:!access.vm){out[kind]={state:'unavailable',reason:kind==='mail'?'AgentMail לא מחובר בשרת (חסר AGENTMAIL_API_KEY או דומיין מאומת)':'E2B לא מחובר בשרת (חסר E2B_API_KEY)'};return;}
          try{
            await account(uid,data=>{
              const slot=resource(data,bot);
              if((slot.lease||0)>Date.now()) throw new Problem(409,'provisioning');
              if(kind==='mail'?slot.inbox:slot.vm) throw new Problem(409,'ready');
              slot.lease=Date.now()+180000;
            });
          }catch(e:any){out[kind]={state:e.message==='ready'?'ready':'provisioning'};return;}
          try{
            let result:Resource;
            if(kind==='mail'){
              const {AgentMailClient}=await import('agentmail');
              const base=botName.toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,20)||'bot';
              const handle=(base.length>=3?base:'bot')+'_'+key(uid+'|'+bot).slice(0,6);
              const inbox=await new AgentMailClient({apiKey:process.env.AGENTMAIL_API_KEY}).inboxes.create({
                username:handle,domain:DOMAIN,clientId:key(uid+'|'+bot).slice(0,32)
              });
              result={inbox:inbox.inboxId,email:inbox.email};
            }else{
              const {Sandbox}=await import('@e2b/desktop');
              const vm=await Sandbox.create({timeoutMs:600000,secure:true,allowInternetAccess:true,
                network:{allowPublicTraffic:false},lifecycle:{onTimeout:'pause'}});
              result={vm:vm.sandboxId};
            }
            await account(uid,data=>Object.assign(resource(data,bot),result,{lease:0}));
            out[kind]={state:'ready',email:result.email};
          }catch(e:any){
            await account(uid,data=>{resource(data,bot).lease=0;}).catch(()=>{});
            console.warn('[LokiBot] provision',kind,e?.name,e?.statusCode);
            out[kind]={state:'retrying',reason:kind==='mail'?'הקצאת המייל נכשלה זמנית, ננסה שוב אוטומטית':'הקצאת המחשב נכשלה זמנית (ספק/מכסה), ננסה שוב אוטומטית'};
          }
        };
        if(!r.email)await attempt('mail');
        if(!r.vm)await attempt('vm');
        return res.json(out);
      }
      // No cross-origin forms or implicit tool effects from model replies.
      requireInput(req.is('application/json') && p.approved===true && req.headers['x-lz-token']);
      const mail=action?.startsWith('mail.');
      if(!(mail?access.mail:access.vm)) throw new Problem(503,'This provider is not enabled for this account.');
      if(action==='mail.create'||action==='vm.create'){
        const handle=mail?str(p.handle,32):'';
        if(mail) requireInput(/^[a-z][a-z0-9_]{2,31}$/.test(handle) && !/^(support|admin|abuse|postmaster|security|noreply|billing|lokizenith)$/.test(handle),'Choose a different handle.');
        await account(uid,data=>{
          const slot=resource(data,bot);
          if((slot.lease||0)>Date.now() || (mail?slot.inbox:slot.vm)) throw new Problem(409,'Already linked or provisioning.');
          slot.lease=Date.now()+180000;
        });
        let result:Resource;
        if(mail){
          const {AgentMailClient}=await import('agentmail');
          const inbox=await new AgentMailClient({apiKey:process.env.AGENTMAIL_API_KEY}).inboxes.create({
            username:handle,domain:DOMAIN,clientId:key(uid+'|'+bot).slice(0,32)
          });
          result={inbox:inbox.inboxId,email:inbox.email};
        }else{
          const {Sandbox}=await import('@e2b/desktop');
          const vm=await Sandbox.create({timeoutMs:600000,secure:true,allowInternetAccess:true,
            network:{allowPublicTraffic:false},lifecycle:{onTimeout:'pause'}});
          result={vm:vm.sandboxId};
        }
        await account(uid,data=>Object.assign(resource(data,bot),result,{lease:0}));
        return res.json({ok:true,email:result.email});
      }
      if(mail){
        requireInput(r.inbox,'Create a mailbox first');
        const {AgentMailClient}=await import('agentmail');
        const messages=new AgentMailClient({apiKey:process.env.AGENTMAIL_API_KEY}).inboxes.messages;
        if(action==='mail.list'){
          const page=await messages.list(r.inbox,{limit:25});
          return res.json({messages:page.messages.map(m=>({id:m.messageId,from:m.from,subject:m.subject,preview:m.preview}))});
        }
        if(action==='mail.read'){
          const m=await messages.get(r.inbox,str(p.message,512));
          return res.json({from:m.from,subject:m.subject,text:(m.extractedText||m.text||m.preview||'').slice(0,16000)});
        }
        requireInput(action==='mail.send');
        const to=str(p.to,254),subject=str(p.subject,200),body=str(p.text,16000);
        requireInput(/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(to) && !/[\r\n]/.test(subject));
        await account(uid,data=>{
          data.sent=(data.sent||[]).filter(t=>Date.now()-t<86400000);
          if(data.sent.length>=30) throw new Problem(429,'Daily mail limit reached');
          data.sent.push(Date.now());
        });
        await messages.send(r.inbox,{to:[to],subject,text:body});
        return res.json({ok:true});
      }
      requireInput(r.vm && ['vm.pause','vm.run','vm.screen','vm.click','vm.type','vm.key','vm.scroll','vm.open','vm.file'].includes(action));
      const {Sandbox}=await import('@e2b/desktop');
      if(action==='vm.pause') return res.json({ok:await Sandbox.pause(r.vm)});
      const vm=await Sandbox.connect(r.vm,{timeoutMs:600000});
      if(action==='vm.open'){
        const url=str(p.url,500);
        requireInput(/^https?:\/\/[^\s'"]+$/.test(url),'Invalid URL');
        await vm.commands.run("nohup xdg-open '"+url.replace(/'/g,"'\\''")+"' >/dev/null 2>&1 &",{timeoutMs:15000}).catch(()=>{});
        await new Promise(resolve=>setTimeout(resolve,2500));
      }
      if(action==='vm.file'){
        const name=str(p.name,80).replace(/[^a-zA-Z0-9._-]/g,'_');
        requireInput(name && !name.startsWith('.'),'Invalid file name');
        const b64=typeof p.base64==='string'?str(p.base64,6000000,true):Buffer.from(str(p.content,20000,true),'utf8').toString('base64');
        requireInput(/^[a-zA-Z0-9+/=]*$/.test(b64),'Invalid file data');
        const dir='\"$HOME/uploads\"';
        const result=await vm.commands.run("mkdir -p "+dir+" && printf %s '"+b64+"' | base64 -d "+(p.append?'>>':'>')+" "+dir+"/\""+name+"\" && ls -l "+dir+"/\""+name+"\"",{timeoutMs:30000})
          .catch(e=>{if(typeof e.exitCode==='number') return e; throw e;});
        if(result.exitCode) return res.json({output:String(result.stdout+'\n'+result.stderr).slice(-4000),exit:result.exitCode});
      }
      if(action==='vm.run'){
        const result=await vm.commands.run(str(p.command,8000),{timeoutMs:30000})
          .catch(e=>{if(typeof e.exitCode==='number') return e; throw e;});
        return res.json({output:String(result.stdout+'\n'+result.stderr).slice(-16000),exit:result.exitCode});
      }
      if(action==='vm.click'){
        requireInput([p.x,p.y].every(n=>Number.isFinite(n)&&n>=0&&n<1));
        const {width,height}=await vm.getScreenSize();
        await vm.leftClick(Math.floor(p.x*width),Math.floor(p.y*height));
      }
      if(action==='vm.type') await vm.write(str(p.text,1200));
      if(action==='vm.key'){
        requireInput(['Return','Tab','BackSpace','Escape','ctrl+l'].includes(p.key));
        await vm.press(p.key);
      }
      if(action==='vm.scroll') await vm.scroll(p.up?'up':'down',4);
      if(action!=='vm.screen') await new Promise(resolve=>setTimeout(resolve,400));
      return res.json({image:Buffer.from(await vm.screenshot()).toString('base64')});
    }catch(err:any){
      if(err instanceof Problem) return res.status(err.status).json({error:err.message});
      console.warn('[LokiBot] provider or storage error',err?.name,err?.statusCode);
      return res.status(502).json({error:'הספק לא זמין כרגע, ננסה שוב אוטומטית בעוד רגע. / Provider temporarily unavailable, retrying automatically.'});
    }
  });
}
