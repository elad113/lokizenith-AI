import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { invitationVerifiedEmail, registerAdminInvitations, firestoreAdminInvitationStore } from '../src/server/adminInvitations.ts';
import { ADMIN_EMAIL_LOWER, accountForSession, isRootAdminAccount, hasAdminAccess } from '../src/utils/authQuota.ts';
import { invitationControls } from '../public/admin-invitations.js';

const origin = 1_900_000_000_000;
function memory() {
  const records = new Map(), events = [];
  let lock = Promise.resolve();
  return { records, events,
    async read(uid){return records.get(uid)||null;},
    transition(uid,change){
      const run=lock.then(()=>{
        const {next,event}=change(records.get(uid)||null);
        records.set(uid,next);events.push(event);
      });
      lock=run.catch(()=>{});
      return run;
    },
  };
}
function fixture(storage){
  let time=origin;
  const people={
    owner:{uid:'owner',verifiedEmail:'',verifiedOwner:true,sessionCreatedAt:origin},
    oldOwner:{uid:'owner',verifiedEmail:'',verifiedOwner:true,sessionCreatedAt:origin-30*60_000},
    alice:{uid:'account-alice',verifiedEmail:'alice@example.com',verifiedOwner:false,sessionCreatedAt:origin},
    bob:{uid:'account-bob',verifiedEmail:'bob@example.com',verifiedOwner:false,sessionCreatedAt:origin},
    unverified:{uid:'account-alice',verifiedEmail:'',verifiedOwner:false,sessionCreatedAt:origin},
    changed:{uid:'account-alice',verifiedEmail:'new@example.com',verifiedOwner:false,sessionCreatedAt:origin},
  };
  const app=express();app.use(express.json());
  registerAdminInvitations(app,{
    authenticate:req=>people[req.get('x-lz-token')]||null,
    targetByVerifiedEmail:email=>Object.values(people).find(u=>u.verifiedEmail===email)||null,
    storage:()=>storage,overview:()=>({accounts:12,online:4,notAllowed:'fake-secret'}),
    now:()=>time,
  });
  app.get('/admin-invitations.js',async (_req,res)=>{
    res.type('text/javascript').send(await readFile(new URL('../public/admin-invitations.js',import.meta.url),'utf8'));
  });
  app.get('/ui',(_req,res)=>res.type('text/html').send(`<!doctype html><main id="codesModal"><div id="panel"></div></main>
    <script type="module">
      import {mountAdminInvitationPanel} from '/admin-invitations.js';
      const identity=new URLSearchParams(location.search).get('fixture');
      mountAdminInvitationPanel(document.getElementById('panel'),async (path,opts)=>{
        const response=await fetch(path,{...opts,headers:{'Content-Type':'application/json','x-lz-token':identity}});
        const json=await response.json();if(!response.ok)throw Error(json.error);return json;
      });
    </script>`));
  const server=app.listen(0,'127.0.0.1');
  return {
    async url(){
      if(!server.listening)await new Promise(r=>server.once('listening',r));
      return 'http://127.0.0.1:'+server.address().port;
    },
    async call(route,identity,body,headers={}){
      if(!server.listening)await new Promise(r=>server.once('listening',r));
      const requestHeaders={...headers,...(identity?{'x-lz-token':identity}:{}),...(body!==undefined?{'content-type':'application/json'}:{})};
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/admin-invitations/'+route,{
        method:body===undefined?'GET':'POST',headers:requestHeaders,body:body===undefined?undefined:JSON.stringify(body),
      });
      return {status:res.status,cache:res.headers.get('cache-control'),data:await res.json()};
    },
    advance:ms=>{time+=ms;},close:()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())),
  };
}

