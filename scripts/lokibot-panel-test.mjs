import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readLokiBotToken,requestLokiBot} from '../public/lokibot.js';
import {mountTools} from '../public/lokibot-tools.js';

test('session lookup uses legitimate current token, then persisted session; no user-ID fallback',()=>{
  const scope=(live='',stored='',cookie='',user)=>({LZAuth:{getToken:()=>live,getUser:()=>user},localStorage:{getItem:k=>k==='lz.authToken'?stored:null},document:{cookie}});
  assert.equal(readLokiBotToken(scope('active','older','lz_token=old')),'active');
  assert.equal(readLokiBotToken(scope('','persisted')),'persisted');
  assert.equal(readLokiBotToken(scope('','','other=x; lz_token=cookie%2Dtoken')),'cookie-token');
  assert.equal(readLokiBotToken(scope('','','',{id:'not-an-auth-token'})),'');
  assert.equal(readLokiBotToken({localStorage:{getItem(){throw Error('blocked');}},document:{cookie:'lz_token=saved'}}),'saved');
});

function panel(token,state,fail){
  const calls=[],html=[];
  const tools=mountTools({$:()=>({}),sheet:{addEventListener(){},open:true},api:async(action,body)=>{
    calls.push([action,body]);
    if(fail)throw fail;
    if(action==='status')return state;
    if(action==='mail.list')return {messages:[]};
    throw Error('Unexpected provider action');
  },modal:(title,body)=>html.push([title,body]),toast(){},esc:String,token,uid:'one',bot:()=>({id:'lumi',name:'Lumi'}),list:()=>[],signIn(){}});
  return {tools,calls,html};
}
test('guest gets a specific call to sign in, no provider calls',async()=>{
  const p=panel('',null);
  await p.tools('mail');
  assert.match(p.html.at(-1)[1],/Sign in to choose your account mailbox/);
  await p.tools('vm');
  assert.match(p.html.at(-1)[1],/Sign in to connect a private Linux desktop/);
  assert.equal(p.calls.length,0);
});
test('signed-in panels distinguish disabled, needs configuration, ready create and linked mailbox',async()=>{
  const unavailable=panel('token',{access:{mail:false,vm:false,mailState:'unconfigured',vmState:'disabled'}});
  await unavailable.tools('mail');
  assert.match(unavailable.html.at(-1)[1],/not connected yet.*signed in/);
  await unavailable.tools('vm');
  assert.match(unavailable.html.at(-1)[1],/not enabled for this account/);
  const ready=panel('token',{access:{mail:true,vm:true,domain:'bots.lokizenith.com'}});
  await ready.tools('mail');
  assert.match(ready.html.at(-1)[1],/Create mailbox/);
  await ready.tools('vm');
  assert.match(ready.html.at(-1)[1],/Create computer/);
  const linked=panel('token',{access:{mail:true},email:'new@bots.lokizenith.com'});
  await linked.tools('mail');
  assert.match(linked.html.at(-1)[1],/new@bots.lokizenith.com.*Shared by your bots/);
  assert.deepEqual(linked.calls.map(c=>c[0]),['status','mail.list']);
  const expired=panel('token',null,Object.assign(Error('Bad session'),{status:401}));
  await expired.tools('mail');
  assert.match(expired.html.at(-1)[1],/session expired/);
});

test('workspace requests time out and cancel rather than hanging forever',async()=>{
  const hanging=async(_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  await assert.rejects(requestLokiBot('load',{},'test',{timeoutMs:20,fetcher:hanging}),e=>e.status===504);
  const cancel=new AbortController();
  const pending=requestLokiBot('load',{},'test',{signal:cancel.signal,timeoutMs:10000,fetcher:hanging});
  cancel.abort();
  await assert.rejects(pending);
});
