import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,after} from 'node:test';
import express from 'express';

const dir=mkdtempSync(join(tmpdir(),'lokibot-test-'));
Object.assign(process.env,{LZ_STORAGE:'disk',LZ_DATA_DIR:dir,LZ_VAULT_DIR:join(dir,'vault'),LOKIBOT_USERS:'',ROOT_ADMIN_PASSWORD:''});
const {registerLokiBot}=await import('../src/server/lokiBot.ts');
const app=express();
app.use(express.json());
// Fake provider, no network requests or billable inboxes. Server still enforces
// access, consent, stored ownership, rate limits and provisioning claims.
const created=[],calls=[];
let createGate,onCreate;
const inboxes={
  async create(p){
    created.push(p);
    onCreate?.();
    if(createGate)await createGate;
    return {inboxId:'id-'+p.username,email:p.username+'@'+p.domain};
  },
  messages:{
    async list(inbox){calls.push(['list',inbox]);return {messages:[]};},
    async get(inbox,message){calls.push(['read',inbox,message]);return {from:'sender@example.test',subject:'Test',text:'Message'};},
    async send(inbox,p){calls.push(['send',inbox,p]);return {};}
  }
};
registerLokiBot(app,req=>req.get('x-lz-token')?{id:req.get('x-lz-token')}:undefined,async()=>({inboxes}));
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
after(()=>server.close());
const request=async(user,action,data={},status=200)=>{
  const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/lokibot',{
    method:'POST',headers:{'Content-Type':'application/json','x-lz-token':user},body:JSON.stringify({action,...data})
  });
  assert.equal(result.status,status);
  return result.json();
};
const bot={id:'lumi',name:'Lumi',kind:'heart',color:'#ff6193',hat:'none',skills:'Research'};
const workspace={bots:[bot],groups:[],messages:[{by:'me',room:'lumi',text:'Private'}]};
test('separate workspaces, optimistic writes and authentication',async()=>{
  await request('','load',{},401);
  const payload={workspace,revision:0};
  assert.equal((await request('user1','save',payload)).revision,1);
  assert.deepEqual((await request('user1','load')).workspace,workspace);
  assert.equal((await request('user2','load')).workspace,undefined);
  await request('user1','save',payload,409);
});
test('duplicate handles, arbitrary avatar URLs and dangling memberships rejected',async()=>{
  for(const value of [
    {bots:[bot,{...bot,id:'other'}]},
    {bots:[{...bot,portrait:'https://example.com'}]},
    {groups:[{name:'Test',id:'team',members:['lumi','other']}]},
    {messages:[{by:'foreign',room:'lumi',text:'private'}]}
  ])await request('invalid','save',{workspace:{...workspace,...value},revision:0},400);
});
test('provider actions need a saved bot, consent and an entitled user',async()=>{
  await request('user3','save',{workspace,revision:0});
  const disabled=await request('user3','status',{bot:'lumi'});
  assert.equal(disabled.access.mailState,'disabled');
  assert.equal(disabled.access.vmState,'disabled');
  process.env.LOKIBOT_USERS='user3';
  const configRequired=await request('user3','status',{bot:'lumi'});
  assert.equal(configRequired.access.mailState,'unconfigured');
  assert.equal(configRequired.access.vmState,'unconfigured');
  process.env.LOKIBOT_USERS='';
  const input={bot:'lumi',approved:true};
  await request('user3','vm.create',{...input,bot:'unknown'},400);
  await request('user3','vm.create',{...input,approved:false},400);
  for(const action of ['vm.create','mail.create','vm.run','mail.send'])await request('user3',action,input,503);
});

const secondBot={...bot,id:'pip',name:'Pip'};
const twoBots={...workspace,bots:[bot,secondBot]};
const authorized=(bot='lumi',more={})=>({bot,approved:true,...more});
const digest=value=>createHash('sha256').update(value).digest('hex');
const storedAccount=uid=>join(dir,'lokibot',digest(uid)+'.json');