test('server authorizes only verified recent owner issuance, verified recipients; UI discloses controls correctly',async()=>{
  const f=fixture(memory());
  try{
    const target={email:'alice@example.com',verifiedOwner:true,role:'admin',isAdmin:true};
    assert.equal((await f.call('issue',null,target)).status,401);
    assert.equal((await f.call('issue','alice',target)).status,403);
    assert.equal((await f.call('issue','oldOwner',target)).status,403);
    assert.equal((await f.call('issue','owner',target,{'sec-fetch-site':'cross-site'})).status,401);
    assert.equal((await f.call('issue','owner',{email:'nonexistent@example.com'})).status,400);
    assert.equal((await f.call('redeem','unverified',{code:'not-a-code'})).status,403);
    assert.equal((await f.call('redeem','alice',{code:'static-placeholder'})).status,400);
    assert.equal((await f.call('overview','alice')).status,403);
    const ownerStatus=await f.call('status','owner');
    assert.equal(ownerStatus.cache,'private, no-store');
    assert.deepEqual(invitationControls(ownerStatus.data),{issue:true,revoke:true,redeem:false,overview:false});
    assert.deepEqual(invitationControls((await f.call('status','alice')).data),{issue:false,revoke:false,redeem:true,overview:false});
    assert.deepEqual(invitationControls((await f.call('status','unverified')).data),{issue:false,revoke:false,redeem:false,overview:false});
    const proof={email:'alice@example.com'};
    assert.equal(invitationVerifiedEmail({email:' ALICE@example.com ',emailVerified:true,adminInviteEmailProof:proof}),'alice@example.com');
    assert.equal(invitationVerifiedEmail({email:'alice@example.com',emailVerified:true}),'');
    assert.equal(invitationVerifiedEmail({email:'changed@example.com',emailVerified:true,adminInviteEmailProof:proof}),'');
    assert.equal(invitationVerifiedEmail({googleEmail:'alice@example.com',googleId:'expected',adminInviteEmailProof:{...proof,googleSubject:'expected'}}),'alice@example.com');
    assert.equal(invitationVerifiedEmail({googleEmail:'alice@example.com',googleId:'other',adminInviteEmailProof:{...proof,googleSubject:'expected'}}),'');
    assert.equal(invitationVerifiedEmail({email:'alice@example.com',emailVerified:false,googleEmail:'alice@example.com'}),'');
    const ownerAccount={username:'EladBenczel',googleEmail:ADMIN_EMAIL_LOWER,googleId:'expected-google-subject'};
    assert.equal(isRootAdminAccount(accountForSession(ownerAccount,'expected-google-subject')),true);
    assert.equal(hasAdminAccess(accountForSession(ownerAccount,'expected-google-subject')),true);
    assert.equal(isRootAdminAccount(accountForSession(ownerAccount,'wrong-subject')),false);
    assert.equal(hasAdminAccess(accountForSession(ownerAccount)),false);
  }finally{await f.close();}
});

test('hashed storage, expiry, recipient binding, race, replay, revocation and limited response',async()=>{
  const persistence=memory(), f=fixture(persistence);
  try{
    const issued=await f.call('issue','owner',{email:'alice@example.com'});
    assert.equal(issued.status,201);
    const a=issued.data.code;
    assert.match(a,/^LZAI_[A-Za-z0-9_-]{43}$/);
    const stored=persistence.records.get('account-alice');
    assert.equal(stored.digest,createHash('sha256').update(a).digest('hex'));
    assert(!JSON.stringify(persistence.events).includes(a));
    assert(!JSON.stringify(stored).includes(a));
    assert.equal((await f.call('redeem','bob',{code:a})).status,400);
    assert.equal((await f.call('redeem','changed',{code:a})).status,400);
    assert.equal((await f.call('issue','owner',{email:'alice@example.com'})).status,429);
    f.advance(32_000);
    const replacement=await f.call('issue','owner',{email:'alice@example.com'});
    assert.equal(replacement.status,201);
    const b=replacement.data.code;
    assert.notEqual(b,a);
    assert.equal((await f.call('redeem','alice',{code:a})).status,400);
    f.advance(10*60_000);
    assert.equal((await f.call('redeem','alice',{code:b})).status,400);
    const next=await f.call('issue','owner',{email:'alice@example.com'});
    assert.equal(next.status,201);
    const c=next.data.code;
    const race=await Promise.all([f.call('redeem','alice',{code:c}),f.call('redeem','alice',{code:c})]);
    assert.deepEqual(race.map(r=>r.status).sort((x,y)=>x-y),[200,400]);
    assert.equal((await f.call('redeem','alice',{code:c})).status,400);
    assert.equal(persistence.records.get('account-alice').digest,null);
    assert.equal((await f.call('overview','bob')).status,403);
    assert.equal((await f.call('overview','changed')).status,403);
    const stats=await f.call('overview','alice');
    assert.deepEqual(stats.data,{scope:'overview:read',accounts:12,online:4});
    assert.equal(invitationControls((await f.call('status','alice')).data).overview,true);
    assert.equal((await f.call('issue','alice',{email:'bob@example.com'})).status,403);
    assert.equal((await f.call('revoke','alice',{email:'alice@example.com'})).status,403);
    assert.equal((await f.call('issue','owner',{email:'alice@example.com'})).status,409);
    assert.equal((await f.call('revoke','owner',{email:'alice@example.com'})).status,200);
    assert.equal((await f.call('overview','alice')).status,403);
    assert.equal((await f.call('redeem','alice',{code:c})).status,400);
    assert.deepEqual(persistence.events.map(e=>e.kind),['issued','issued','issued','redeemed','revoked']);
    assert(!JSON.stringify(persistence.events).includes('digest'));
  }finally{await f.close();}
});

