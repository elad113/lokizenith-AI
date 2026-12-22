import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
test('signed-in workspace shows an animated connection state, safely retries, and opens saved bots', {skip:!process.env.CHROME_PATH},async()=>{
 let loads=0,saves=0,release;
 const firstResponse=new Promise(r=>{release=r;});
 const workspace={bots:[{id:'saved',name:'SavedBot',kind:'heart',color:'#ff6193',hat:'none',skills:'Read'}],groups:[],messages:[]};
 const server=createServer(async(req,res)=>{
   if(req.url==='/api/lokibot'){
     let raw='';for await(const chunk of req)raw+=chunk;
     const body=JSON.parse(raw);assert.equal(req.headers['x-lz-token'],'fixture-token');
     res.setHeader('content-type','application/json');
     if(body.action==='save'){saves++;return res.end(JSON.stringify({revision:2}));}
     if(body.action==='load'){
       loads++;
       if(loads===1){await firstResponse;res.statusCode=503;return res.end(JSON.stringify({error:'Temporary service issue'}));}
       return res.end(JSON.stringify({revision:1,accountId:'test-account',workspace}));
     }
     return res.end(JSON.stringify({access:{mail:true,vm:true}}));
   }
   if(req.url==='/'){
      res.setHeader('content-type','text/html');return res.end('<!doctype html><button id="open">Open</button><script type="module">import {open} from "/lokibot.js";window.LZAuth={getToken:()=>"fixture-token"};document.getElementById("open").onclick=open;</script>');
   }
   const file=/^\/(lokibot(?:-[\w]+)?\.(?:js|css|webp|png))$/.exec(req.url);
   if(!file){res.statusCode=404;return res.end();}
   try{const mime={js:'text/javascript',css:'text/css',webp:'image/webp',png:'image/png'};res.setHeader('content-type',mime[file[1].split('.').at(-1)]);res.end(await readFile(new URL('../public/'+file[1],import.meta.url)));}
   catch{res.statusCode=404;res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']});
   const page=await browser.newPage();
   await page.goto('http://127.0.0.1:'+server.address().port);
   await page.locator('#open').click();
   await page.getByRole('progressbar',{name:'Loading workspace'}).waitFor();
   await page.getByText('Connecting to your workspace…').waitFor();
   assert.equal(await page.locator('.boot-orbit span').evaluate(el=>getComputedStyle(el).animationName),'boot-spin');
   release();
   await page.getByRole('textbox',{name:'Message'}).waitFor();
   assert.equal(loads,2);assert.equal(saves,0,'never overwrite a saved workspace');
   assert.match(await page.locator('main .title').innerText(),/SavedBot/);
   assert.equal(await page.getByRole('progressbar',{name:'Loading workspace'}).count(),0);
 }finally{release();await browser?.close();await new Promise(r=>server.close(r));}
});