test('one explicit account mailbox, shared by all bots; separate tenants and concurrent create',async()=>{
  process.env.AGENTMAIL_API_KEY='fake-test-only';
  process.env.LOKIBOT_USERS='mail-a,mail-b,legacy-one,legacy-two';
  for(const uid of ['mail-a','mail-b']){
    await request(uid,'save',{workspace:twoBots,revision:0});
    assert.equal((await request(uid,'status',{bot:'lumi'})).email,undefined);
    assert.equal((await request(uid,'status',{bot:'pip'})).email,undefined);
  }
  assert.equal(created.length,0,'login and status must not create inboxes');
  assert.equal((await request('mail-a','load')).accountId,'mail-a');
  assert.equal((await request('mail-a','status',{bot:'lumi'})).access.mailState,'ready');
  await request('mail-a','mail.create',{bot:'lumi',handle:'maila',approved:false},400);
  await request('mail-a','mail.create',{bot:'missing',handle:'maila',approved:true},400);
  // Two separate bot panels cannot race to allocate additional inboxes.
  let release;
  const started=new Promise(resolve=>{onCreate=resolve;});
  createGate=new Promise(resolve=>{release=resolve;});
  const first=request('mail-a','mail.create',authorized('lumi',{handle:'maila'}));
  await started;
  try{await request('mail-a','mail.create',authorized('pip',{handle:'maila2'}),409);}
  finally{release();createGate=undefined;onCreate=undefined;}
  assert.equal((await first).email,'maila@bots.lokizenith.com');
  for(const id of ['lumi','pip']) assert.equal((await request('mail-a','status',{bot:id})).email,'maila@bots.lokizenith.com');
  assert.equal(created.length,1);
  assert.equal((await request('mail-b','status',{bot:'lumi'})).email,undefined);
  await request('mail-b','mail.list',authorized('lumi',{inbox:'id-maila'}),400);
  await request('mail-b','mail.select',authorized('lumi',{email:'maila@bots.lokizenith.com'}),400);
  await request('mail-b','mail.create',authorized('pip',{handle:'mailb'}));
  assert.equal(created.length,2);
  assert.notEqual(created[0].clientId,created[1].clientId);
  await request('mail-a','mail.list',authorized('pip',{inbox:'id-mailb'}));
  await request('mail-a','mail.read',authorized('lumi',{message:'example',inbox:'id-mailb'}));
  await request('mail-a','mail.send',authorized('pip',{to:'recipient@example.test',subject:'Test',text:'Approved',inbox:'id-mailb'}));
  assert.deepEqual(calls.map(c=>c.slice(0,2)),[['list','id-maila'],['read','id-maila'],['send','id-maila']]);
  await request('mail-b','mail.list',authorized('pip'));
  assert.deepEqual(calls.at(-1),['list','id-mailb']);
  // Removing the bot that created the mailbox does not delete the account mailbox.
  await request('mail-a','save',{workspace:{bots:[secondBot],groups:[],messages:[]},revision:1});
  assert.equal((await request('mail-a','status',{bot:'pip'})).email,'maila@bots.lokizenith.com');
});
test('legacy inboxes are preserved and multiple addresses require owner selection',async()=>{
  for(const uid of ['legacy-one','legacy-two']){
    await request(uid,'save',{workspace:twoBots,revision:0});
    const file=storedAccount(uid),data=JSON.parse(readFileSync(file,'utf8'));
    data.resources={[digest('lumi')]:{inbox:uid+'-one',email:uid+'1@bots.lokizenith.com',vm:'existing-vm'}};
    if(uid==='legacy-two')data.resources[digest('pip')]={inbox:uid+'-two',email:uid+'2@bots.lokizenith.com'};
    writeFileSync(file,JSON.stringify(data));
  }
  assert.equal((await request('legacy-one','status',{bot:'pip'})).email,'legacy-one1@bots.lokizenith.com');
  await request('legacy-one','mail.create',authorized('pip',{handle:'extra'}),409);
  const state=await request('legacy-two','status',{bot:'lumi'});
  assert.equal(state.email,undefined);
  assert.deepEqual(state.mailChoices,['legacy-two1@bots.lokizenith.com','legacy-two2@bots.lokizenith.com']);
  await request('legacy-two','mail.create',authorized('pip',{handle:'extra'}),409);
  await request('legacy-two','mail.select',authorized('pip',{email:'legacy-one1@bots.lokizenith.com'}),400);
  await request('legacy-two','mail.select',authorized('pip',{email:state.mailChoices[1]}));
  assert.equal((await request('legacy-two','status',{bot:'lumi'})).email,state.mailChoices[1]);
  const data=JSON.parse(readFileSync(storedAccount('legacy-two'),'utf8'));
  assert.equal(data.resources[digest('lumi')].inbox,'legacy-two-one');
  assert.equal(data.resources[digest('lumi')].vm,'existing-vm');
  assert.equal(data.resources[digest('pip')].inbox,'legacy-two-two');
  assert.equal(created.length,2,'legacy migration never provisions or deletes inboxes');
  delete process.env.AGENTMAIL_API_KEY;
  process.env.LOKIBOT_USERS='';
});
