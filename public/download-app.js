/* Lokizenith Get App — standalone computer + phone apps, separate update channel. */
(function(){
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let deferredInstall=null, manifestCache=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;const b=document.getElementById('daInstallBtn');if(b)b.hidden=false;});
window.addEventListener('appinstalled',()=>{deferredInstall=null;const s=document.getElementById('daUpdateStatus');if(s)s.textContent='Lokizenith הותקן כאפליקציה עצמאית ✓';});
function detectNative(){
  const d=window.LokizenithDesktop,a=window.LokizenithAndroid||window.LokizenithApp,ua=navigator.userAgent||'';
  if(d&&typeof d==='object')return{kind:'desktop',bridge:d,version:d.version||''};
  if(a&&typeof a==='object')return{kind:'android',bridge:a,version:a.version||(a.getVersion&&a.getVersion())||''};
  if(/LokizenithAI-Desktop\//i.test(ua))return{kind:'desktop',version:(ua.match(/LokizenithAI-Desktop\/([\d.]+)/)||[])[1]||''};
  if(/LokizenithAI-Android\//i.test(ua))return{kind:'android',version:(ua.match(/LokizenithAI-Android\/([\d.]+)/)||[])[1]||''};
  if(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)return{kind:'pwa',version:localStorage.getItem('lz.app.version')||''};
  if(navigator.standalone)return{kind:'pwa',version:localStorage.getItem('lz.app.version')||''};
  return null;
}
function fmt(n){n=Number(n)||0;if(!n)return'';return n>1048576?(n/1048576).toFixed(1)+' MB':Math.round(n/1024)+' KB';}
function cmpVer(a,b){const x=String(a||'0').split('.').map(Number),y=String(b||'0').split('.').map(Number);for(let i=0;i<3;i++){if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0);}return 0;}
async function fetchManifest(){
  for(const u of ['/api/app-version','/app-version.json']){try{const r=await fetch(u,{cache:'no-store'});if(r.ok){manifestCache=await r.json();return manifestCache;}}catch(_){}}
  manifestCache={version:'1.1.0',downloads:{windows:{file:'Lokizenith-AI-Setup-1.1.0.exe',url:'https://storage.googleapis.com/lokizenith-ai-app-downloads/Lokizenith-AI-Setup-1.1.0.exe'},android:{file:'Lokizenith-AI-1.0.0.apk',url:'https://storage.googleapis.com/lokizenith-ai-app-downloads/Lokizenith-AI-1.0.0.apk',version:'1.0.0'}},desktopFeatures:[]};
  return manifestCache;
}
function attachNativeFiles(list){
  const input=document.getElementById('fileInput');if(!input||!list||!list.length)return 0;
  try{const dt=new DataTransfer();for(const f of list){const bin=Uint8Array.from(atob(f.base64||f.data||''),c=>c.charCodeAt(0));dt.items.add(new File([bin],f.name||'file',{type:f.type||'application/octet-stream'}));}input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return list.length;}catch(e){return 0;}
}
async function openDesktopFiles(){const d=window.LokizenithDesktop;if(d&&d.openLocalFiles){const f=await d.openLocalFiles();if(f&&f.length)attachNativeFiles(f);}}
async function checkUpdate(manifest){
  const st=document.getElementById('daUpdateStatus'),btn=document.getElementById('daUpdateBtn');
  if(st)st.textContent='בודק עדכון בערוץ האפליקציה הנפרד…';if(btn)btn.disabled=true;
  try{
    const m=manifest||await fetchManifest();const native=detectNative();
    const latest=m.version||'1.0.0',current=(native&&native.version)||localStorage.getItem('lz.app.version')||'';
    let swUpdated=false;
    if('serviceWorker' in navigator){const reg=await navigator.serviceWorker.getRegistration('/');if(reg){await reg.update();if(reg.waiting){reg.waiting.postMessage({type:'SKIP_WAITING'});swUpdated=true;}}}
    if(native&&native.bridge&&typeof native.bridge.checkForUpdates==='function'){await native.bridge.checkForUpdates();}
    if(current&&cmpVer(latest,current)>0){if(st)st.innerHTML='יש גרסה חדשה: <b>v'+esc(latest)+'</b> (מותקן v'+esc(current)+'). הורידו שוב בכפתור המתאים — האפליקציה מתעדכנת בנפרד מהדפדפן.';}
    else if(swUpdated){if(st)st.textContent='עדכון האפליקציה הורד וייכנס לתוקף בפתיחה הבאה ✓';}
    else{if(st)st.textContent='האפליקציה מעודכנת ✓ גרסה v'+latest+' · ערוץ עדכון נפרד מהאתר';localStorage.setItem('lz.app.version',latest);}
  }catch(e){if(st)st.textContent='בדיקת העדכון נכשלה — נסו שוב כשיש חיבור.';}
  if(btn)btn.disabled=false;
}
function render(root,m){
  const native=detectNative(),win=m.downloads.windows,and=m.downloads.android,lin=m.downloads.linux||{};
  const ua=navigator.userAgent||'',isIOS=/iPhone|iPad|iPod/i.test(ua),isAndroid=/Android/i.test(ua);
  const feats=(m.desktopFeatures&&m.desktopFeatures.length?m.desktopFeatures:['חלון עצמאי בלי לשוניות דפדפן','סמל Lokizenith במסך הבית / שולחן העבודה','עדכון אפליקציה נפרד מהאתר','עבודה אופליין ומטמון','התראות ושיתוף מסך','אותו חשבון וצ׳אטים כמו באתר']);
  root.innerHTML=`
  <div class="da-hero">
    <img class="da-icon" src="/media/icon-512.png" alt="Lokizenith" width="96" height="96">
    <div class="da-kicker">Lokiz Studios · אפליקציה עצמאית</div>
    <h1>Get App — Lokizenith</h1>
    <p>האתר עצמו כאפליקציה לטלפון ולמחשב, אותו עיצוב בדיוק, עם יכולות מכשיר נוספות. LokiSky זמין רק באפליקציית המחשב.</p>
    <div class="da-ver"><span class="da-chip">גרסה v${esc(m.version||'1.1.0')}</span><span class="da-chip">${native?'אתם כבר באפליקציה':'האתר עצמו, כאפליקציה'}</span><span class="da-chip">עדכון עצמאי</span></div>
    <div class="da-two">
      <a class="da-dl da-computer" id="daComputerBtn" href="${esc(win.url)}" download="${esc(win.file||'Lokizenith-AI-Setup.exe')}">הורדה למחשב<small>Windows v${esc(win.version||m.version||'')} ${esc(fmt(win.sizeBytes))}</small></a>
      <a class="da-dl da-linux" id="daLinuxBtn" href="${esc(lin.url||'')}" download="${esc(lin.file||'Lokizenith-AI-Linux.tar.gz')}">הורדה ל־Linux<small>Linux v${esc(lin.version||m.version||'')} ${esc(fmt(lin.sizeBytes))}</small></a>
      <a class="da-dl da-phone" id="daPhoneBtn" href="${esc(and.url)}" download="${esc(and.file||'Lokizenith-AI.apk')}">הורדה לטלפון<small>Android APK v${esc(and.version||m.version||'')} ${esc(fmt(and.sizeBytes))}</small></a>
    </div>
    <button type="button" class="da-install" id="daInstallBtn" ${deferredInstall?'':'hidden'}>התקן כאפליקציה במכשיר הזה</button>
    ${isIOS?'<p class="da-note">באייפון: Safari ← שיתוף ← «הוסף למסך הבית» — יופיע סמל Lokizenith כאפליקציה עצמאית.</p>':''}
    ${isAndroid&&!native?'<p class="da-note">באנדרואיד אפשר גם: תפריט Chrome ← «התקן אפליקציה».</p>':''}
  </div>
  <section class="da-update">
    <div><h3>עדכון האפליקציה</h3><p id="daUpdateStatus">האפליקציה בודקת ומתעדכנת בנפרד מהדפדפן ומהאתר.</p></div>
    <button type="button" id="daUpdateBtn">בדוק עדכון עכשיו</button>
  </section>
  <div class="da-grid">
    <article class="da-card"><h2>מחשב</h2><p>האתר עצמו בחלון Windows עם סמל Lokizenith, מגש מערכת, קיצורי מקלדת, קבצים מקומיים, שיתוף מסך ו־LokiSky צף מעל כל האפליקציות.</p><div class="da-meta">v${esc(win.version||m.version||'')} · ${esc(win.file||'')} ${esc(fmt(win.sizeBytes))}</div><a class="da-dl" href="${esc(win.url)}" download="${esc(win.file||'')}">הורדה למחשב</a></article>
    <article class="da-card"><h2>Linux</h2><p>האתר עצמו כאפליקציית Linux עם סמל Lokizenith, מגש מערכת, קיצורי מקלדת ו־LokiSky צף מעל כל האפליקציות. שליטת LokiSky ב־Linux דורשת xdotool.</p><div class="da-meta">v${esc(lin.version||m.version||'')} · ${esc(lin.file||'')} ${esc(fmt(lin.sizeBytes))}</div><a class="da-dl" href="${esc(lin.url||'')}" download="${esc(lin.file||'')}">הורדה ל־Linux</a></article>
    <article class="da-card"><h2>טלפון</h2><p>האתר עצמו כ־APK לאנדרואיד עם סמל Lokizenith במסך הבית, מסך מלא, התראות ושיתוף מסך. בלי LokiSky בטלפון.</p><div class="da-meta">v${esc(and.version||m.version||'')} · ${esc(and.file||'')} ${esc(fmt(and.sizeBytes))}</div><a class="da-dl" href="${esc(and.url)}" download="${esc(and.file||'')}">הורדה לטלפון</a></article>
  </div>
  <section class="da-features"><h3>מה יש באפליקציה</h3><ul>${feats.map(f=>'<li><span>✦</span><span>'+esc(f)+'</span></li>').join('')}</ul></section>
  <section class="da-safety"><h3>התקנה</h3><p><strong>מחשב:</strong> הורידו, פתחו את המתקין. אם Windows SmartScreen מופיע: More info ← Run anyway.</p><p><strong>טלפון:</strong> הורידו APK, אשרו «התקנה ממקור זה». באייפון התקינו למסך הבית מ־Safari כנ״ל.</p></section>`;
  const ib=document.getElementById('daInstallBtn');
  if(ib)ib.onclick=async()=>{if(!deferredInstall)return;deferredInstall.prompt();const c=await deferredInstall.userChoice.catch(()=>null);if(c&&c.outcome==='accepted')ib.hidden=true;deferredInstall=null;};
  const ub=document.getElementById('daUpdateBtn');if(ub)ub.onclick=()=>checkUpdate(m);
}
async function onShow(){const root=document.getElementById('downloadAppView');if(!root)return;if(!root.dataset.ready)root.innerHTML='<div class="da-hero"><h1>Get App</h1><p>טוען…</p></div>';try{render(root,await fetchManifest());root.dataset.ready='1';}catch(e){root.innerHTML='<div class="da-hero"><h1>Get App</h1><p>הטעינה נכשלה, נסו שוב.</p></div>';}}
function applyNativeChrome(){
  const native=detectNative();
  document.body.classList.toggle('lz-native-app',!!native);
  document.body.classList.toggle('lz-native-desktop',!!(native&&native.kind==='desktop'));
  document.body.classList.toggle('lz-native-android',!!(native&&native.kind==='android'));
  document.body.classList.toggle('lz-standalone-app',!!(native&&native.kind==='pwa'));
  if(native&&native.kind==='desktop'&&window.LokizenithDesktop&&!document.getElementById('daNativeFileBtn')){
    const host=document.getElementById('fileInput')&&document.getElementById('fileInput').parentElement;
    if(host){const b=document.createElement('button');b.type='button';b.id='daNativeFileBtn';b.className='icon-btn da-native-file';b.title='Open local files (Windows app)';b.textContent='';b.style.display='inline-flex';b.onclick=openDesktopFiles;host.appendChild(b);}
  }
}
function init(){applyNativeChrome();}
window.LZDownloadApp={onShow,init,detectNative,attachNativeFiles,openDesktopFiles,fetchManifest,checkUpdate};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
