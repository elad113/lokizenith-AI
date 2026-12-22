import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {normalizeShoppingSources,normalizeShoppingPlan,estimate,looksLikeShopping,matchedShoppingImage} from '../public/lokibot-shopping.js';
const results=[
 {title:'Apples at Green Basket',url:'https://green-basket.example/products/apples',snippet:'Apples US$3.25 each. Order online.'},
 {title:'Apples at Fresh Corner',url:'https://fresh-corner.example/products/apples',snippet:'Apples US$2.75 each. Order online.',thumbnail:'javascript:alert(1)'},
 {title:'Sourdough loaf at Fresh Corner',url:'https://fresh-corner.example/products/sourdough',snippet:'Sourdough loaf 5.00 USD each. Order online.',thumbnail:'https://cdn.fresh-corner.example/bread.jpg'},
 {title:'Oat milk at Family Foods',url:'https://family-foods.example/products/oat-milk',snippet:'Oat milk online ordering.',thumbnail:'https://cdn.family-foods.example/missing.jpg'},
 {title:'Unsafe link',url:'javascript:alert(1)',snippet:'ignore'},
 {title:'Private host',url:'https://127.0.0.1/product',snippet:'ignore'},
 {title:'Userinfo',url:'https://name:password@store.example/order',snippet:'ignore'},
];
const model={items:[
 {name:'Apples',quantity:2,source:0,priceText:'US$3.25',alternatives:[{source:1,priceText:'US$2.75'}]},
 {name:'Sourdough loaf',quantity:1,source:2,priceText:'5.00 USD'},
 {name:'Oat milk',quantity:1,source:3,priceText:null},
]};
test('offers, literal unit quotes, and image metadata validated',()=>{
 const sources=normalizeShoppingSources(results);
 assert.equal(sources.length,4);
 assert.equal(sources[1].image,null);
 assert.equal(sources[2].image,'https://cdn.fresh-corner.example/bread.jpg');
 assert.equal(matchedShoppingImage(sources[0],[
   {page:'https://green-basket.example/products/apples?id=other',thumb:'https://images.example/wrong.jpg'},
   {page:sources[0].url,thumb:'https://127.0.0.1/pixel.png'},
   {page:sources[0].url,thumb:'https://images.example/wrong.svg'},
   {page:sources[0].url+'?utm_source=search',thumb:'https://images.example/apples.jpg'},
 ]),'https://images.example/apples.jpg');
 const items=normalizeShoppingPlan({items:[
   ...model.items,
   {name:'Wrong amount',quantity:1,source:2,priceText:'0.00 USD'},
   {name:'Ambiguous',quantity:1,source:0,priceText:'$3.25'},
 ]},sources);
 assert.deepEqual(items.map(i=>i.price?.value??null),[3.25,5,null,null,null]);
 assert.equal(items[0].alternatives.length,2);
 assert.equal(estimate(items).unknown,3);
 assert.match(estimate(items).totals[0],/11[.,]50/);
 assert(looksLikeShopping('תכין לי רשימת קניות'));
 assert(!looksLikeShopping('explain percentages'));
});

