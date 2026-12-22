import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {normalizeShoppingSources,normalizeShoppingPlan,estimate,looksLikeShopping} from '../public/lokibot-shopping.js';
const results=[
 {title:'Neighborhood grocery - online ordering',url:'https://grocery.example/order',snippet:'Apples US$3.25 each; pears 12.00 USD each. Order online.'},
 {title:'Other source',url:'https://read.example/article',snippet:'Price comparison'},
 {title:'Second grocery - online ordering',url:'https://second.example/order',snippet:'Apples US$4.00 each. Order online.'},
 {title:'Unsafe link',url:'javascript:alert(1)',snippet:'ignore'},
 {title:'Userinfo',url:'https://name:password@store.example/order',snippet:'ignore'},
 {title:'Duplicate',url:'https://grocery.example/order',snippet:'ignore'},
];
test('keeps sourced HTTPS pages and refuses nonliteral, ambiguous and substring prices',()=>{
 const sources=normalizeShoppingSources(results);
 assert.equal(sources.length,3);
 const items=normalizeShoppingPlan({items:[
   {name:'Apples',quantity:2,source:0,priceText:'US$3.25',alternatives:[{source:2,priceText:'US$4.00'}]},
   {name:'Pears',quantity:1,source:0,priceText:'12.00 USD'},
   {name:'Unknown',quantity:5,source:3,priceText:'US$9.99'},
   {name:'Wrong amount',quantity:1,source:0,priceText:'2.00 USD'},
   {name:'Ambiguous',quantity:1,source:0,priceText:'$3.25'},
 ]},sources);
 assert.deepEqual(items.map(i=>i.price?.value??null),[3.25,12,null,null,null]);
 assert.equal(estimate(items).unknown,3);
 assert.deepEqual(items[0].alternatives.map(a=>a.price?.value),[3.25,4]);
 assert.match(estimate(items).totals[0],/18[.,]50/);
 assert(looksLikeShopping('תכין לי רשימת קניות'));
 assert(!looksLikeShopping('explain percentages'));
});

test('LokiBot UI asks for location, recalculates, and gates merchant links behind review', {skip:!process.env.CHROME_PATH}, async()=>{
 const queries=[];
 const require=createRequire(import.meta.url);
 const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
 const server=createServer(async(req,res)=>{
   if(req.url==='/api/search'){
     let body='';for await(const chunk of req)body+=chunk;
     queries.push(JSON.parse(body).query);
     res.setHeader('content-type','application/json');return res.end(JSON.stringify({results}));
   }
   if(req.url==='/'){
     res.setHeader('content-type','text/html');
     return res.end('<!doctype html><html lang="en"><body><button id="open">Open LokiBot</button><script type="module">import {open} from "/lokibot.js";window.LZ={chat:async()=>JSON.stringify({items:[{name:"Apples",quantity:2,source:0,priceText:"US$3.25",alternatives:[{source:2,priceText:"US$4.00"}]},{name:"Bread",quantity:1,source:null,priceText:null}]})};document.querySelector("#open").onclick=open;</script></body></html>');
   }
   const file=/^\/(lokibot(?:-[\w]+)?\.(?:js|css|webp|png))$/.exec(req.url);
   if(!file){res.statusCode=404;return res.end();}
   try{
     const mime={js:'text/javascript',css:'text/css',webp:'image/webp',png:'image/png'};
     res.setHeader('content-type',mime[file[1].split('.').at(-1)]);
     res.end(await readFile(new URL('../public/'+file[1],import.meta.url)));
   }catch{res.statusCode=404;res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']});
   const page=await browser.newPage();
   await page.goto('http://127.0.0.1:'+server.address().port);
   await page.locator('#open').click();
   await page.getByRole('textbox',{name:'Message'}).fill('Make a shopping list and find grocery delivery near me');
   await page.locator('#send').click();
   await page.locator('#shop-area').fill('Holon');
   assert.equal(queries.length,0);
   await page.getByText('Search this area',{exact:true}).click();
   await page.getByText('Review selected items',{exact:true}).waitFor();
   assert.equal(queries.length,1);
   assert.match(queries[0],/Holon/);
   assert(!queries[0].includes('near me'));
   await page.locator('#shop-qty-0').fill('3');
   assert.match(await page.locator('#shop-estimate').innerText(),/9[.,]75/);
   await page.locator('#shop-offer-0').selectOption('1');
   assert.match(await page.locator('#shop-estimate').innerText(),/12[.,]00/);
   await page.locator('#shop-offer-0').selectOption('0');
   await page.locator('#shop-include-1').uncheck();
   await page.getByText('Review selected items',{exact:true}).click();
   assert.equal(await page.locator('a[href="https://grocery.example/order"]').count(),0);
   await page.getByText('Confirm list',{exact:true}).click();
   assert.equal(await page.locator('a[href="https://grocery.example/order"]').count(),1);
   assert.equal(await page.locator('a[href="https://read.example/article"]').count(),0);
   assert.equal(await page.locator('input[autocomplete="cc-number"]').count(),0);
   assert.equal(queries.length,1,'review must not submit or create external orders');
 }finally{
   await browser?.close();await new Promise(resolve=>server.close(resolve));
 }
});
