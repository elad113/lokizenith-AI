import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,after} from 'node:test';
import express from 'express';

const dir=mkdtempSync(join(tmpdir(),'lokibot-test-'));
Object.assign(process.env,{LZ_STORAGE:'disk',LZ_DATA_DIR:dir,LZ_VAULT_DIR:join(dir,'vault'),LOKIBOT_USERS:'',ROOT_ADMIN_PASSWORD:''});
const {registerLokiBot}=await import('../src/server/lokiBot.ts');
const app=express();
app.use(express.json());
registerLokiBot(app,req=>req.get('x-lz-token')?{id:req.get('x-lz-token')}:undefined);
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
  const input={bot:'lumi',approved:true};
  await request('user3','vm.create',{...input,bot:'unknown'},400);
  await request('user3','vm.create',{...input,approved:false},400);
  for(const action of ['vm.create','mail.create','vm.run','mail.send'])await request('user3',action,input,503);
});