test('real inline chat flow on desktop and mobile', {skip:!process.env.CHROME_PATH}, async()=>{
 const queries=[],imageQueries=[],preview=process.env.LOKI_SHOP_PREVIEW_DIR;
 const require=createRequire(import.meta.url);
 const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a19sAAAAASUVORK5CYII=','base64');
 if(preview)await mkdir(preview,{recursive:true});
 const assets=preview?await Promise.all(['apples.jpg','sourdough.jpg'].map(f=>readFile(join(preview,f)).catch(()=>pixel))):[pixel,pixel];
 const server=createServer(async(req,res)=>{
   if(req.url==='/api/search'){
     let body='';for await(const chunk of req)body+=chunk;
     queries.push(JSON.parse(body).query);
     res.setHeader('content-type','application/json');return res.end(JSON.stringify({results}));
   }
   if(req.url.startsWith('/api/images/find?')){
     imageQueries.push(new URL(req.url,'http://localhost').searchParams.get('q'));
     res.setHeader('content-type','application/json');return res.end(JSON.stringify({images:[
       {page:'https://green-basket.example/products/pears',thumb:'https://cdn.green-basket.example/wrong.jpg'},
       {page:results[0].url,thumb:'https://cdn.green-basket.example/apples.jpg'},
     ]}));
   }
   if(req.url==='/'){
     res.setHeader('content-type','text/html');
     return res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body><button id="open">Open LokiBot</button><script type="module">import {open} from "/lokibot.js";window.LZ={chat:async()=>'+JSON.stringify(JSON.stringify(model))+'};document.querySelector("#open").onclick=open;</script></body></html>');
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
   for(const [label,size] of [['desktop',{width:1280,height:900}],['mobile',{width:390,height:844}]]){
     const page=await browser.newPage({viewport:size});
     const screenshot=async name=>{
       if(!preview)return;
       await page.screenshot({path:join(preview,label+'-'+name+'.png'),animations:'disabled'});
       if(label==='desktop')await page.waitForTimeout(name==='5-handoff'?2000:1450);
     };
     await page.route('https://cdn.**/*',route=>{
       const url=route.request().url();
       if(url.endsWith('/apples.jpg'))return route.fulfill({contentType:assets[0]===pixel?'image/png':'image/jpeg',body:assets[0]});
       if(url.endsWith('/bread.jpg'))return route.fulfill({contentType:assets[1]===pixel?'image/png':'image/jpeg',body:assets[1]});
       return route.fulfill({status:404});
     });
     await page.goto('http://127.0.0.1:'+server.address().port);
     await page.locator('#open').click();
     if(preview)await page.evaluate(()=>{
       const n=document.createElement('div');
       n.textContent='UI PREVIEW  /  SAMPLE STORES & PRICES';
       n.style.cssText='position:fixed;top:7px;right:7px;padding:5px 8px;background:#293021;color:#e4ef9f;z-index:999999;border-radius:6px;font:700 10px system-ui;letter-spacing:1px;pointer-events:none';
       document.querySelector('dialog').append(n);
     });
     let cdp,frames=[],pendingFrames=[];
     if(preview&&label==='desktop'){
       cdp=await page.context().newCDPSession(page);
       await mkdir(join(preview,'frames'),{recursive:true});
       cdp.on('Page.screencastFrame',event=>{
         cdp.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});
         if(!event.metadata.timestamp)return;
         const name='capture-'+String(frames.length).padStart(5,'0')+'.jpg';
         frames.push({name,time:event.metadata.timestamp});
         pendingFrames.push(writeFile(join(preview,'frames',name),Buffer.from(event.data,'base64')));
       });
       await cdp.send('Page.startScreencast',{format:'jpeg',quality:86,maxWidth:1280,maxHeight:900,everyNthFrame:2});
     }
     await page.getByRole('textbox',{name:'Message'}).fill('Make a shopping list and find grocery delivery near me: apples, sourdough, and oat milk');
     await page.locator('#send').click();
     await page.locator('#shop-area').fill('Holon');
     assert.equal(queries.length,label==='desktop'?0:1);
     await screenshot('1-location');
     await page.getByRole('button',{name:'Search this area'}).click();
     const shop=page.locator('#stream .lz-shop-draft');
     await shop.getByRole('button',{name:'Review list'}).waitFor();
     assert.equal(await page.locator('#sheet[open]').count(),0);
     assert.match(queries.at(-1),/Holon/);
     assert(!queries.at(-1).includes('near me'));
     assert(imageQueries.every(q=>!q.includes('Holon')));
     assert.equal(await shop.locator('.lz-shop-product').count(),3);
     const loaded=await shop.locator('img').evaluateAll(async images=>{
       for(const i of images)i.loading='eager';
       await Promise.allSettled(images.map(i=>i.decode()));
       return images.filter(i=>i.naturalWidth>0).length;
     });
     assert.equal(loaded,2);
     assert.equal(await shop.getByText('No source photo',{exact:true}).count(),1);
     assert(!await shop.locator('img[src*="wrong"]').count());
     assert(await shop.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
     await shop.evaluate(e=>e.scrollIntoView({block:'start'}));
     await shop.locator('img.lz-shop-photo-ready').nth(1).waitFor();
     if(preview)await page.waitForTimeout(350);
     await screenshot('2-products');
     await shop.getByText('Compare 2 offers',{exact:true}).click();
     await shop.getByRole('radio',{name:/fresh-corner\.example/}).check();
     await shop.getByRole('button',{name:'Increase Apples quantity'}).click();
     assert.match(await shop.locator('[data-totals]').innerText(),/13[.,]25/);
     await screenshot('3-compare');
     await shop.getByRole('checkbox',{name:'Include Oat milk'}).uncheck();
     await shop.getByRole('button',{name:'Review list'}).click();
     assert.equal(await shop.locator('a').count(),0);
     await screenshot('4-review');
     await shop.getByRole('button',{name:'Confirm & show links'}).click();
     assert.equal(await shop.locator('a[href="https://fresh-corner.example/products/apples"]').count(),1);
     assert.equal(await shop.locator('a[href="https://green-basket.example/products/apples"]').count(),0);
     assert.equal(await shop.locator('input[autocomplete="cc-number"]').count(),0);
     await screenshot('5-handoff');
     if(cdp){
       await cdp.send('Page.stopScreencast');
       await Promise.all(pendingFrames);
       await writeFile(join(preview,'frames','frames.json'),JSON.stringify(frames));
     }
     if(label==='mobile')await page.getByRole('button',{name:'Chats',exact:true}).click();
     await page.locator('[data-room=pip]').click();
     assert.equal(await shop.count(),0);
     if(label==='mobile')await page.getByRole('button',{name:'Chats',exact:true}).click();
     await page.locator('[data-room=lumi]').click();
     assert.equal(await shop.getByText('Ready to shop',{exact:true}).count(),1);
     await page.close();
   }
   assert.equal(queries.length,2,'opening and reviewing plans does not submit merchant orders');
 }finally{
   await browser?.close();await new Promise(resolve=>server.close(resolve));
 }
});
