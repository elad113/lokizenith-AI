/* Lokizenith Places & Navigation — keyless (OpenStreetMap data). Made by Lokiz Studios.
   Location → nearby places (Overpass mirrors → Nominatim → Photon) → ranked cards → route map. */
(function(){
'use strict';
const A = window.App, {$, $$, el, esc} = A;
const S = () => A.settings();
const t = s => window.I18N ? I18N.t(s) : s;
const UA_EMAIL = '';   // Nominatim etiquette: low volume, one request per action, results cached
const langOf = s => /[\u0590-\u05FF]/.test(s) ? 'he' : /[\u0600-\u06FF]/.test(s) ? 'ar' : /[a-z]{3}/i.test(s) ? 'en' : (S().lang || 'en');
const LN = {en:'English', he:'Hebrew', ar:'Arabic'};

/* ================= LOCATION (native browser prompt + live tracking) =================
   BUI-50: no in-app "allow?" dialog. We ask the browser directly (its own permission prompt),
   and once allowed we keep a live fix (watchPosition) + a reverse-geocoded address that the AI
   gets in its system prompt (window.LZGeoContext). The only stored opt-out is Settings → Location (off:true). */
const LS = 'lz.location';
const locStore = () => A.safeJSON(localStorage.getItem(LS)) || {};
const saveLoc = o => { try { localStorage.setItem(LS, JSON.stringify(Object.assign(locStore(), o))); } catch(_){} };
let live = null, watchId = null, revAt = 0, revFor = null, revBusy = false;
const fresh = (p, ms) => p && p.ts && Date.now() - p.ts < ms;
async function permState(){ try { const p = await navigator.permissions.query({name: 'geolocation'}); return p.state; } catch(_){ return 'unknown'; } }
function emit(){ try { window.dispatchEvent(new CustomEvent('lz:location', {detail: live})); } catch(_){} }
function fromCoords(p){ return {lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0), heading: p.coords.heading, speed: p.coords.speed, ts: Date.now()}; }
function setLive(p){
  const prevAddr = live && live.addr && dist(live, p) < 150 ? live.addr : null;
  live = Object.assign({}, p, prevAddr ? {addr: prevAddr} : {});
  saveLoc({last: live, granted: true, blocked: false});
  startWatch(); maybeReverse(); emit();
}
function startWatch(){
  if (watchId != null || !navigator.geolocation || locStore().off) return;
  try { watchId = navigator.geolocation.watchPosition(p => setLive(fromCoords(p)), e => { if (e && e.code === 1){ stopWatch(); saveLoc({blocked: true, granted: false}); } }, {enableHighAccuracy: true, maximumAge: 15000, timeout: 30000}); } catch(_){}
}
function stopWatch(){ if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId); watchId = null; }
async function maybeReverse(force){
  if (!live || revBusy) return live && live.addr;
  if (!force && live.addr && revFor && dist(revFor, live) < 150 && Date.now() - revAt < 10 * 60e3) return live.addr;
  if (!force && Date.now() - revAt < 20e3) return live.addr;
  revBusy = true; revAt = Date.now(); const at = {lat: live.lat, lon: live.lon};
  try {
    const r = await LZ.tfetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${at.lat}&lon=${at.lon}&accept-language=${encodeURIComponent((S().lang || 'en') + ',en')}`, {}, 8000);
    const j = await r.json(), a = (j && j.address) || {};
    const street = [a.road || a.pedestrian || a.footway, a.house_number].filter(Boolean).join(' ');
    const city = a.city || a.town || a.village || a.municipality || '';
    const addr = {line: [street, a.suburb || a.neighbourhood].filter(Boolean).join(', '), city, country: a.country || '', full: j.display_name || ''};
    revFor = at; if (live && dist(live, at) < 300){ live.addr = addr; saveLoc({last: live}); emit(); }
    return addr;
  } catch(_){ return live && live.addr; } finally { revBusy = false; }
}
function browserPos(timeout = 12000){
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(Object.assign(new Error('unsupported'), {code: 0}));
    navigator.geolocation.getCurrentPosition(p => { const v = fromCoords(p); setLive(v); res(live); }, e => { if (e && e.code === 1){ stopWatch(); saveLoc({blocked: true, granted: false}); } rej(e); }, {enableHighAccuracy: true, timeout, maximumAge: 60000});
  });
}
// Settings toggle / "Locate me": always goes straight to the browser's own prompt.
async function enable(){
  saveLoc({off: false, choice: 'allow'});
  try { const p = await browserPos(15000); A.toast(t('Location enabled')); return p; }
  catch(e){ A.toast(e.code === 1 ? t('Location is blocked in the browser — allow it in the site settings') : t('Could not get your location'), 'err'); return null; }
}
const prompt = enable;   // back-compat for older callers (Geo.prompt)
async function get({ask = true} = {}){
  const st = locStore();
  if (st.manual) return st.manual;
  if (st.off) return null;
  if (fresh(live, 90e3)) return live;
  const ps = await permState();
  if (ps === 'denied'){ if (ask) blockedHelp(); return fresh(st.last, 6 * 3600e3) ? st.last : null; }
  if (ps !== 'granted' && !ask) return fresh(st.last, 3600e3) ? st.last : null;
  try { return await browserPos(ps === 'granted' ? 9000 : 20000); }
  catch(e){ return fresh(live, 30 * 60e3) ? live : fresh(st.last, 6 * 3600e3) ? st.last : null; }
}
// BUI-50: the browser will not show its prompt again once location was blocked: explain how to allow it, with a retry button.
function blockedHelp(){
  if (document.getElementById('lzLocHelp')) return;
  const he = (S().lang || document.documentElement.lang || '').startsWith('he');
  const d = document.createElement('div'); d.id = 'lzLocHelp'; d.className = 'lz-lochelp'; d.setAttribute('role', 'dialog'); d.dir = he ? 'rtl' : 'ltr';
  d.innerHTML = `<div class="lz-lochelp-i">📍</div><div class="lz-lochelp-t"><b>${he ? 'המיקום חסום באתר הזה' : 'Location is blocked for this site'}</b><span>${he ? 'לחצו על סמל המנעול 🔒 ליד הכתובת ← הרשאות אתר ← מיקום ← אפשר, ואז "נסה שוב".' : 'Click the 🔒 icon next to the address → Site settings → Location → Allow, then press “Try again”.'}</span></div><button type="button" class="lz-lochelp-go">${he ? 'נסה שוב' : 'Try again'}</button><button type="button" class="lz-lochelp-x" aria-label="${he ? 'סגור' : 'Close'}">×</button>`;
  document.body.appendChild(d);
  const close = () => d.remove();
  d.querySelector('.lz-lochelp-x').onclick = close;
  d.querySelector('.lz-lochelp-go').onclick = async () => { saveLoc({off: false, blocked: false}); try { await browserPos(15000); close(); A.toast(t('Location enabled')); } catch(e){ d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); } };
  setTimeout(() => { if (d.isConnected) close(); }, 30000);
}
// A location question while permission was dismissed (not blocked): ask the browser again right away.
async function ensureForQuestion(){
  const st = locStore(); if (st.manual) return;
  const ps = await permState();
  if (ps === 'denied') return blockedHelp();
  if (ps === 'prompt' || ps === 'unknown'){ if (st.off) saveLoc({off: false}); browserPos(20000).catch(() => {}); }
}
window.LZLocAsk = ensureForQuestion;
// BUI-50 / FIX-55: still ask for location on the first visit, but never over the loader or the
// first-visit intro. Wait until the page is fully loaded and that intro has been closed, or the
// user's first click/tap/key/message — whichever comes first. Once per visit, and only while the
// browser permission state is still "prompt".
function bootOpen(){
  try {
    if (document.documentElement.classList.contains('lz-booting')) return true;
    const b = document.getElementById('lzBoot');
    return !!(b && !b.hidden && (b.offsetParent !== null || getComputedStyle(b).display !== 'none'));
  } catch { return false; }
}
function introOpen(){
  const ov = document.querySelector('.lzsi-ov');
  if (!ov || !ov.isConnected) return false;
  if (ov.classList.contains('on')) return true;
  const cs = getComputedStyle(ov);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0.05;
}
function pageClear(){ return document.readyState === 'complete' && !bootOpen() && !introOpen(); }

let askedThisVisit = false;
async function maybeAskLocation(){
  if (askedThisVisit) return false;
  if (!pageClear()) return false;
  const st = locStore(); if (st.off || st.manual) return false;
  const ps = await permState();
  if (ps === 'granted'){ askedThisVisit = true; browserPos(15000).catch(() => {}); return true; }
  // "prompt" is the only state where the browser will show its own bar. "unknown" is used when
  // the Permissions API cannot name geolocation (Safari) — treat that like prompt once.
  if (ps !== 'prompt' && ps !== 'unknown') return false;
  askedThisVisit = true;
  saveLoc({asked: true});
  browserPos(20000).catch(() => {});
  return true;
}

async function firstVisit(){
  const st = locStore(); if (st.off || st.manual) return;
  const ps = await permState();
  if (ps === 'granted'){ browserPos(15000).catch(() => {}); return; }
  if (ps !== 'prompt' && ps !== 'unknown') return;

  const tryAsk = () => { void maybeAskLocation(); };
  const onInteract = (e) => {
    // A click on Continue (inside the intro) must not fire the prompt until the intro is gone.
    if (e && e.target && e.target.closest && e.target.closest('.lzsi-ov, #lzBoot')) return;
    tryAsk();
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, onInteract, { capture: true, passive: true }));
  const mo = new MutationObserver(() => { if (pageClear()) tryAsk(); });
  try { mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] }); } catch {}
  const arm = () => {
    // Intro is scheduled 700ms after load; wait past that so we see it if it is going to appear.
    setTimeout(tryAsk, 900);
  };
  if (document.readyState === 'complete') arm();
  else window.addEventListener('load', arm, { once: true });
  window.LZLocFirstAsk = tryAsk;
}
// What the AI knows about where the user is (added to every system prompt while location is on).
function geoContext(){
  const st = locStore(); if (st.off) return '';
  const p = st.manual || (fresh(live, 30 * 60e3) ? live : fresh(st.last, 3 * 3600e3) ? st.last : null); if (!p) return '';
  const a = p.addr || {}, when = new Date(p.ts || Date.now()).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  const where = st.manual ? `${st.manual.label} (set manually)` : [a.line, a.city, a.country].filter(Boolean).join(', ') || 'unknown address';
  return `USER LOCATION (shared by the user with browser permission${st.manual ? '' : ', live GPS'}): ${where} — coordinates ${(+p.lat).toFixed(5)}, ${(+p.lon).toFixed(5)}${p.acc ? ' (±' + p.acc + ' m)' : ''}, updated ${when}. Use it naturally when relevant (where am I, nearby, distances, local time/weather, directions, local recommendations); never mention it otherwise. The app itself shows live map cards for "where am I", routes and nearby places, so don't paste raw coordinates or map links unless asked.`;
}
window.LZGeoContext = geoContext;

/* ================= GEO HELPERS ================= */
function dist(a, b){ const R = 6371e3, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
const fmtDist = m => m < 950 ? Math.round(m / 10) * 10 + ' ' + t('m') : (m / 1000).toFixed(m < 9500 ? 1 : 0) + ' ' + t('km');
function fmtMin(s){ const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' ' + t('min') : Math.floor(m / 60) + ' ' + t('h') + ' ' + (m % 60) + ' ' + t('min'); }
function bbox(c, r){ const dLat = r / 111320, dLon = r / (111320 * Math.cos(c.lat * Math.PI / 180)); return {s: c.lat - dLat, n: c.lat + dLat, w: c.lon - dLon, e: c.lon + dLon}; }
const gmapsSearch = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.lat + ',' + p.lon) + (p.osmType ? '' : '');
const gmapsDir = (p, mode) => 'https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lon + '&travelmode=' + (mode === 'foot' ? 'walking' : 'driving');

/* ================= CATEGORIES ================= */
const CATS = {
  restaurant:{e:'🍽', q:'restaurant', tags:[['amenity','restaurant']], rx:/restaurant|dinner|lunch|eat|food|sushi|pizza|burger|steak|ramen|hummus|falafel|vegan|italian|mexican|asian|מסעד|לאכול|ארוחה|סושי|פיצה|המבורגר|חומוס|פלאפל|مطعم|طعام/i, col:['#ff9f43','#ee5253']},
  cafe:{e:'☕', q:'cafe', tags:[['amenity','cafe']], rx:/caf[eé]|coffee|espresso|brunch|בית קפה|קפה|مقهى|قهوة/i, col:['#c8a27a','#7a4e2d']},
  bar:{e:'🍸', q:'bar', tags:[['amenity','bar'],['amenity','pub']], rx:/\bbars?\b|\bpubs?\b|cocktail|beer|wine bar|ברים|בר |פאב|קוקטייל|بار|حانة/i, col:['#a29bfe','#6c5ce7']},
  fast_food:{e:'🍔', q:'fast food', tags:[['amenity','fast_food']], rx:/fast.?food|shawarma|שווארמה|מזון מהיר|وجبات سريعة|شاورما/i, col:['#feca57','#ff9f43']},
  ice_cream:{e:'🍦', q:'ice cream', tags:[['amenity','ice_cream']], rx:/ice.?cream|gelato|גלידה|بوظة|آيس كريم/i, col:['#ffb8d1','#ff6b9d']},
  bakery:{e:'🥐', q:'bakery', tags:[['shop','bakery']], rx:/baker(y|ies)|pastry|מאפייה|קונדיטוריה|مخبز/i, col:['#f6d365','#fda085']},
  museum:{e:'🏛', q:'museum', tags:[['tourism','museum']], rx:/museum|מוזיאו|متحف/i, col:['#74b9ff','#0984e3']},
  gallery:{e:'🖼', q:'art gallery', tags:[['tourism','gallery']], rx:/galler(y|ies)|גלרי|معرض/i, col:['#fd79a8','#e84393']},
  attraction:{e:'📸', q:'tourist attraction', tags:[['tourism','attraction'],['tourism','viewpoint']], rx:/attraction|sight|landmark|things to do|tourist|אטרקצי|אתרים|מה לעשות|نقاط سياحية|معالم/i, col:['#55efc4','#00b894']},
  park:{e:'🌳', q:'park', tags:[['leisure','park']], rx:/\bparks?\b|garden|גינה|פארק|גן ציבורי|حديقة|منتزه/i, col:['#7bed9f','#2ed573']},
  beach:{e:'🏖', q:'beach', tags:[['natural','beach']], rx:/beach|חוף|شاطئ/i, col:['#81ecec','#00cec9']},
  playground:{e:'🛝', q:'playground', tags:[['leisure','playground']], rx:/playground|גן שעשועים|ملعب أطفال/i, col:['#ffeaa7','#fdcb6e']},
  hotel:{e:'🏨', q:'hotel', tags:[['tourism','hotel']], rx:/hotel|hostel|stay|מלון|אכסני|فندق/i, col:['#dfe6e9','#636e72']},
  pharmacy:{e:'💊', q:'pharmacy', tags:[['amenity','pharmacy']], rx:/pharmac|drugstore|בית מרקחת|סופר.?פארם|صيدلية/i, col:['#55efc4','#00b894']},
  hospital:{e:'🏥', q:'hospital', tags:[['amenity','hospital'],['amenity','clinic']], rx:/hospital|clinic|emergency|בית חולים|מרפאה|مستشفى|عيادة/i, col:['#ff7675','#d63031']},
  supermarket:{e:'🛒', q:'supermarket', tags:[['shop','supermarket'],['shop','convenience']], rx:/supermarket|grocery|groceries|סופר|מכולת|سوبرماركت|بقالة/i, col:['#a3cb38','#009432']},
  fuel:{e:'⛽', q:'fuel', tags:[['amenity','fuel']], rx:/gas station|petrol|fuel|תחנת דלק|דלק|محطة وقود/i, col:['#fab1a0','#e17055']},
  charging:{e:'🔌', q:'charging station', tags:[['amenity','charging_station']], rx:/charg(ing|er)|עמדת טעינה|شحن/i, col:['#81ecec','#0984e3']},
  atm:{e:'🏧', q:'atm', tags:[['amenity','atm'],['amenity','bank']], rx:/\batm\b|cash|bank|כספומט|בנק|صراف|بنك/i, col:['#b2bec3','#2d3436']},
  cinema:{e:'🎬', q:'cinema', tags:[['amenity','cinema']], rx:/cinema|movie theat|סרט|קולנוע|سينما/i, col:['#e17055','#d63031']},
  theatre:{e:'🎭', q:'theatre', tags:[['amenity','theatre']], rx:/theat(re|er)|תיאטרון|مسرح/i, col:['#a29bfe','#6c5ce7']},
  gym:{e:'🏋', q:'gym', tags:[['leisure','fitness_centre']], rx:/\bgym\b|fitness|חדר כושר|נאדי|صالة رياضية/i, col:['#ff7675','#e84393']},
  library:{e:'📚', q:'library', tags:[['amenity','library']], rx:/librar|ספרייה|ספריה|مكتبة/i, col:['#ffeaa7','#e17055']},
  parking:{e:'🅿️', q:'parking', tags:[['amenity','parking']], rx:/parking|חניה|חניון|موقف سيارات/i, col:['#74b9ff','#0984e3']},
  zoo:{e:'🦁', q:'zoo', tags:[['tourism','zoo']], rx:/\bzoo\b|ספארי|גן חיות|حديقة حيوانات/i, col:['#fdcb6e','#e17055']},
  hairdresser:{e:'💈', q:'hairdresser', tags:[['shop','hairdresser'],['shop','beauty']], rx:/barber|hair ?(dresser|salon|cut)|haircut|beauty salon|nail|מספרה|ספר |תספורת|מכון יופי|ציפורניים|حلاق|صالون/i, col:['#fab1a0','#e84393']},
  veterinary:{e:'🐾', q:'veterinary', tags:[['amenity','veterinary']], rx:/\bvet\b|veterinar|וטרינר|بيطري/i, col:['#55efc4','#00b894']},
  dentist:{e:'🦷', q:'dentist', tags:[['amenity','dentist']], rx:/dentist|dental|רופא שיניים|מרפאת שיניים|طبيب أسنان/i, col:['#dfe6e9','#74b9ff']},
  bicycle:{e:'🚲', q:'bicycle shop', tags:[['shop','bicycle']], rx:/bike shop|bicycle|חנות אופניים|אופניים|دراجات/i, col:['#ffeaa7','#fdcb6e']},
  florist:{e:'💐', q:'florist', tags:[['shop','florist']], rx:/florist|flower shop|flowers|פרחים|חנות פרחים|زهور/i, col:['#fd79a8','#e84393']},
  post_office:{e:'📮', q:'post office', tags:[['amenity','post_office']], rx:/post office|דואר|بريد/i, col:['#ff7675','#d63031']},
  mall:{e:'🛍', q:'shopping mall', tags:[['shop','mall']], rx:/\bmalls?\b|shopping (center|centre)|קניון|مول|مركز تسوق/i, col:['#a29bfe','#6c5ce7']},
  clothes:{e:'👕', q:'clothes shop', tags:[['shop','clothes'],['shop','shoes']], rx:/clothes|clothing|fashion|shoes|בגדים|אופנה|נעליים|ملابس|أحذية/i, col:['#fab1a0','#6c5ce7']},
  electronics:{e:'📱', q:'electronics shop', tags:[['shop','electronics'],['shop','mobile_phone'],['shop','computer']], rx:/electronics|phone (shop|store|repair)|computer (shop|store)|אלקטרוניקה|חנות סלולר|מעבדת סלולר|מחשבים|إلكترونيات/i, col:['#74b9ff','#0984e3']},
  laundry:{e:'🧺', q:'laundry', tags:[['shop','laundry'],['shop','dry_cleaning']], rx:/laundr|dry ?clean|מכבסה|غسيل/i, col:['#81ecec','#0984e3']},
  car_wash:{e:'🚿', q:'car wash', tags:[['amenity','car_wash']], rx:/car ?wash|שטיפת רכב|غسيل سيارات/i, col:['#81ecec','#00cec9']},
  police:{e:'🚓', q:'police', tags:[['amenity','police']], rx:/police|משטרה|شرطة/i, col:['#74b9ff','#2d3436']},
  worship:{e:'🕍', q:'place of worship', tags:[['amenity','place_of_worship']], rx:/synagogue|church|mosque|temple|בית כנסת|כנסייה|מסגד|مسجد|كنيسة/i, col:['#ffeaa7','#e17055']},
  toilets:{e:'🚻', q:'toilets', tags:[['amenity','toilets']], rx:/toilet|restroom|bathroom|שירותים ציבוריים|مراحيض/i, col:['#dfe6e9','#636e72']},
  sports:{e:'⚽', q:'sports centre', tags:[['leisure','sports_centre'],['leisure','pitch'],['leisure','swimming_pool']], rx:/sports? (center|centre|club)|swimming pool|football field|basketball court|tennis court|בריכה|מגרש|מתנ"ס|ملعب|مسبح/i, col:['#7bed9f','#2ed573']},
  entertainment:{e:'🎳', q:'entertainment', tags:[['leisure','escape_game'],['leisure','bowling_alley'],['leisure','amusement_arcade'],['tourism','theme_park']], rx:/escape room|bowling|arcade|amusement|theme park|לונה ?פארק|חדר בריחה|באולינג|ספורלנד|סופרלנד|ملاهي/i, col:['#fd79a8','#6c5ce7']},
  nightclub:{e:'🪩', q:'nightclub', tags:[['amenity','nightclub']], rx:/night ?club|club(bing)?\b|מועדון|מסיבה|ملهى/i, col:['#a29bfe','#e84393']},
  // BUI-50: any other kind of place (barber, bike shop, escape room, vet, …) — free-text map search
  other:{e:'📍', q:'', tags:[], rx:/(?!)/, col:['#7dffcf','#0984e3']}
};
const NEAR_RX = /near me|nearby|near here|around (me|here)|close (to|by) me|closest|nearest|within\s*\d|walking distance|in my area|לידי|קרוב(ה|ים|ות)? (אליי|אלי|לידי|למיקום שלי)|הכי קרוב|באזור|באיזור|בקרבתי|בסביבה|בסביבתי|באזור שלי|באיזור שלי|ליד הבית|במרחק|قريب مني|بالقرب مني|حولي|الأقرب/i;
const ASK_RX = /\b(find|recommend|suggest|best|top|good|where|show me|any|list|nearest|closest|looking for)\b|מצא|תמצא|חפש|תחפש|תמליץ|המלץ|ממליץ|הכי טוב|הכי טובה|הכי טובים|איפה|יש |תראה לי|ابحث|اقترح|أفضل|أين|أوصي/i;
function catFor(text){ for (const [k, c] of Object.entries(CATS)) if (c.rx.test(text)) return k; return null; }
function isPlaces(text){
  if (/navigate|directions to|route to|נווט|ניווט|קח אותי ל|מסלול ל|خذني إلى|اتجاهات/i.test(text)) return false;
  const cat = catFor(text);
  if (NEAR_RX.test(text) && (cat || /place|spot|מקום|مكان/i.test(text) || ASK_RX.test(text))) return true;
  if (/rated\s*\d|\d(\.\d)?\s*(\+|stars?|כוכבים)|דירוג\s*\d|reviews?\b.*\bnear/i.test(text) && (cat || NEAR_RX.test(text))) return true;
  if (!cat || !ASK_RX.test(text) || text.length > 220) return false;
  if (/near|around|in |within|close|km|ק"מ|קילומטר|ליד|קרוב|בסביב|באזור|ב[א-ת]|قريب|في /i.test(text)) return true;
  // short direct asks with a place category ("recommend a museum", "find a pharmacy", "תמליץ על מסעדה") are local by default
  const q = text.trim().replace(/^(hey|hi|please|pls|can you|could you|would you)[,\s]+/i, '');
  return text.length < 90 && /^(find|recommend|suggest|show me|where('s| is| are| can i)|any good|best|top|good|nearest|closest|i('m| am) (looking for|hungry)|looking for|i need|i want)\b|^(תמליץ|תמליצי|המלץ|ממליץ|תמצא|מצא|חפש|תחפש|איפה|אני מחפש|יש פה|יש כאן)|^(اقترح|أوصي|ابحث|أين)/i.test(q) && !/\b(book|movie|film|song|album|show|series|game|app|recipe|novel|podcast)s?\b|ספר|סרט|שיר|סדרה|מתכון/i.test(text);
}

/* ================= DATA SOURCES ================= */
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
async function overpass(c, r, cat, cuisine, signal){
  const tags = CATS[cat].tags, cu = cuisine ? `["cuisine"~"${cuisine.replace(/[^\w|; -]/g, '')}",i]` : '';
  const q = `[out:json][timeout:12];(${tags.map(([k, v]) => `nwr["${k}"="${v}"]["name"]${cu}(around:${Math.round(r)},${c.lat},${c.lon});`).join('')});out center tags 80;`;
  const tries = OVERPASS.map(u => LZ.tfetch(u, {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:'data=' + encodeURIComponent(q)}, 9000, signal)
    .then(async res => { if (!res.ok) throw new Error('http ' + res.status); const j = await res.json(); if (!j.elements) throw new Error('bad'); return j.elements; }));
  const els = await Promise.any(tries);
  return els.map(e => ({id: e.type + '/' + e.id, osmType: e.type, lat: e.lat ?? (e.center && e.center.lat), lon: e.lon ?? (e.center && e.center.lon), tags: e.tags || {}, src: 'osm'})).filter(p => p.lat != null && p.tags.name);
}
async function nominatim(c, r, cat, cuisine, signal){
  const b = bbox(c, r), q = (cuisine ? cuisine.split('|')[0] + ' ' : '') + CATS[cat].q;
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&addressdetails=1&namedetails=1&limit=50&bounded=1&viewbox=${b.w},${b.n},${b.e},${b.s}&q=${encodeURIComponent(q)}${UA_EMAIL ? '&email=' + UA_EMAIL : ''}`;
  const res = await LZ.tfetch(u, {headers:{'Accept-Language': S().lang || 'en'}}, 12000, signal); if (!res.ok) throw new Error('nominatim ' + res.status);
  const j = await res.json();
  return j.filter(x => x.name).map(x => { const tg = Object.assign({}, x.extratags || {}, {name: x.name}); const nd = x.namedetails || {}; Object.keys(nd).forEach(k => { if (/^name:/.test(k)) tg[k] = nd[k]; }); tg[x.category] = x.type; const ad = x.address || {}; if (ad.road){ tg['addr:street'] = ad.road; if (ad.house_number) tg['addr:housenumber'] = ad.house_number; tg['addr:city'] = ad.city || ad.town || ad.village || ad.suburb || ''; } return {id: (x.osm_type || 'n')[0] + '/' + x.osm_id, osmType: x.osm_type, lat: +x.lat, lon: +x.lon, tags: tg, src: 'osm'}; });
}
async function photon(c, r, cat, cuisine, signal){
  const b = bbox(c, r), [k, v] = CATS[cat].tags[0] || [];
  const u = `https://photon.komoot.io/api/?q=${encodeURIComponent((cuisine ? cuisine.split('|')[0] + ' ' : '') + CATS[cat].q)}&lat=${c.lat}&lon=${c.lon}&limit=50&bbox=${b.w},${b.s},${b.e},${b.n}${k ? '&osm_tag=' + k + ':' + v : ''}`;
  const res = await LZ.tfetch(u, {}, 12000, signal); if (!res.ok) throw new Error('photon ' + res.status);
  const j = await res.json();
  return (j.features || []).filter(f => f.properties && f.properties.name).map(f => { const p = f.properties, [lon, lat] = f.geometry.coordinates; return {id: (p.osm_type || 'N').toLowerCase()[0] + '/' + p.osm_id, osmType: p.osm_type, lat, lon, tags: {name: p.name, [p.osm_key]: p.osm_value, 'addr:street': p.street || '', 'addr:housenumber': p.housenumber || '', 'addr:city': p.city || ''}, src: 'osm'}; });
}
async function findNearby(c, r, cat, cuisine, signal, log){
  let list = null, used = '';
  if (!CATS[cat].tags.length){   // free-text place type: geocoder search inside the area
    try { list = await nominatim(c, r, cat, '', signal); } catch(e){ if (signal && signal.aborted) throw LZ.abortErr(); }
    if (!list || !list.length){ try { list = await photon(c, r, cat, '', signal); } catch(e){ if (signal && signal.aborted) throw LZ.abortErr(); } }
    return list || [];
  }
  const ov = overpass(c, r, cat, cuisine, signal).then(x => (used = used || 'ov', x));
  // don't wait forever on busy mirrors: after 4s also ask the geocoder in parallel
  const nm = LZ.sleep(4000, signal).then(() => nominatim(c, r, cat, cuisine, signal));
  try { list = await Promise.any([ov.then(x => { if (!x.length && cuisine) throw new Error('empty'); return x; }), nm.then(x => { if (!x.length) throw new Error('empty'); return x; })]); }
  catch(e){ if (signal && signal.aborted) throw LZ.abortErr(); }
  if (!list || !list.length){ log('Trying another map source'); try { list = await photon(c, r, cat, cuisine, signal); } catch(e){ if (signal && signal.aborted) throw LZ.abortErr(); } }
  if ((!list || !list.length) && cuisine) return findNearby(c, r, cat, '', signal, log);
  return list || [];
}

/* ================= PHOTOS =================
   Only photos linked to the place itself: OSM image tag → Wikidata P18 → Wikipedia article image → the place's own website og:image → category illustration.
   Never nearby/geosearch photos (they can show the wrong place). */
const commonsURL = (file, w = 400) => 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(String(file).replace(/^(File|Image):/i, '')) + '?width=' + w;
const AGG_RX = /tripadvisor|facebook|fbcdn|instagram|wolt|10bis|tenbis|google\.|goo\.gl|yelp|foursquare|linktr|rest\.co\.il|easy\.co\.il|zap\.co\.il|booking\.com|airbnb|tiktok|twitter|x\.com|youtube|wix(static)?\.com\/?$|ontopo|tabit|mishloha|zomato|opentable|thefork|ubereats|deliveroo/i;
async function photos(p, signal, cat, city){
  const tg = p.tags, out = [];
  const add = u => { if (u && !out.includes(u)) out.push(u); };
  if (tg.image){ if (/^https?:\/\/.*\.(jpe?g|png|webp)(\?|$)/i.test(tg.image)) add(tg.image); else if (/commons\.wikimedia\.org\/wiki\/File:(.+)$/i.test(tg.image)) add(commonsURL(decodeURIComponent(tg.image.match(/File:(.+)$/i)[1]))); else if (/^File:/i.test(tg.image)) add(commonsURL(tg.image)); }
  if (tg.wikimedia_commons && /^File:/i.test(tg.wikimedia_commons)) add(commonsURL(tg.wikimedia_commons));
  try {
    if (tg.wikidata && /^Q\d+$/.test(tg.wikidata)){
      const r = await LZ.tfetch(`https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&origin=*&entity=${tg.wikidata}&property=P18`, {}, 8000, signal);
      const j = await r.json(); ((j.claims && j.claims.P18) || []).slice(0, 2).forEach(c => add(commonsURL(c.mainsnak.datavalue.value)));
    }
    if (out.length < 2 && tg.wikipedia && /^[a-z]{2,3}:.+/.test(tg.wikipedia)){
      const [lg, ...rest] = tg.wikipedia.split(':');
      const r = await LZ.tfetch(`https://${lg}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(rest.join(':').replace(/ /g, '_'))}`, {}, 8000, signal);
      if (r.ok){ const j = await r.json(); add(j.originalimage && j.thumbnail ? j.thumbnail.source.replace(/\/\d+px-/, '/640px-') : j.thumbnail && j.thumbnail.source); if (j.extract) p.wiki = j.extract.slice(0, 300); }
    }
  } catch(e){ if (e.name === 'AbortError') throw e; }
  // the place's own website: its share image (og:image), read through the page reader
  if (!out.length && (tg.website || tg['contact:website'])){
    try {
      const w = tg.website || tg['contact:website'], u = /^https?:/.test(w) ? w : 'https://' + w;
      // directory/social pages are not the place's own site — their share image is the directory's logo, never the place
      if (AGG_RX.test(LZ.domainOf(u))) return out.slice(0, 3);
      const r = await LZ.tfetch('https://r.jina.ai/' + u, {headers: {Accept: 'application/json', 'X-Retain-Images': 'none', 'X-Return-Format': 'text'}}, 10000, signal);
      if (r.ok){ const j = await r.json(), md = (j.data && j.data.metadata) || {}; let img = md['og:image'] || md['twitter:image'] || md['og:image:url'] || md['og:image:secure_url'];
        if (Array.isArray(img)) img = img[0];
        if (img && !/logo|favicon|icon|default|placeholder|share[-_]?image|\.svg(\?|$)/i.test(img) && !AGG_RX.test(img)){ try { add(new URL(img, u).href); } catch(_){} } }
    } catch(e){ if (e.name === 'AbortError') throw e; }
  }
  if (!out.length && tg.name){
    try { const r = await LZ.tfetch('/api/maps/photo-search?n=3&name=' + encodeURIComponent(tg.name) + '&q=' + encodeURIComponent(['"' + tg.name + '"', (CATS[cat] && CATS[cat].q) || '', tg['addr:city'] || city || ''].filter(Boolean).join(' ')), {}, 7000, signal); if (r.ok){ const j = await r.json(); (j.photos || []).forEach(add); } } catch(e){ if (e.name === 'AbortError') throw e; }
  }
  return out.slice(0, 3);
}
function illustration(cat){
  const c = CATS[cat] || CATS.attraction, [a, b] = c.col;
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}" stop-opacity=".55"/><stop offset="1" stop-color="#03140c"/></linearGradient><radialGradient id="r" cx=".7" cy=".2" r=".8"><stop offset="0" stop-color="${b}" stop-opacity=".5"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient></defs><rect width="320" height="180" fill="#04110a"/><rect width="320" height="180" fill="url(#g)"/><rect width="320" height="180" fill="url(#r)"/><g fill="none" stroke="#fff" stroke-opacity=".08"><circle cx="60" cy="150" r="60"/><circle cx="60" cy="150" r="95"/><circle cx="270" cy="20" r="50"/></g><text x="160" y="112" font-size="64" text-anchor="middle">${c.e}</text></svg>`);
}

/* ================= DETAILS ================= */
function pname(tg, lg){ return tg['name:' + lg] || tg.name || tg['name:en']; }
function typeLabel(p, cat){
  const tg = p.tags, cu = tg.cuisine ? tg.cuisine.split(';').slice(0, 2).map(x => x.replace(/_/g, ' ')).join(', ') : '';
  const base = t(({restaurant:'Restaurant', cafe:'Café', bar:'Bar', fast_food:'Fast food', ice_cream:'Ice cream', bakery:'Bakery', museum:'Museum', gallery:'Gallery', attraction:'Attraction', park:'Park', beach:'Beach', playground:'Playground', hotel:'Hotel', pharmacy:'Pharmacy', hospital:'Hospital / clinic', supermarket:'Supermarket', fuel:'Gas station', charging:'EV charging', atm:'ATM / bank', cinema:'Cinema', theatre:'Theatre', gym:'Gym', library:'Library', parking:'Parking', zoo:'Zoo'})[cat] || (CATS[cat] && CATS[cat].q ? CATS[cat].q.replace(/^./, c => c.toUpperCase()) : 'Place'));
  return cu ? base + ' · ' + cu : base;
}
function addr(tg){ const s = [tg['addr:street'] && (tg['addr:street'] + (tg['addr:housenumber'] ? ' ' + tg['addr:housenumber'] : '')), tg['addr:city']].filter(Boolean).join(', '); return s; }
async function reverse(p, signal){
  try { const r = await LZ.tfetch(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lon}&limit=1`, {}, 7000, signal); const j = await r.json(); const pr = j.features && j.features[0] && j.features[0].properties; if (pr) return [pr.street && (pr.street + (pr.housenumber ? ' ' + pr.housenumber : '')), pr.city || pr.district].filter(Boolean).join(', '); } catch(e){ if (e.name === 'AbortError') throw e; }
  return '';
}
function hoursNice(h){ return String(h || '').replace(/;\s*/g, ' · ').replace(/\bMo\b/g, t('Mon')).replace(/\bTu\b/g, t('Tue')).replace(/\bWe\b/g, t('Wed')).replace(/\bTh\b/g, t('Thu')).replace(/\bFr\b/g, t('Fri')).replace(/\bSa\b/g, t('Sat')).replace(/\bSu\b/g, t('Sun')).replace(/\bPH\b/g, t('Holidays')).replace(/\boff\b/g, t('closed')); }
// tiny opening_hours evaluator for common forms: "Mo-Fr 09:00-18:00; Sa 10:00-14:00", "24/7"
function openNow(h){
  if (!h) return null; if (/24\/7/.test(h)) return true;
  const D = ['Su','Mo','Tu','We','Th','Fr','Sa'], now = new Date(), d = now.getDay(), mins = now.getHours() * 60 + now.getMinutes();
  let res = null;
  for (const part of h.split(';')){
    const m = part.trim().match(/^((?:[A-Z][a-z](?:-[A-Z][a-z])?,?)+)?\s*((?:\d\d:\d\d-\d\d:\d\d,?)+|off|closed)$/); if (!m) continue;
    let days = true;
    if (m[1]){ days = m[1].split(',').some(r => { const [a, b] = r.split('-').map(x => D.indexOf(x)); if (a < 0) return false; if (b == null || b < 0) return a === d; return a <= b ? d >= a && d <= b : d >= a || d <= b; }); }
    if (!days) continue;
    if (/off|closed/.test(m[2])){ res = false; continue; }
    res = m[2].split(',').some(r => { const [s, e] = r.split('-').map(x => +x.slice(0, 2) * 60 + +x.slice(3)); return e > s ? mins >= s && mins < e : mins >= s || mins < e; });
  }
  return res;
}

/* ================= PLACES TOOL ================= */
async function understand(text, signal){
  const cat0 = catFor(text);
  const rm = text.match(/(\d+(?:[.,]\d+)?)\s*(km|kilomet|ק"מ|קמ|קילומטר|كم|كيلو|m\b|meter|metre|מטר|م\b|متر)/i);
  let radius = rm ? parseFloat(rm[1].replace(',', '.')) * (/^(m\b|meter|metre|מטר|م\b|متر)/i.test(rm[2]) ? 1 : 1000) : 0;
  let j = null;
  try {
    j = await LZ.chatJSON([{role:'system', content:`Extract a nearby-places search from the user message. Return ONLY JSON {"category":one of [${Object.keys(CATS).join(',')}] (use other for any place type not listed),"query":"short English map search phrase for the place type, e.g. indian restaurant, barber shop, escape room","min_rating":minimum star rating asked for (e.g. 4) or 0,"osm":"for category other only: the best OpenStreetMap key=value tag for this place type (e.g. shop=hairdresser, amenity=veterinary, shop=bicycle) or empty","cuisine":"OSM cuisine values joined by | (e.g. sushi|japanese) or empty","radius_m":number or 0,"near":"a named place/city/address the user wants to search around, or empty if they mean their own location","count":number of places wanted (default 5, max 8),"want":"short phrase of what makes a place good for them (e.g. romantic, kid-friendly, cheap), in English"}`}, {role:'user', content: text}], {tier:'fera', maxTokens: 200, signal, temperature: 0});
  } catch(e){ if (e.name === 'AbortError') throw e; }
  const cat = (j && CATS[j.category] && !(j.category === 'other' && cat0)) ? j.category : (cat0 || (j && j.query ? 'other' : 'restaurant'));
  if (!radius && j && +j.radius_m > 0) radius = +j.radius_m;
  const query = (j && j.query ? String(j.query) : (CATS[cat].q || text)).slice(0, 80), minRating = Math.max(0, Math.min(5, +(j && j.min_rating) || +((text.match(/(\d(?:\.\d)?)\s*(\+|stars?|כוכבים|ומעלה)/i) || [])[1] || 0)));
  const osm = j && /^[a-z_:]+=[a-z0-9_;:-]+$/i.test(String(j.osm || '')) ? String(j.osm).split('=') : null;
  return {query, minRating, osm, cat, cuisine: (j && j.cuisine) ? String(j.cuisine).toLowerCase().replace(/[^a-z_|]/g, '') : '', radius: Math.max(200, Math.min(radius || 1500, 25000)), near: (j && j.near && !NEAR_RX.test(j.near)) ? String(j.near) : '', count: Math.max(3, Math.min(+(j && j.count) || 5, 8)), want: (j && j.want) || ''};
}
async function geocode(q, signal, around){
  const vb = around ? (() => { const b = bbox(around, 30000); return `&viewbox=${b.w},${b.n},${b.e},${b.s}`; })() : '';
  const r = await LZ.tfetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}${vb}`, {}, 12000, signal);
  const j = await r.json(); if (!j.length) return null; return {lat: +j[0].lat, lon: +j[0].lon, name: j[0].display_name.split(',')[0], label: j[0].display_name};
}
/* Optional rich source: the server's Google Places proxy (/api/maps/*). It answers {available:false}
   until a Places API key is configured; then cards get real ratings, review counts, prices and photos. */
let gStatus = null;
async function googlePlaces(q, center, lg, signal){
  try {
    if (gStatus === null){ const r = await LZ.tfetch('/api/maps/status', {}, 4000, signal); gStatus = r.ok ? !!(await r.json()).places : false; }
    if (!gStatus) return null;
    const u = `/api/maps/places?q=${encodeURIComponent(q.query + (q.cuisine && !/restaurant/i.test(q.query) ? '' : ''))}&lat=${center.lat}&lon=${center.lon}&radius=${Math.round(q.radius)}&minRating=${q.minRating || 0}&lang=${lg}&count=${q.count + 3}`;
    const r = await LZ.tfetch(u, {}, 12000, signal); if (!r.ok) return null;
    const j = await r.json(); return Array.isArray(j.places) && j.places.length ? j.places : null;
  } catch(e){ if (e.name === 'AbortError') throw e; return null; }
}
async function runPlaces(text, ctx){
  const {work, signal} = ctx, lg = langOf(text), log = x => work.log(x);
  log('Understanding what you are looking for');
  const [q, here] = await Promise.all([understand(text, signal), get()]);
  let center = here, centerLabel = t('your location');
  if (q.near){ log('Finding ' + q.near); const g = await geocode(q.near, signal, here).catch(() => null); if (g){ center = g; centerLabel = g.name; } }
  if (!center) return {content: ({he:'כדי למצוא מקומות קרובים אני צריך את המיקום שלך 📍 אשרו את בקשת המיקום של הדפדפן, או כתבו עיר/כתובת, למשל: "מסעדות טובות ליד דיזנגוף סנטר".', ar:'أحتاج إلى موقعك للعثور على أماكن قريبة 📍 اسمح بطلب الموقع في المتصفح، أو اكتب مدينة/عنوانًا.'}[lg] || "To find places near you I need your location 📍 Allow the browser's location request, or name a city or address, e.g. “good restaurants near Dizengoff Center”."), cards: [{type:'geo-enable', data:{at: Date.now()}}]};
  const centerOut = {lat: center.lat, lon: center.lon, label: centerLabel, me: center === here};
  // 1) rich Google data when configured
  log('Searching places · ' + (CATS[q.cat].e || '📍') + ' ' + q.query);
  const gp = await googlePlaces(q, center, lg, signal);
  if (gp){
    let list = gp.map(p => Object.assign(p, {d: Math.round(dist(center, p)), cat: q.cat, type: p.type || typeLabel({tags: {}}, q.cat)}));
    if (q.minRating) list = list.filter(p => !p.rating || p.rating >= q.minRating);
    const places = list.slice(0, q.count);
    if (places.length){
      log('Done');
      const intro = ({he:`מצאתי ${places.length} מקומות${q.minRating ? ` עם דירוג ${q.minRating}+` : ''} ליד ${centerLabel}:`, ar:`وجدت ${places.length} أماكن قريبة:`}[lg] || `I found ${places.length} places${q.minRating ? ` rated ${q.minRating}+` : ''} near ${centerLabel}:`);
      return {content: intro, cards: [{type:'places', data:{places, center: centerOut, lang: lg, radius: q.radius, cat: q.cat, src: 'google'}, summary: 'You showed place cards: ' + places.map(p => `${p.name}${p.rating ? ' ★' + p.rating : ''} (${p.d} m)`).join('; ')}]};
    }
  }
  // 2) free OpenStreetMap data
  if (q.cat === 'other'){ CATS.other.q = q.query; CATS.other.tags = q.osm ? [q.osm] : []; }
  log(`Searching the map · ${CATS[q.cat].e} ${q.cat === 'other' ? q.query : q.cat.replace('_', ' ')} within ${fmtDist(q.radius)}`);
  let list = await findNearby(center, q.radius, q.cat, q.cuisine, signal, log);
  list.forEach(p => p.d = dist(center, p));
  let inR = list.filter(p => p.d <= q.radius * 1.05), widened = false;
  if (inR.length < 3 && q.radius < 5000){ log('Few results — widening the search'); const more = await findNearby(center, q.radius * 2.5, q.cat, q.cuisine, signal, log); more.forEach(p => p.d = dist(center, p)); list = more; inR = more.filter(p => p.d <= q.radius * 2.6); widened = true; }
  // de-dupe by name, prefer richer data
  const seen = new Map();
  inR.forEach(p => { const k = (p.tags.name || '').toLowerCase().trim(); const rich = Object.keys(p.tags).length; if (!seen.has(k) || Object.keys(seen.get(k).tags).length < rich) seen.set(k, p); });
  let cands = [...seen.values()].sort((a, b) => (Object.keys(b.tags).length > 4) - (Object.keys(a.tags).length > 4) || a.d - b.d).slice(0, 24).sort((a, b) => a.d - b.d);
  if (!cands.length) return {content: ({he:`לא מצאתי ${CATS[q.cat].e} במרחק ${fmtDist(q.radius)} מ${centerLabel}. נסו רדיוס גדול יותר או קטגוריה אחרת.`, ar:`لم أجد نتائج ضمن ${fmtDist(q.radius)}. جرّب نطاقًا أوسع.`}[lg] || `I couldn't find any ${CATS[q.cat].q} places within ${fmtDist(q.radius)} of ${centerLabel}. Try a bigger radius or another category.`)};
  log(`Found ${cands.length} candidates · ranking the best`);
  const brief = cands.map((p, i) => { const tg = p.tags; return `${i}. ${tg.name}${tg['name:en'] && tg['name:en'] !== tg.name ? ' (' + tg['name:en'] + ')' : ''} — ${Math.round(p.d)}m; ${['cuisine', 'diet:vegan', 'diet:vegetarian', 'outdoor_seating', 'opening_hours', 'website', 'wikidata', 'wikipedia', 'stars', 'description', 'fee', 'wheelchair'].filter(k => tg[k]).map(k => k + '=' + String(tg[k]).slice(0, 60)).join('; ')}`; }).join('\n');
  let rank = null;
  try {
    rank = await LZ.chatJSON([{role:'system', content:`You recommend places from REAL OpenStreetMap data. Pick the ${q.count} best candidates for the user's request (balance relevance, how well-known/notable they are — wikidata/wikipedia/website suggest notability —, data richness, and distance). NEVER invent ratings, reviews, prices or facts not in the data; you may use general well-known knowledge about famous places only if you are sure. Return ONLY JSON {"intro":"1-2 friendly sentences in ${LN[lg]}","picks":[{"i":candidate number,"why":"one short sentence in ${LN[lg]} on why it fits"}]}`}, {role:'user', content:`Request: ${text}\nWhat matters: ${q.want || 'overall quality'}\nCandidates:\n${brief}`}], {tier: ctx.tier, maxTokens: 900, signal, onStatus: log});
  } catch(e){ if (e.name === 'AbortError') throw e; }
  let picks = (rank && Array.isArray(rank.picks) ? rank.picks : []).filter(x => cands[+x.i]).slice(0, q.count);
  { const seen = new Set(); picks = picks.filter(x => !seen.has(+x.i) && seen.add(+x.i));
    // the model may pick fewer than asked — top up with the nearest remaining candidates (keeping its descriptions)
    for (let i = 0; i < cands.length && picks.length < Math.min(q.count, cands.length); i++) if (!seen.has(i)){ seen.add(i); picks.push({i, why: ''}); } }
  log('Getting photos & details');
  const places = await Promise.all(picks.map(async (pk) => {
    const p = cands[+pk.i], tg = p.tags;
    const [ph, ad] = await Promise.all([photos(p, signal, q.cat, (here && here.addr && here.addr.city) || q.near || '').catch(() => []), addr(tg) ? Promise.resolve(addr(tg)) : reverse(p, signal)]);
    return {id: p.id, name: pname(tg, lg), alt: tg.name !== pname(tg, lg) ? tg.name : '', lat: p.lat, lon: p.lon, d: Math.round(p.d), type: typeLabel(p, q.cat), cat: q.cat, photos: ph, address: ad, hours: tg.opening_hours || '', phone: tg.phone || tg['contact:phone'] || '', website: tg.website || tg['contact:website'] || '', stars: tg.stars && /^\d(\.\d)?S?$/.test(tg.stars) ? parseFloat(tg.stars) : 0, why: pk.why || '', wiki: p.wiki || '', osm: p.osmType && p.id ? 'https://www.openstreetmap.org/' + ({n:'node', w:'way', r:'relation'}[p.id[0]] || 'node') + '/' + p.id.split('/')[1] : ''};
  }));
  log('Done');
  const intro = (rank && rank.intro) || ({he:'הנה המקומות הכי מומלצים שמצאתי בקרבת מקום:', ar:'إليك أفضل الأماكن القريبة التي وجدتها:'}[lg] || 'Here are the best places I found nearby:');
  const cuWant = q.cuisine && q.cuisine.split('|')[0], cuMiss = cuWant && !places.some(p => /cuisine/.test(JSON.stringify(cands.find(c => c.id === p.id) || {})) && new RegExp(cuWant, 'i').test((cands.find(c => c.id === p.id) || {tags: {}}).tags.cuisine || ''));
  const cuNote = cuMiss ? '\n\n_' + ({he:`לא מצאתי במפה מקום מסוג "${cuWant}" בקרבת מקום, אז אלה המקומות הכי קרובים מאותה קטגוריה.`, ar:`لم أجد "${cuWant}" قريبًا على الخريطة، فهذه أقرب الأماكن من نفس الفئة.`}[lg] || `I couldn't find a ${cuWant.replace(/_/g, ' ')} place nearby on the map, so these are the closest places in the same category.`) + '_' : '';
  const rateNote = q.minRating ? '\n\n_' + ({he:`דירוג כוכבים לא זמין במקור המפה הנוכחי, אז בחרתי את המקומות המוכרים והמומלצים ביותר.`, ar:'التقييمات غير متوفرة في مصدر الخريطة الحالي، لذا اخترت الأماكن الأكثر شهرة.'}[lg] || 'Star ratings aren’t available from the current map source, so I picked the best-known, most recommended places.') + '_' : '';
  return {content: intro + cuNote + rateNote + (widened ? '\n\n_' + ({he:'הרחבתי מעט את טווח החיפוש כדי למצוא מספיק תוצאות.', ar:'وسّعت نطاق البحث قليلًا.'}[lg] || 'I widened the search a little to find enough results.') + '_' : ''),
    cards: [{type:'places', data:{places, center: centerOut, lang: lg, radius: q.radius, cat: q.cat, src: 'osm'}, summary: 'You showed place cards: ' + places.map(p => `${p.name} (${p.d} m, lat ${p.lat.toFixed(5)}, lon ${p.lon.toFixed(5)})`).join('; ')}]};
}

/* ---------- place cards (BUI-50: compact, photo-first, rating on the photo, "show more") ---------- */
const PL_TXT = {
  en:{nav:'Directions', maps:'Google Maps', open:'Open now', closed:'Closed', more:'Show more', less:'Show less', all:'Show {n} more places', map:'Map', near:'near', reviews:'reviews', site:'Website', call:'Call', hours:'Hours', addr:'Address', noRate:'Star ratings aren’t available from the free map data, so these are the best-known matches.'},
  he:{nav:'מסלול', maps:'גוגל מפות', open:'פתוח עכשיו', closed:'סגור', more:'הצג עוד', less:'הצג פחות', all:'הצג עוד {n} מקומות', map:'מפה', near:'ליד', reviews:'ביקורות', site:'אתר', call:'התקשר', hours:'שעות', addr:'כתובת', noRate:'דירוג כוכבים לא זמין בנתוני המפה החופשיים, אז אלה ההתאמות המוכרות ביותר.'},
  ar:{nav:'الاتجاهات', maps:'خرائط Google', open:'مفتوح الآن', closed:'مغلق', more:'عرض المزيد', less:'عرض أقل', all:'عرض {n} أماكن أخرى', map:'خريطة', near:'قرب', reviews:'مراجعة', site:'الموقع', call:'اتصال', hours:'الساعات', addr:'العنوان', noRate:'التقييمات غير متوفرة في بيانات الخريطة المجانية.'}
};
const PIN_SVG = '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 00-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6.5a2.5 2.5 0 010 5z"/></svg>';
function starsHTML(r){ const full = Math.floor(r), half = r - full >= .25 && r - full < .75 ? 1 : 0, f2 = full + (r - full >= .75 ? 1 : 0); return `<span class="lzs" style="--r:${(r / 5 * 100).toFixed(0)}%">★★★★★</span>`; }
const fmtCount = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n);
function PlacesCard(d){
  const lg = d.lang || 'en', TX = k => (PL_TXT[lg] || PL_TXT.en)[k];
  const box = el('div', 'lzp'); box.setAttribute('data-noi18n', ''); box.dir = lg === 'en' ? 'ltr' : 'rtl';
  const SHOW = 4, list = d.places || [];
  box.innerHTML = `<div class="lzp-head"><span class="lzp-ttl">${CATS[d.cat] ? CATS[d.cat].e : '📍'} <b></b></span><button class="lzp-maptg" type="button">🗺 ${esc(TX('map'))}</button></div>
    <div class="lzp-map" hidden></div>
    ${d.noRatings && d.src !== 'google' ? `<div class="lzp-note">ⓘ ${esc(TX('noRate'))}</div>` : ''}
    <div class="lzp-grid"></div>
    ${list.length > SHOW ? `<button class="lzp-all" type="button">${esc(TX('all').replace('{n}', list.length - SHOW))} ▾</button>` : ''}`;
  $('.lzp-ttl b', box).textContent = `${list.length} · ${TX('near')} ${d.center && d.center.label || ''}`;
  const grid = $('.lzp-grid', box);
  list.forEach((p, i) => {
    const c = el('div', 'lzp-card' + (i >= SHOW ? ' lzp-extra' : '')); c.style.setProperty('--i', i % SHOW);
    const ph = p.photos && p.photos.length ? p.photos : [illustration(p.cat)];
    const on = p.openNow != null ? p.openNow : openNow(p.hours);
    const rate = p.rating ? `<span class="lzp-rate"><b>${(+p.rating).toFixed(1)}</b>${starsHTML(+p.rating)}${p.reviews ? `<small>(${fmtCount(p.reviews)})</small>` : ''}</span>`
      : p.stars ? `<span class="lzp-rate"><b>${p.stars}</b>${starsHTML(p.stars)}<small>hotel</small></span>` : `<span class="lzp-rate lzp-cat">${CATS[p.cat] ? CATS[p.cat].e : '📍'}</span>`;
    const hoursList = Array.isArray(p.hoursList) && p.hoursList.length ? p.hoursList : p.hours ? hoursNice(p.hours).split(' · ') : [];
    const site = p.website ? (/^https?:/.test(p.website) ? p.website : 'https://' + p.website) : '';
    c.innerHTML = `<div class="lzp-ph">${ph.map((u, k) => `<img loading="lazy" alt="" class="${k ? '' : 'on'}" referrerpolicy="no-referrer">`).join('')}<i class="lzp-shade"></i>${rate}<span class="lzp-num">${i + 1}</span>${p.d != null ? `<span class="lzp-dist">📍 ${esc(fmtDist(p.d))}</span>` : ''}${ph.length > 1 ? `<span class="lzp-dots">${ph.map((u, k) => `<i class="${k ? '' : 'on'}"></i>`).join('')}</span>` : ''}</div>
      <div class="lzp-b"><h4 dir="auto"></h4><div class="lzp-sub"><span class="ty" dir="auto"></span>${p.price ? `<span>· ${esc(p.price)}</span>` : ''}${on != null ? `<span class="${on ? 'open' : 'shut'}">· ${esc(TX(on ? 'open' : 'closed'))}</span>` : ''}</div>
      <button class="lzp-more" type="button" aria-expanded="false"><span>${esc(TX('more'))}</span> <i>▾</i></button>
      <div class="lzp-det"><div class="lzp-det-in">
        ${p.why ? '<p class="why" dir="auto"></p>' : ''}
        <ul>${p.address ? `<li class="a"><em>🏠</em><span dir="auto"></span></li>` : ''}${hoursList.length ? `<li class="h"><em>🕒</em><span>${hoursList.map(h => `<span class="hl" dir="auto">${esc(h)}</span>`).join('')}</span></li>` : ''}${p.phone ? `<li><em>📞</em><a dir="ltr" href="tel:${esc(String(p.phone).split(/[;,]/)[0].replace(/[^\d+]/g, ''))}">${esc(String(p.phone).split(/[;,]/)[0])}</a></li>` : ''}${site ? `<li><em>🌐</em><a target="_blank" rel="noopener" href="${esc(site)}">${esc(LZ.domainOf(site))}</a></li>` : ''}</ul>
        <div class="lzp-acts"><button class="lzp-go" type="button">🧭 ${esc(TX('nav'))}</button><a class="lzp-gm" target="_blank" rel="noopener" href="${esc(p.googleUrl || gmapsSearch(p))}">🗺 ${esc(TX('maps'))}</a></div>
      </div></div></div>`;
    $$('.lzp-ph img', c).forEach((im, k) => { im.src = ph[k]; const bad = () => { im.onerror = im.onload = null; im.src = illustration(p.cat); }; im.onerror = bad; if (!/^data:|^\/api\/maps\//.test(ph[k])) im.onload = () => { const w = im.naturalWidth, h = im.naturalHeight; if (w < 160 || h < 110 || w / h > 3.2 || h / w > 2.2) bad(); else im.onload = null; }; });
    $('h4', c).textContent = p.name; $('.lzp-sub .ty', c).textContent = p.type || '';
    if (p.why) $('.why', c).textContent = p.why;
    if (p.address) $('.a span', c).textContent = p.address;
    if (ph.length > 1){ let k = 0; const imgs = $$('.lzp-ph img', c), dots = $$('.lzp-dots i', c); $('.lzp-ph', c).onclick = () => { imgs[k].classList.remove('on'); dots[k].classList.remove('on'); k = (k + 1) % imgs.length; imgs[k].classList.add('on'); dots[k].classList.add('on'); }; }
    $('.lzp-more', c).onclick = e => { const open = !c.classList.contains('open'); c.classList.toggle('open', open); e.currentTarget.setAttribute('aria-expanded', open); $('.lzp-more span', c).textContent = TX(open ? 'less' : 'more'); };
    $('.lzp-go', c).onclick = () => A.sendText(({he:'נווט אותי אל ', ar:'وجّهني إلى '}[lg] || 'Navigate me to ') + p.name, {nav: {name: p.name, lat: p.lat, lon: p.lon, address: p.address, cat: p.cat}}, 'navigate');
    grid.appendChild(c);
  });
  const all = $('.lzp-all', box); if (all) all.onclick = () => { box.classList.add('lzp-showall'); all.remove(); };
  let mapOn = false;
  $('.lzp-maptg', box).onclick = async () => {
    const host = $('.lzp-map', box); mapOn = !mapOn; host.hidden = !mapOn; if (!mapOn || host.dataset.ok) return;
    host.dataset.ok = '1'; host.innerHTML = '<div class="lzm-load"></div>';
    try {
      await leaflet(); host.innerHTML = '';
      const map = L.map(host, {zoomControl: false, attributionControl: true, scrollWheelZoom: false}); tiles(map);
      const pts = [];
      if (d.center && d.center.me){ L.marker([d.center.lat, d.center.lon], {icon: L.divIcon({className: 'lzm-me', html: '<i></i><b></b>', iconSize: [22, 22], iconAnchor: [11, 11]})}).addTo(map); pts.push([d.center.lat, d.center.lon]); }
      list.forEach((p, i) => { L.marker([p.lat, p.lon], {icon: L.divIcon({className: 'lzm-num', html: `<span style="--i:${i}" data-n="${i + 1}"></span>`, iconSize: [28, 34], iconAnchor: [14, 34]}), title: p.name}).addTo(map).on('click', () => { const cc = grid.children[i]; if (cc){ box.classList.add('lzp-showall'); cc.scrollIntoView({behavior: 'smooth', block: 'nearest'}); cc.classList.add('flash'); setTimeout(() => cc.classList.remove('flash'), 1200); } }); pts.push([p.lat, p.lon]); });
      map.fitBounds(pts, {padding: [26, 26], maxZoom: 16});
    } catch(e){ host.innerHTML = `<div class="lzm-load err">⚠️ ${esc(t('Map could not load'))}</div>`; }
  };
  return box;
}
A.registerCard('places', PlacesCard);
A.registerCard('geo-enable', () => {
  const b = el('div', 'geo-inline'); b.innerHTML = `<button class="btn-primary">📍 ${esc(t('Allow location'))}</button>`;
  $('button', b).onclick = async () => { const p = await enable(); if (p){ b.innerHTML = `<span class="ok">✓ ${esc(t('Location enabled'))}</span>`; } };
  return b;
});

/* ================= NAVIGATION ================= */
const ROUTERS = {
  car: ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'],
  foot: ['https://routing.openstreetmap.de/routed-foot/route/v1/foot/', 'https://router.project-osrm.org/route/v1/foot/'],
  bike: ['https://routing.openstreetmap.de/routed-bike/route/v1/bike/']
};
async function route(mode, a, b, signal){
  for (const base of ROUTERS[mode]){
    try {
      const r = await LZ.tfetch(`${base}${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&steps=true`, {}, 12000, signal);
      if (!r.ok) continue; const j = await r.json(); if (j.code !== 'Ok' || !j.routes || !j.routes[0]) continue;
      const rt = j.routes[0];
      // the public demo's foot profile can actually be a car profile — sanity-check walking speed
      if (mode === 'foot' && rt.distance > 300 && rt.distance / rt.duration > 2.6) continue;
      const steps = []; rt.legs.forEach(l => l.steps.forEach(s => steps.push({type: s.maneuver.type, mod: s.maneuver.modifier || '', name: s.name || '', d: Math.round(s.distance), exit: s.maneuver.exit, loc: s.maneuver.location})));
      const line = rt.geometry.coordinates; const keep = line.length > 900 ? Math.ceil(line.length / 900) : 1;
      return {distance: rt.distance, duration: rt.duration, line: line.filter((p, i) => i % keep === 0 || i === line.length - 1).map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]), steps: steps.slice(0, 60)};
    } catch(e){ if (e.name === 'AbortError') throw e; }
  }
  return null;
}
const STEP = {
  en:{depart:'Head', arrive:'Arrive at your destination', turn:'Turn', 'new name':'Continue', continue:'Continue', merge:'Merge', 'on ramp':'Take the ramp', 'off ramp':'Take the exit', fork:'Keep', 'end of road':'Turn', roundabout:'At the roundabout, take exit', rotary:'At the roundabout, take exit', 'exit roundabout':'Exit the roundabout', notification:'Continue', left:'left', right:'right', 'slight left':'slightly left', 'slight right':'slightly right', 'sharp left':'sharp left', 'sharp right':'sharp right', straight:'straight', uturn:'make a U-turn', onto:'onto', on:'on'},
  he:{depart:'צאו', arrive:'הגעתם ליעד', turn:'פנו', 'new name':'המשיכו', continue:'המשיכו', merge:'השתלבו', 'on ramp':'עלו על המחלף', 'off ramp':'צאו במחלף', fork:'הישארו', 'end of road':'בסוף הדרך פנו', roundabout:'בכיכר צאו ביציאה', rotary:'בכיכר צאו ביציאה', 'exit roundabout':'צאו מהכיכר', notification:'המשיכו', left:'שמאלה', right:'ימינה', 'slight left':'קלות שמאלה', 'slight right':'קלות ימינה', 'sharp left':'חדות שמאלה', 'sharp right':'חדות ימינה', straight:'ישר', uturn:'בצעו פניית פרסה', onto:'ל', on:'ב'},
  ar:{depart:'انطلق', arrive:'وصلت إلى وجهتك', turn:'انعطف', 'new name':'تابع', continue:'تابع', merge:'اندمج', 'on ramp':'خذ المنحدر', 'off ramp':'خذ المخرج', fork:'ابقَ', 'end of road':'انعطف', roundabout:'عند الدوار خذ المخرج', rotary:'عند الدوار خذ المخرج', 'exit roundabout':'اخرج من الدوار', notification:'تابع', left:'يسارًا', right:'يمينًا', 'slight left':'قليلًا لليسار', 'slight right':'قليلًا لليمين', 'sharp left':'بحدة لليسار', 'sharp right':'بحدة لليمين', straight:'مباشرة', uturn:'استدر للخلف', onto:'إلى', on:'على'}
};
const ARROW = {left:'⬅', right:'➡', 'slight left':'↖', 'slight right':'↗', 'sharp left':'↙', 'sharp right':'↘', straight:'⬆', uturn:'↩'};
function stepText(s, lg){
  const W = STEP[lg] || STEP.en, verb = W[s.type] || W.continue, mod = s.mod ? (W[s.mod] || s.mod) : '';
  if (s.type === 'arrive') return W.arrive;
  if (s.type === 'roundabout' || s.type === 'rotary') return `${verb} ${s.exit || 1}${s.name ? ' ' + W.onto + ' ' + s.name : ''}`;
  if (s.type === 'depart') return `${verb}${mod ? ' ' + mod : ''}${s.name ? ' ' + W.on + ' ' + s.name : ''}`;
  return `${verb}${mod && s.type !== 'new name' && s.type !== 'continue' ? ' ' + mod : ''}${s.name ? ' ' + W.onto + ' ' + s.name : ''}`;
}
const NAV_RX = /\b(navigate|directions?\s+(to|from)|route\s+to|take me to|how (do|can|should) i (get|walk|go|drive) to|how (far|long) (is it )?(to walk |to drive )?to\b|how far is .{2,60} from (here|me)|walking (route|directions|distance|time)\s*(to)?|walk (me )?to)\b|(^|\s)(נווט|תנווט|ניווט|קח אותי|איך (אני )?מגיעים|איך (אני )?מגיע|איך הולכים|מסלול (הליכה |נסיעה )?(ל|אל)|כמה זמן (ל?הליכה|ללכת|לוקח ללכת|נסיעה) (ל|עד)|כמה רחוק (זה )?(ל|מכאן|ממני))|(خذني|وجّهني|وجهني|كيف أصل|اتجاهات|طريق إلى)/i;
function isNavigate(tx){ return NAV_RX.test(tx || '') && String(tx).length < 220; }
function navDest(text){
  return String(text)
    .replace(/\b(by|on) (foot|walking|car|bike)\b|\bwalking\b|\s(ברגל|בהליכה|ברכב|באופניים)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ')
    .replace(/^(hey|hi|please|pls|can you|could you)[,\s]+/i, '')
    .replace(/^.*?\b(navigate( me)?|take me|directions?|route|get me|walk me|walking (route|directions|distance|time)|how (do|can) i (get|walk|go)|how (far|long)( is it)?( is)?|way)\s+(to\s+|from here to\s+)?/i, '')
    .replace(/^.*?(נווט|תנווט|ניווט|קח אותי|איך (אני )?מגיעים|איך (אני )?מגיע|איך הולכים|מסלול( הליכה| נסיעה)?|דרך|כמה זמן( ל?הליכה| ללכת| לוקח( ללכת)?)?|כמה רחוק)\s*(אותי\s*)?(עד\s*)?(אל\s+|ל(?=\S))?/, '')
    .replace(/^.*?(خذني|وجّهني|وجهني|كيف أصل|اتجاهات|طريق)\s*(إلى\s*)?/, '')
    .replace(/[?？!.]+$/g, '').trim().replace(/^(אל|עד)\s+/, '').replace(/^ל(?=[א-ת]{2})(?!(ונה|ול|ילה|יד)\b)/, '');
}
function navMode(text){ return /\b(walk|walking|on foot|by foot)\b|ברגל|הליכה|ללכת|مشي/i.test(text) ? 'foot' : /\b(bike|cycling|bicycle)\b|אופניים|دراجة/i.test(text) ? 'bike' : /\b(drive|driving|car)\b|ברכב|נסיעה|לנסוע|سيارة/i.test(text) ? 'car' : ''; }
async function runNavigate(text, ctx){
  const {work, signal, um} = ctx, lg = langOf(text), log = x => work.log(x);
  let dest = um && um.meta && um.meta.nav;
  log('Getting your location');
  const here = await get();
  if (!here) return {content: ({he:'כדי לנווט אני צריך את המיקום שלך 📍 אשרו את בקשת המיקום של הדפדפן.', ar:'أحتاج إلى موقعك للملاحة 📍 اسمح بطلب الموقع في المتصفح.'}[lg] || 'To navigate I need your location 📍 Allow the browser’s location request.'), cards: [{type:'geo-enable', data:{at: Date.now()}}]};
  if (!dest){
    const q = navDest(text);
    const prev = ((ctx.conv && ctx.conv.messages) || []).flatMap(m => (m.cards || []).filter(c => c.type === 'places').flatMap(c => (c.data && c.data.places) || []));
    const hit = q && prev.find(p => p.name && (p.name.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(p.name.toLowerCase())));
    const num = !hit && (q.match(/^(#|number |מספר |no\.?\s*)?(\d)$/i) || [])[2];
    if (hit) dest = hit; else if (num && prev[+num - 1]) dest = prev[+num - 1];
    else {
      if (!q) return {content: ({he:'לאן לנווט? כתבו שם של מקום או כתובת.', ar:'إلى أين؟ اكتب اسم مكان أو عنوانًا.'}[lg] || 'Where to? Name a place or an address.')};
      log('Finding ' + q);
      let g = await geocode(q, signal, here).catch(() => null);
      if (!g) g = await photonOne(q, here, signal).catch(() => null);
      if (!g) return {content: ({he:`לא מצאתי את "${q}" במפה.`, ar:`لم أجد "${q}" على الخريطة.`}[lg] || `I couldn't find “${q}” on the map.`)};
      dest = {name: g.name, lat: g.lat, lon: g.lon, address: g.label};
    }
  }
  log('Calculating walking, cycling & driving routes');
  const [foot, bike, car] = await Promise.all([route('foot', here, dest, signal), route('bike', here, dest, signal), route('car', here, dest, signal)]);
  if (!car && !foot && !bike) return {content: ({he:'לא הצלחתי לחשב מסלול כרגע, נסו שוב בעוד רגע.', ar:'تعذر حساب المسار الآن.'}[lg] || "I couldn't calculate a route right now. Please try again in a moment.")};
  log('Drawing the map');
  const straight = dist(here, dest), want = navMode(text);
  const pref = want && ({foot, bike, car})[want] ? want : (straight < 3000 && foot ? 'foot' : car ? 'car' : foot ? 'foot' : 'bike');
  const r0 = ({foot, bike, car})[pref], arrive = new Date(Date.now() + r0.duration * 1000).toLocaleTimeString(lg === 'he' ? 'he-IL' : lg === 'ar' ? 'ar' : 'en-GB', {hour: '2-digit', minute: '2-digit'});
  const parts = [foot && `🚶 ${fmtMin(foot.duration)} (${fmtDist(foot.distance)})`, bike && `🚲 ${fmtMin(bike.duration)}`, car && `🚗 ${fmtMin(car.duration)} (${fmtDist(car.distance)})`].filter(Boolean).join(' · ');
  const content = ({he:`הנה המסלול אל **${dest.name}**: ${parts}. הגעה משוערת ${arrive}.`, ar:`إليك المسار إلى **${dest.name}**: ${parts}. الوصول المتوقع ${arrive}.`}[lg] || `Here's your route to **${dest.name}**: ${parts}. Estimated arrival ${arrive}.`);
  return {content, cards: [{type:'route', data:{v: 2, from: {lat: here.lat, lon: here.lon, label: here.addr ? [here.addr.line, here.addr.city].filter(Boolean).join(', ') : ''}, to: {name: dest.name, lat: dest.lat, lon: dest.lon, address: dest.address || ''}, foot, bike, car, mode: pref, lang: lg}, summary: `You showed a route map to ${dest.name}` + (foot ? `; walk ${Math.round(foot.distance)} m / ${Math.round(foot.duration / 60)} min` : '') + (car ? `; drive ${Math.round(car.distance)} m / ${Math.round(car.duration / 60)} min` : '')}]};
}
async function photonOne(q, near, signal){
  const r = await LZ.tfetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=1${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`, {}, 9000, signal);
  const j = await r.json(), f = j.features && j.features[0]; if (!f) return null;
  const p = f.properties, [lon, lat] = f.geometry.coordinates;
  return {lat, lon, name: p.name || q, label: [p.name, p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.city, p.country].filter(Boolean).join(', ')};
}

/* ---------- maps (Leaflet + free CARTO/OSM tiles) ---------- */
const LEAF = 'https://unpkg.com/leaflet@1.9.4/dist/';
async function leaflet(){ ensureCSS(); if (!document.querySelector(`link[href="${LEAF}leaflet.css"]`)){ const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = LEAF + 'leaflet.css'; document.head.appendChild(l); } await LZ.loadScript(LEAF + 'leaflet.js'); }
function isLightTheme(){ try { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g); return c && (+c[0] * .3 + +c[1] * .59 + +c[2] * .11) > 150; } catch(_){ return false; } }
function tiles(map){
  // keyless OpenStreetMap tiles; on dark themes they are re-coloured with a CSS filter (.lzm-dark in maps.css)
  const dark = !isLightTheme(); map.getContainer().classList.toggle('lzm-dark', dark);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap contributors', crossOrigin: true}).addTo(map);
}
const accColor = () => (getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#00ff9c');
function meIcon(){ return L.divIcon({className: 'lzm-me', html: '<i></i><b></b>', iconSize: [22, 22], iconAnchor: [11, 11]}); }

/* ---------- route card (animated) ---------- */
function RouteCard(d){
  const lg = d.lang || 'en';
  const L2 = k => ({he:{car:'רכב', foot:'הליכה', bike:'אופניים', start:'התחל ניווט', steps:'הוראות דרך', you:'אתם כאן', arr:'הגעה', from:'מהמיקום שלך'}, ar:{car:'سيارة', foot:'مشي', bike:'دراجة', start:'ابدأ الملاحة', steps:'الاتجاهات', you:'أنت هنا', arr:'الوصول', from:'من موقعك'}}[lg] || {car:'Drive', foot:'Walk', bike:'Bike', start:'Start navigation', steps:'Step-by-step', you:'You are here', arr:'Arrive', from:'From your location'})[k];
  const box = el('div', 'lzr'); box.setAttribute('data-noi18n', ''); box.dir = lg === 'en' ? 'ltr' : 'rtl';
  const modes = ['foot', 'bike', 'car'].filter(m => d[m]);
  const IC = {foot: '🚶', bike: '🚲', car: '🚗'};
  box.innerHTML = `<div class="lzr-map"><div class="lzm-load"></div>
      <div class="lzr-eta"><span class="ic"></span><div><b class="t"></b><small class="dd"></small></div><span class="arr"></span></div></div>
    <div class="lzr-body">
      <div class="lzr-ends"><div class="lzr-a"><i class="me"></i><span dir="auto"></span></div><div class="lzr-line"></div><div class="lzr-b"><i class="pin">${PIN_SVG}</i><span><b dir="auto"></b><small dir="auto"></small></span></div></div>
      <div class="lzr-modes">${modes.map(m => `<button type="button" data-m="${m}"><span>${IC[m]} ${L2(m)}</span><b>${fmtMin(d[m].duration)}</b><small>${fmtDist(d[m].distance)}</small></button>`).join('')}</div>
      <details class="lzr-steps"><summary>📋 ${L2('steps')} <span class="n"></span></summary><ol></ol></details>
      <a class="lzr-go" target="_blank" rel="noopener">▶ ${L2('start')}</a></div>`;
  $('.lzr-a span', box).textContent = d.from.label || L2('from');
  $('.lzr-b b', box).textContent = d.to.name; $('.lzr-b small', box).textContent = (d.to.address || '').split(',').slice(0, 3).join(',');
  let map = null, layers = [], anim = 0, mode = d.mode && d[d.mode] ? d.mode : modes[0];
  const clear = () => { cancelAnimationFrame(anim); layers.forEach(x => x.remove()); layers = []; };
  const draw = () => {
    const r = d[mode]; if (!map || !r || !window.L) return; clear();
    const col = mode === 'foot' ? '#4dd8ff' : mode === 'bike' ? '#ffb84d' : accColor();
    const glow = L.polyline([], {color: col, weight: 14, opacity: .22, lineCap: 'round', className: 'lzr-glow'}).addTo(map);
    const core = L.polyline([], {color: col, weight: 5, opacity: .95, lineCap: 'round', dashArray: mode === 'foot' ? '1 10' : null}).addTo(map);
    const comet = L.marker(r.line[0], {icon: L.divIcon({className: 'lzr-comet', html: `<i style="background:${col}"></i>`, iconSize: [16, 16], iconAnchor: [8, 8]}), interactive: false}).addTo(map);
    layers.push(glow, core, comet);
    map.flyToBounds(L.latLngBounds(r.line), {padding: [42, 42], duration: .9, maxZoom: 17});
    const n = r.line.length, T = Math.min(1800, 500 + n * 3); let t0 = 0;
    const step = ts => {
      if (!box.isConnected) return; if (!t0) t0 = ts;
      const k = Math.min(1, (ts - t0) / T), e = 1 - Math.pow(1 - k, 3), upto = Math.max(2, Math.ceil(e * n));
      const pts = r.line.slice(0, upto); glow.setLatLngs(pts); core.setLatLngs(pts); comet.setLatLng(pts[pts.length - 1]);
      if (k < 1){ anim = requestAnimationFrame(step); return; }
      // then the comet keeps travelling the path in a loop (shows direction of travel)
      let t1 = 0; const P = Math.max(3500, Math.min(9000, r.distance * 2));
      const loop = ts2 => { if (!box.isConnected) return; if (!t1) t1 = ts2; const f = ((ts2 - t1) % P) / P; comet.setLatLng(r.line[Math.min(n - 1, Math.floor(f * n))]); anim = requestAnimationFrame(loop); };
      anim = requestAnimationFrame(loop);
    };
    anim = requestAnimationFrame(step);
  };
  const paint = () => {
    const r = d[mode]; if (!r) return;
    $$('.lzr-modes button', box).forEach(b => b.classList.toggle('on', b.dataset.m === mode));
    box.dataset.mode = mode;
    $('.lzr-go', box).href = 'https://www.google.com/maps/dir/?api=1&origin=' + d.from.lat + ',' + d.from.lon + '&destination=' + d.to.lat + ',' + d.to.lon + '&travelmode=' + ({foot: 'walking', bike: 'bicycling', car: 'driving'})[mode];
    $('.lzr-eta .ic', box).textContent = IC[mode]; $('.lzr-eta .t', box).textContent = fmtMin(r.duration); $('.lzr-eta .dd', box).textContent = fmtDist(r.distance);
    $('.lzr-eta .arr', box).textContent = L2('arr') + ' ' + new Date(Date.now() + r.duration * 1000).toLocaleTimeString(lg === 'he' ? 'he-IL' : 'en-GB', {hour: '2-digit', minute: '2-digit'});
    const ol = $('.lzr-steps ol', box); ol.innerHTML = '';
    r.steps.forEach((s, i) => { const li = el('li'); li.style.setProperty('--i', Math.min(i, 20)); li.innerHTML = `<span class="ar">${s.type === 'arrive' ? '🏁' : s.type === 'depart' ? '📍' : (ARROW[s.mod] || '⬆')}</span><span class="tx" dir="auto"></span><span class="dd">${s.d ? fmtDist(s.d) : ''}</span>`; $('.tx', li).textContent = stepText(s, lg); if (s.loc) li.onclick = () => map && map.flyTo([s.loc[1], s.loc[0]], 18, {duration: .6}); ol.appendChild(li); });
    $('.lzr-steps .n', box).textContent = '(' + r.steps.length + ')';
    draw();
  };
  $('.lzr-modes', box).onclick = e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; paint(); };
  const init = async () => {
    try {
      await leaflet(); if (!box.isConnected) return;
      const host = $('.lzr-map', box); $('.lzm-load', host).remove();
      const mh = el('div', 'lzr-leaf'); host.prepend(mh);
      map = L.map(mh, {zoomControl: false, attributionControl: true, scrollWheelZoom: false, tap: true}); tiles(map);
      L.control.zoom({position: lg === 'en' ? 'topright' : 'topleft'}).addTo(map);
      map.fitBounds([[d.from.lat, d.from.lon], [d.to.lat, d.to.lon]], {padding: [50, 50]});
      L.marker([d.from.lat, d.from.lon], {icon: meIcon(), title: L2('you'), zIndexOffset: 500}).addTo(map);
      L.marker([d.to.lat, d.to.lon], {icon: L.divIcon({className: 'lzm-dest', html: PIN_SVG, iconSize: [34, 42], iconAnchor: [17, 40]}), title: d.to.name, zIndexOffset: 600}).addTo(map);
      paint();
      new ResizeObserver(() => map && map.invalidateSize()).observe(mh);
    } catch(e){ const h = $('.lzm-load', box); if (h) h.outerHTML = `<div class="lzm-load err">⚠️ ${esc(t('Map could not load'))}</div>`; }
  };
  paint();
  const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)){ io.disconnect(); init(); } });
  requestAnimationFrame(() => io.observe(box));
  return box;
}
// cards saved by the old version (v1) still render: same data shape
A.registerCard('route', RouteCard);

/* ================= WHERE AM I (live location map card) ================= */
const WHERE_RX = /\b(where am i|where i am|my (current |live )?(location|position|address)|show (me )?(on|my location on) (the |a )?map|what('s| is) my (location|address)|which (city|street|neighbou?rhood) am i)\b|איפה אני|מה המיקום שלי|המיקום שלי|תראה לי (את )?(המיקום|איפה אני)|באיזה (רחוב|עיר|שכונה) אני|מה הכתובת שלי|أين أنا|ما موقعي|موقعي الحالي/i;
function isWhereAmI(tx){ return WHERE_RX.test(tx || '') && String(tx).length < 160 && !isNavigate(tx); }
async function runWhereAmI(text, ctx){
  const lg = langOf(text); ctx.work.log('Getting your live location');
  const p = await get();
  if (!p) return {content: ({he:'אני צריך הרשאת מיקום כדי להראות איפה אתם 📍 אשרו את הבקשה של הדפדפן.', ar:'أحتاج إذن الموقع 📍 اسمح بطلب المتصفح.'}[lg] || 'I need location permission to show where you are 📍 Allow the browser’s request.'), cards: [{type:'geo-enable', data:{at: Date.now()}}]};
  ctx.work.log('Looking up the address');
  const a = (p.addr && p.addr.line) ? p.addr : (await maybeReverse(true)) || {};
  const where = [a.line, a.city].filter(Boolean).join(', ') || `${(+p.lat).toFixed(5)}, ${(+p.lon).toFixed(5)}`;
  const content = ({he:`אתם כרגע ב**${where}**${a.country ? ', ' + a.country : ''}${p.acc ? ` (דיוק של כ-${p.acc} מ')` : ''}.`, ar:`أنت الآن في **${where}**${a.country ? '، ' + a.country : ''}.`}[lg] || `You're at **${where}**${a.country ? ', ' + a.country : ''}${p.acc ? ` (accurate to about ${p.acc} m)` : ''}.`);
  return {content, cards: [{type:'locmap', data:{lat: p.lat, lon: p.lon, acc: p.acc || 0, addr: a, lang: lg, ts: Date.now(), manual: !!locStore().manual}, summary: `You showed the user's location on a map: ${where}`}]};
}
function LocMapCard(d){
  const lg = d.lang || 'en', T = k => ({he:{live:'חי', you:'אתם כאן', open:'פתח בגוגל מפות', copy:'העתק', copied:'הועתק', acc:'דיוק', recenter:'מרכז'}, ar:{live:'مباشر', you:'أنت هنا', open:'افتح في خرائط Google', copy:'نسخ', copied:'تم النسخ', acc:'الدقة', recenter:'توسيط'}}[lg] || {live:'Live', you:'You are here', open:'Open in Google Maps', copy:'Copy', copied:'Copied', acc:'Accuracy', recenter:'Recenter'})[k];
  const box = el('div', 'lzl'); box.setAttribute('data-noi18n', ''); box.dir = lg === 'en' ? 'ltr' : 'rtl';
  const isLive = !d.manual && Date.now() - (d.ts || 0) < 2 * 3600e3;
  box.innerHTML = `<div class="lzl-map"><div class="lzm-load"></div>${isLive ? `<span class="lzl-live"><i></i>${esc(T('live'))}</span>` : ''}<button class="lzl-rc" type="button" title="${esc(T('recenter'))}">◎</button></div>
    <div class="lzl-b"><div class="lzl-ic">${PIN_SVG}</div><div class="lzl-t"><b dir="auto"></b><small dir="auto"></small><code dir="ltr"></code></div></div>
    <div class="lzl-acts"><a class="lzl-gm" target="_blank" rel="noopener">🗺 ${esc(T('open'))}</a><button class="lzl-cp" type="button">📋 ${esc(T('copy'))}</button></div>`;
  let cur = {lat: d.lat, lon: d.lon, acc: d.acc, addr: d.addr || {}}, map = null, mk = null, ring = null;
  const fill = () => {
    const a = cur.addr || {};
    $('.lzl-t b', box).textContent = a.line || a.city || T('you');
    $('.lzl-t small', box).textContent = [a.line ? a.city : '', a.country].filter(Boolean).join(', ') + (cur.acc ? ` · ${T('acc')} ±${cur.acc} m` : '');
    $('.lzl-t code', box).textContent = (+cur.lat).toFixed(5) + ', ' + (+cur.lon).toFixed(5);
    $('.lzl-gm', box).href = 'https://www.google.com/maps/search/?api=1&query=' + cur.lat + ',' + cur.lon;
  };
  fill();
  $('.lzl-cp', box).onclick = e => { A.copyText ? A.copyText((cur.addr && cur.addr.full) || `${cur.lat}, ${cur.lon}`) : navigator.clipboard.writeText(`${cur.lat}, ${cur.lon}`); e.currentTarget.textContent = '✓ ' + T('copied'); };
  const onMove = e => { const p = e.detail; if (!p || !box.isConnected){ if (!box.isConnected) removeEventListener('lz:location', onMove); return; } cur = {lat: p.lat, lon: p.lon, acc: p.acc, addr: p.addr || cur.addr}; fill(); if (map){ mk.setLatLng([p.lat, p.lon]); ring.setLatLng([p.lat, p.lon]).setRadius(Math.max(8, p.acc || 8)); } };
  if (isLive) addEventListener('lz:location', onMove);
  const init = async () => {
    try {
      await leaflet(); if (!box.isConnected) return;
      const host = $('.lzl-map', box); $('.lzm-load', host).remove(); const mh = el('div', 'lzl-leaf'); host.prepend(mh);
      map = L.map(mh, {zoomControl: false, attributionControl: true, scrollWheelZoom: false}); tiles(map);
      map.setView([cur.lat, cur.lon], 13);
      ring = L.circle([cur.lat, cur.lon], {radius: Math.max(8, cur.acc || 8), color: '#4da3ff', weight: 1, fillColor: '#4da3ff', fillOpacity: .15}).addTo(map);
      mk = L.marker([cur.lat, cur.lon], {icon: meIcon(), title: T('you')}).addTo(map);
      setTimeout(() => map && map.flyTo([cur.lat, cur.lon], 17, {duration: 1.4}), 250);
      $('.lzl-rc', box).onclick = () => map.flyTo([cur.lat, cur.lon], 17, {duration: .7});
      new ResizeObserver(() => map && map.invalidateSize()).observe(mh);
    } catch(e){ const h = $('.lzm-load', box); if (h) h.outerHTML = `<div class="lzm-load err">⚠️ ${esc(t('Map could not load'))}</div>`; }
  };
  const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)){ io.disconnect(); init(); } });
  requestAnimationFrame(() => io.observe(box));
  return box;
}
A.registerCard('locmap', LocMapCard);

/* ================= REGISTER TOOLS ================= */
// order matters: findTool() returns the first match (where-am-I → navigation → places)
A.registerTool({id:'whereami', icon:'📍', label:'My location', test: isWhereAmI, run: runWhereAmI});
A.registerTool({id:'navigate', icon:'🧭', label:'Navigation', test: isNavigate, run: runNavigate});
A.registerTool({id:'places', icon:'📍', label:'Places near you', test: tx => isPlaces(tx) && !isNavigate(tx) && !isWhereAmI(tx), run: runPlaces});

/* Integration hook for the intent router (BUI-50): another module can classify a message and call these directly.
   detectLocationIntent(text) → 'whereami' | 'navigate' | 'places' | null
   handle*(text, ctx) take the same ctx as App tools ({work:{log}, signal, conv, um}) and return {content, cards}. */
const noWork = {log(){}};
const ctxOf = c => Object.assign({work: noWork, signal: undefined, conv: (A.state && A.state.current) || {messages: []}}, c || {});
window.LZMaps = {
  detectLocationIntent: tx => isWhereAmI(tx) ? 'whereami' : isNavigate(tx) ? 'navigate' : isPlaces(tx) ? 'places' : null,
  handleWhereAmI: (tx, c) => runWhereAmI(tx, ctxOf(c)),
  handleRoute: (tx, c) => runNavigate(tx, ctxOf(c)),
  handlePlacesQuery: (tx, c) => runPlaces(tx, ctxOf(c)),
  getLocation: get, liveLocation: () => live, geoContext
};

/* "geo-enable" card (also used by tools.js weather): no in-app allow button — it asks the browser directly. */
A.registerCard('geo-enable', (d) => {
  const b = el('div', 'geo-inline lzg');
  const show = (cls, txt) => { b.className = 'geo-inline lzg ' + cls; b.textContent = txt; };
  const recent = d && d.at && Date.now() - d.at < 120e3;   // old chats re-rendered from history never re-ask
  show('wait', '📍 ' + t(recent ? 'Waiting for your browser’s location permission…' : 'Allow location when your browser asks, or set a city in Settings → Location.'));
  (async () => {
    const ps = await permState();
    if (!recent){ if (ps === 'granted') show('ok', '✓ ' + t('Location on')); return; }
    if (ps === 'denied') return show('blocked', '🔒 ' + t('Location is blocked for this site. Click the lock icon next to the address bar → Location → Allow, then ask again.'));
    try { await browserPos(20000); show('ok', '✓ ' + t('Location on. Ask again and I’ll use it.')); }
    catch(e){ show(e.code === 1 ? 'blocked' : 'err', e.code === 1 ? '🔒 ' + t('Location was not allowed. You can allow it from the lock icon next to the address bar.') : '⚠️ ' + t('Could not get your location')); }
  })();
  return b;
});

function ensureCSS(){ if (!document.getElementById('lz-maps-css')){ const l = document.createElement('link'); l.id = 'lz-maps-css'; l.rel = 'stylesheet'; l.href = '/maps.css?v=1'; document.head.appendChild(l); } }
ensureCSS();

/* ================= SETTINGS SECTION ================= */
A.registerSettings && A.registerSettings({id:'location', title:'Location', render(sec){
  const st = locStore();
  sec.innerHTML = `<h3>${esc(t('Location'))}</h3>
  <div class="set-row"><div class="lbl"><b>${esc(t('Use my location'))}</b><small>${esc(t('For nearby places, weather and routes. Stays on this device.'))}</small></div><label class="switch"><input type="checkbox" id="locOn" ${!st.off && (st.granted || st.choice === 'allow') ? 'checked' : ''}><span></span></label></div>
  <div class="set-row"><div class="lbl"><b>${esc(t('Status'))}</b><small id="locStat"></small></div><button class="btn-ghost" id="locTest">📍 ${esc(t('Locate me'))}</button></div>
  <div class="set-row col"><div class="lbl"><b>${esc(t('Manual location'))}</b><small>${esc(t('Optional: a city or address to use instead of GPS'))}</small></div><div class="lab-row"><input type="text" id="locManual" dir="auto" style="flex:1" placeholder="e.g. Tel Aviv, Rothschild Blvd" value="${esc(st.manual ? st.manual.label : '')}"><button class="btn-ghost" id="locSet">${esc(t('Save'))}</button></div></div>`;
  const stat = () => { const s = locStore(); $('#locStat', sec).textContent = s.manual ? t('Manual') + ': ' + s.manual.label : !s.off && s.granted ? (s.last ? t('On') + ' · ' + t('live') + (s.last.addr && s.last.addr.city ? ' · ' + s.last.addr.city : '') + ' · ' + s.last.lat.toFixed(4) + ', ' + s.last.lon.toFixed(4) : t('On')) : s.blocked ? t('Blocked in the browser') : t('Off'); };
  stat();
  $('#locOn', sec).onchange = async e => { if (e.target.checked){ const p = await enable(); if (!p) e.target.checked = false; } else { saveLoc({off: true}); stopWatch(); live = null; } stat(); };
  $('#locTest', sec).onclick = async () => { const p = await enable(); $('#locOn', sec).checked = !!p; stat(); };
  $('#locSet', sec).onclick = async () => { const v = $('#locManual', sec).value.trim(); if (!v){ saveLoc({manual: null}); stat(); return; } const g = await geocode(v).catch(() => null); if (!g) return A.toast(t('Could not find that place'), 'err'); saveLoc({manual: {lat: g.lat, lon: g.lon, label: g.label.split(',').slice(0, 2).join(','), ts: Date.now()}}); A.toast(t('Saved')); stat(); };
}});

window.Geo = {get, enable, prompt, dist, fmtDist, store: locStore, CATS, live: () => live, context: geoContext};
firstVisit();
})();
