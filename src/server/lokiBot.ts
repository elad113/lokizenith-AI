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
    requireInput(['heart','star','cloud'].includes(b.kind) && ['none','cap','crown','beanie'].includes(b.hat) && /^#[a-f0-9]{6}$/i.test(b.color));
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
type Mailbox = {inbox?:string; email?:string; lease?:number};
type Resource = Mailbox & {vm?:string};
type RecordData = {revision?:number; workspace?:any; resources?:Record<string,Resource>; mailbox?:Mailbox; sent?:number[]};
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
// Account-owned mail lives separately from per-bot desktop resources. Existing
// single-inbox accounts keep their address. Multiple legacy inboxes require
// the account owner to select one; no provider inbox is deleted or transferred.
function legacyMailboxes(d:RecordData):Mailbox[] {
  const unique=new Map<string,Mailbox>();
  for(const r of Object.values(d.resources||{})) {
    if(r.inbox && r.email) unique.set(r.inbox,{inbox:r.inbox,email:r.email});
  }
  return [...unique.values()];
}
function mailbox(d:RecordData):Mailbox {
  if(d.mailbox?.inbox) return d.mailbox;
  const legacy=legacyMailboxes(d);
  return legacy.length===1 ? legacy[0] : d.mailbox||{};
}
async function connectMail(){
  const {AgentMailClient}=await import('agentmail');
  return new AgentMailClient({apiKey:process.env.AGENTMAIL_API_KEY});
}
function enabled(uid:string){
  // Explicit entitlement for metered providers. Never launch paid resources on login.
  const allow=(process.env.LOKIBOT_USERS || '').split(',').map(x=>x.trim());
  const ok=allow.includes(uid) || allow.includes('*');
  const vm=ok && !!process.env.E2B_API_KEY,mail=ok && !!process.env.AGENTMAIL_API_KEY;
  return {vm,mail,domain:DOMAIN,
    vmState:!ok?'disabled':vm?'ready':'unconfigured',
    mailState:!ok?'disabled':mail?'ready':'unconfigured'};
}
export function registerLokiBot(app:Express, identify:(req:Request)=>{id:string}|undefined|null, getMailClient=connectMail){
  app.post('/api/lokibot',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const user=identify(req);
      if(!user) return res.status(401).json({error:'Sign in to use LokiBot.'});
      const uid=user.id, access=enabled(uid), p=req.body || {}, action=p.action;
      if(action==='load'){
        const d=await account(uid);
        return res.json({revision:d.revision||0,workspace:d.workspace,access,accountId:uid});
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
      const shared=mailbox(d);
      if(action==='status') return res.json({access,email:shared.email,computer:!!r.vm,
        mailChoices:!shared.inbox ? legacyMailboxes(d).map(m=>m.email) : []});
      // No cross-origin forms or implicit tool effects from model replies.
      requireInput(req.is('application/json') && p.approved===true && req.headers['x-lz-token']);
      const mail=action?.startsWith('mail.');
      if(!(mail?access.mail:access.vm)) throw new Problem(503,'This provider is not enabled for this account.');
      if(action==='mail.select'){
        const chosen=str(p.email,254);
        await account(uid,data=>{
          if(mailbox(data).inbox || (data.mailbox?.lease||0)>Date.now())
            throw new Problem(409,'Account mailbox already linked or provisioning.');
          const choices=legacyMailboxes(data);
          const selected=choices.find(m=>m.email===chosen);
          requireInput(choices.length>1 && selected,'Choose an existing mailbox owned by this account.');
          data.mailbox={...selected,lease:0};
        });
        return res.json({ok:true});
      }
      if(action==='mail.create'){
        const handle=str(p.handle,32);
        requireInput(/^[a-z][a-z0-9_]{2,31}$/.test(handle) && !/^(support|admin|abuse|postmaster|security|noreply|billing|lokizenith)$/.test(handle),'Choose a different handle.');
        await account(uid,data=>{
          if(mailbox(data).inbox || legacyMailboxes(data).length || (data.mailbox?.lease||0)>Date.now())
            throw new Problem(409,'Account mailbox already linked or provisioning.');
          data.mailbox={lease:Date.now()+180000};
        });
        const client=await getMailClient();
        const inbox=await client.inboxes.create({username:handle,domain:DOMAIN,
          clientId:key('lokibot-mail-account|'+uid).slice(0,32)});
        await account(uid,data=>{
          data.mailbox={inbox:inbox.inboxId,email:inbox.email,lease:0};
        });
        return res.json({ok:true,email:inbox.email});
      }
      if(action==='vm.create'){
        await account(uid,data=>{
          const slot=resource(data,bot);
          if((slot.lease||0)>Date.now() || slot.vm) throw new Problem(409,'Already linked or provisioning.');
          slot.lease=Date.now()+180000;
        });
        const {Sandbox}=await import('@e2b/desktop');
        const vm=await Sandbox.create({timeoutMs:600000,secure:true,allowInternetAccess:true,
          network:{allowPublicTraffic:false},lifecycle:{onTimeout:'pause'}});
        await account(uid,data=>Object.assign(resource(data,bot),{vm:vm.sandboxId,lease:0}));
        return res.json({ok:true});
      }
      if(mail){
        requireInput(shared.inbox,'Create or choose your account mailbox first.');
        const messages=(await getMailClient()).inboxes.messages;
        if(action==='mail.list'){
          const page=await messages.list(shared.inbox,{limit:25});
          return res.json({messages:page.messages.map(m=>({id:m.messageId,from:m.from,subject:m.subject,preview:m.preview}))});
        }
        if(action==='mail.read'){
          const m=await messages.get(shared.inbox,str(p.message,512));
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
        await messages.send(shared.inbox,{to:[to],subject,text:body});
        return res.json({ok:true});
      }
      requireInput(r.vm && ['vm.pause','vm.run','vm.screen','vm.click','vm.type','vm.key','vm.scroll'].includes(action));
      const {Sandbox}=await import('@e2b/desktop');
      if(action==='vm.pause') return res.json({ok:await Sandbox.pause(r.vm)});
      const vm=await Sandbox.connect(r.vm,{timeoutMs:600000});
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
      return res.status(502).json({error:'Service unavailable. Check configuration or retry in three minutes.'});
    }
  });
}