test('unavailable durable storage fails closed',async()=>{
  const f=fixture(null);
  try{
    assert.equal((await f.call('overview','alice')).status,503);
    assert.equal((await f.call('issue','owner',{email:'alice@example.com'})).status,503);
  }finally{await f.close();}
});

const emulator=process.env.FIRESTORE_EMULATOR_HOST;
const demoProject=process.env.GCLOUD_PROJECT;
const safeEmulator=!!/^(?:127\.0\.0\.1|localhost):\d+$/.test(emulator||'') && /^demo-/.test(demoProject||'');
test('real local Firestore transaction commits exactly one redemption across service replicas', {skip:!safeEmulator},async()=>{
  const {initializeApp,deleteApp}=await import('firebase-admin/app');
  const {getFirestore}=await import('firebase-admin/firestore');
  const isolate=demoProject+'-'+randomUUID().slice(0,8);
  const sdkA=initializeApp({projectId:isolate},'invite-a-'+isolate),sdkB=initializeApp({projectId:isolate},'invite-b-'+isolate);
  const dbA=getFirestore(sdkA),dbB=getFirestore(sdkB);
  const serviceA=fixture(firestoreAdminInvitationStore(dbA)),serviceB=fixture(firestoreAdminInvitationStore(dbB));
  try{
    const response=await serviceA.call('issue','owner',{email:'alice@example.com'});
    assert.equal(response.status,201);
    const code=response.data.code;
    const race=await Promise.all([serviceA.call('redeem','alice',{code}),serviceB.call('redeem','alice',{code})]);
    assert.deepEqual(race.map(r=>r.status).sort((x,y)=>x-y),[200,400]);
    assert.equal((await serviceB.call('overview','alice')).status,200);
    const audit=await dbA.collection('lz_admin_invitation_audit').get();
    assert.equal(audit.size,2);
    assert(!JSON.stringify(audit.docs.map(d=>d.data())).includes(code));
    assert.equal((await serviceA.call('revoke','owner',{email:'alice@example.com'})).status,200);
    assert.equal((await serviceB.call('overview','alice')).status,403);
  }finally{
    await Promise.all([serviceA.close(),serviceB.close(),dbA.terminate(),dbB.terminate()]);
    await Promise.all([deleteApp(sdkA),deleteApp(sdkB)]);
  }
});

test('actual browser creates and redeems an Admin Dev Code without elevating legacy controls', {skip:!process.env.CHROME_PATH},async()=>{
  const fixtureServer=fixture(memory());
  const {chromium}=await import('playwright-core');
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
    const base=await fixtureServer.url();
    const owner=await browser.newPage(),alice=await browser.newPage(),bob=await browser.newPage();
    await owner.goto(base+'/ui?fixture=owner');
    await owner.getByLabel('Recipient’s verified email').fill('alice@example.com');
    await owner.getByRole('button',{name:'Create Dev Code'}).click();
    const input=owner.getByLabel('One-time Dev Code');
    await input.waitFor();
    const value=await input.inputValue();
    assert.match(value,/^LZAI_[A-Za-z0-9_-]{43}$/);
    await bob.goto(base+'/ui?fixture=bob');
    assert.equal(await bob.getByRole('button',{name:'Create Dev Code'}).count(),0);
    await bob.getByLabel('One-time Dev Code').fill(value);
    await bob.getByRole('button',{name:'Redeem Dev Code'}).click();
    await bob.getByText('This invitation is invalid, expired, or already used.',{exact:true}).waitFor();
    await alice.goto(base+'/ui?fixture=alice');
    await alice.getByLabel('One-time Dev Code').fill(value);
    await alice.getByRole('button',{name:'Redeem Dev Code'}).click();
    await alice.getByRole('button',{name:'Open Admin Overview'}).click();
    await alice.getByText('Accounts: 12 · Online now: 4',{exact:true}).waitFor();
    assert.equal(await alice.getByRole('button',{name:'Create Dev Code'}).count(),0);
    assert(!(await alice.locator('body').innerText()).includes(value));
    owner.on('dialog',dialog=>dialog.accept());
    await owner.getByRole('button',{name:'Revoke invitation or access'}).click();
    await owner.getByText('Invitation or access revoked.',{exact:true}).waitFor();
    await alice.getByRole('button',{name:'Open Admin Overview'}).click();
    await alice.getByText('An active overview invitation is required.',{exact:true}).waitFor();
    assert.equal(await alice.getByText('Accounts: 12 · Online now: 4',{exact:true}).isVisible(),false);
  }finally{await browser?.close();await fixtureServer.close();}
});
