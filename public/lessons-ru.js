/* LokiLessons — עברית מרוסית · Иврит с русского.
   Hebrew from zero for Russian-speaking first graders, up to 2nd-grade level.
   Instructions in Russian, Hebrew with nikud, real playable games. */
(function(){
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a, n) => shuffle(a).slice(0, n);

/* ---------- content ---------- */
// he = letter, name = Hebrew name, ru = closest Russian sound ('' = no match), ex = example word, exRu, note (Russian)
const LETTERS = [
  {he:'א', name:'אָלֶף', ru:'—', ex:'אַבָּא', exRu:'папа', note:'Сама по себе почти не звучит — слышен гласный рядом с ней.'},
  {he:'ב', name:'בֵּית', ru:'Б', ex:'בַּיִת', exRu:'дом', note:'С точкой — Б, без точки (ב) — В.'},
  {he:'ג', name:'גִּימֶל', ru:'Г', ex:'גֶּשֶׁם', exRu:'дождь'},
  {he:'ד', name:'דָּלֶת', ru:'Д', ex:'דֶּלֶת', exRu:'дверь'},
  {he:'ה', name:'הֵא', ru:'—', ex:'הַר', exRu:'гора', note:'Лёгкий выдох, как английский h. В русском такого звука нет.'},
  {he:'ו', name:'וָו', ru:'В', ex:'וֶרֶד', exRu:'роза', note:'Может быть и гласными О / У (וֹ, וּ).'},
  {he:'ז', name:'זַיִן', ru:'З', ex:'זְאֵב', exRu:'волк'},
  {he:'ח', name:'חֵית', ru:'—', ex:'חָתוּל', exRu:'кот', note:'Гортанный Х, глубже русского Х. В русском такого звука нет — тренируемся!'},
  {he:'ט', name:'טֵית', ru:'Т', ex:'טוֹב', exRu:'хороший'},
  {he:'י', name:'יוֹד', ru:'Й', ex:'יֶלֶד', exRu:'мальчик', note:'Й, а рядом с гласными помогает читать И / Е.'},
  {he:'כ', name:'כַּף', ru:'К', ex:'כֶּלֶב', exRu:'собака', note:'С точкой — К, без точки (כ) — Х. В конце слова: ך.'},
  {he:'ל', name:'לָמֶד', ru:'Л', ex:'לֶחֶם', exRu:'хлеб'},
  {he:'מ', name:'מֵם', ru:'М', ex:'מַיִם', exRu:'вода', note:'В конце слова пишется ם.'},
  {he:'נ', name:'נוּן', ru:'Н', ex:'נֵר', exRu:'свеча', note:'В конце слова пишется ן.'},
  {he:'ס', name:'סָמֶךְ', ru:'С', ex:'סֵפֶר', exRu:'книга'},
  {he:'ע', name:'עַיִן', ru:'—', ex:'עֵץ', exRu:'дерево', note:'Гортанный звук, в русском его нет. В начале слова слышен гласный.'},
  {he:'פ', name:'פֵּא', ru:'П', ex:'פֶּרַח', exRu:'цветок', note:'С точкой — П, без точки (פ) — Ф. В конце слова: ף.'},
  {he:'צ', name:'צָדִי', ru:'Ц', ex:'צִפּוֹר', exRu:'птица', note:'Как русское Ц. В конце слова: ץ.'},
  {he:'ק', name:'קוֹף', ru:'К', ex:'קוֹף', exRu:'обезьяна'},
  {he:'ר', name:'רֵישׁ', ru:'Р', ex:'רֹאשׁ', exRu:'голова', note:'Ивритское Р гортанное, не как русское раскатистое.'},
  {he:'ש', name:'שִׁין', ru:'Ш', ex:'שֶׁמֶשׁ', exRu:'солнце', note:'Точка справа — Ш, точка слева (שׂ) — С.'},
  {he:'ת', name:'תָּו', ru:'Т', ex:'תַּפּוּחַ', exRu:'яблоко'}
];
const FINALS = [
  {he:'ך', of:'כ', ex:'מֶלֶךְ', exRu:'король'}, {he:'ם', of:'מ', ex:'שָׁלוֹם', exRu:'привет / мир'},
  {he:'ן', of:'נ', ex:'בֵּן', exRu:'сын'}, {he:'ף', of:'פ', ex:'כֶּסֶף', exRu:'деньги'},
  {he:'ץ', of:'צ', ex:'עֵץ', exRu:'дерево'}
];
// [hebrew with nikud, russian, emoji, plain hebrew for building]
const WORDS = {
  'Семья и люди': [['אַבָּא','папа','👨','אבא'],['אִמָּא','мама','👩','אמא'],['יֶלֶד','мальчик','👦','ילד'],['יַלְדָּה','девочка','👧','ילדה'],['תִּינוֹק','малыш','👶','תינוק'],['סַבָּא','дедушка','👴','סבא'],['סַבְתָּא','бабушка','👵','סבתא'],['חָבֵר','друг','🧑‍🤝‍🧑','חבר'],['מוֹרָה','учительница','👩‍🏫','מורה'],['מֶלֶךְ','король','👑','מלך'],['בֵּן','сын','🧒','בן'],['בַּת','дочь','🎀','בת']],
  'Животные': [['כֶּלֶב','собака','🐶','כלב'],['חָתוּל','кот','🐱','חתול'],['סוּס','лошадь','🐴','סוס'],['פָּרָה','корова','🐮','פרה'],['צִפּוֹר','птица','🐦','ציפור'],['דָּג','рыба','🐟','דג'],['אַרְיֵה','лев','🦁','אריה'],['פִּיל','слон','🐘','פיל'],['קוֹף','обезьяна','🐵','קוף'],['דֹּב','медведь','🐻','דב'],['זְאֵב','волк','🐺','זאב'],['פַּרְפַּר','бабочка','🦋','פרפר']],
  'Цвета': [['אָדֹם','красный','🔴','אדום'],['כָּחֹל','синий','🔵','כחול'],['יָרֹק','зелёный','🟢','ירוק'],['צָהֹב','жёлтый','🟡','צהוב'],['לָבָן','белый','⚪','לבן'],['שָׁחֹר','чёрный','⚫','שחור'],['וָרֹד','розовый','🌸','ורוד'],['כָּתֹם','оранжевый','🟠','כתום'],['סָגֹל','фиолетовый','🟣','סגול'],['חוּם','коричневый','🟤','חום']],
  'Числа': [['אֶחָד','один','1️⃣','אחד'],['שְׁנַיִם','два','2️⃣','שנים'],['שְׁלוֹשָׁה','три','3️⃣','שלושה'],['אַרְבָּעָה','четыре','4️⃣','ארבעה'],['חֲמִשָּׁה','пять','5️⃣','חמישה'],['שִׁשָּׁה','шесть','6️⃣','שישה'],['שִׁבְעָה','семь','7️⃣','שבעה'],['שְׁמוֹנָה','восемь','8️⃣','שמונה'],['תִּשְׁעָה','девять','9️⃣','תשעה'],['עֲשָׂרָה','десять','🔟','עשרה']],
  'Школа и класс': [['סֵפֶר','книга','📖','ספר'],['מַחְבֶּרֶת','тетрадь','📓','מחברת'],['עִפָּרוֹן','карандаш','✏️','עפרון'],['עֵט','ручка','🖊️','עט'],['תִּיק','сумка / рюкзак','🎒','תיק'],['שֻׁלְחָן','стол','🪑','שולחן'],['כִּסֵּא','стул','💺','כסא'],['לוּחַ','доска','🧑‍🏫','לוח'],['דֶּלֶת','дверь','🚪','דלת'],['חַלּוֹן','окно','🪟','חלון'],['בֵּית סֵפֶר','школа','🏫','בית ספר'],['כִּתָּה','класс','🏫','כתה']],
  'Еда и дом': [['לֶחֶם','хлеб','🍞','לחם'],['מַיִם','вода','💧','מים'],['חָלָב','молоко','🥛','חלב'],['תַּפּוּחַ','яблоко','🍎','תפוח'],['בָּנָנָה','банан','🍌','בננה'],['עוּגָה','торт','🎂','עוגה'],['גְּבִינָה','сыр','🧀','גבינה'],['בֵּיצָה','яйцо','🥚','ביצה'],['בַּיִת','дом','🏠','בית'],['חֶדֶר','комната','🛏️','חדר'],['שֶׁמֶשׁ','солнце','☀️','שמש'],['יָרֵחַ','луна','🌙','ירח'],['עֵץ','дерево','🌳','עץ'],['פֶּרַח','цветок','🌸','פרח'],['גֶּשֶׁם','дождь','🌧️','גשם'],['שָׁלוֹם','привет','👋','שלום']]
};
const ALL_WORDS = Object.entries(WORDS).flatMap(([topic, ws]) => ws.map(w => ({topic, he:w[0], ru:w[1], emoji:w[2], plain:w[3]})));
const STAGE_COLORS = [['#3fbf6f','#7be495'],['#8b5cf6','#ff5f8f'],['#ff963c','#ffd23c'],['#38bdf8','#818cf8'],['#f472b6','#a78bfa']];
const CHEERS = ['Молодец!','Ура! Получилось!','Супер!','Ты звезда! ⭐','Отлично! Так держать!','Вау! Как быстро!'];
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch(_){ return false; } };
const STAGES = [
  {n:0, icon:'👋', he:'שָׁלוֹם!', title:'Разговор и приветствия', sub:'Учимся говорить, ещё без чтения',
   desc:'Приветствия, цвета, числа 1–10, животные и семья — на слух и по картинкам. Все подсказки по-русски.',
   sentences:[['שָׁלוֹם!','Привет!'],['מַה שְׁלוֹמְךָ?','Как дела?'],['אֲנִי בְּסֵדֶר, תּוֹדָה','У меня всё хорошо, спасибо'],['בֹּקֶר טוֹב','Доброе утро'],['לַיְלָה טוֹב','Спокойной ночи'],['בְּבַקָּשָׁה','Пожалуйста'],['סְלִיחָה','Извините']]},
  {n:1, icon:'אבג', he:'אוֹתִיּוֹת', title:'Буквы и огласовки', sub:'22 буквы + 5 конечных, звуки и никуд',
   desc:'Каждая буква — со звуком, картинкой и русской подсказкой. Отдельно тренируем звуки, которых нет в русском: ח, ע, ה.',
   sentences:[['א ב ג ד ה','Алеф, бет, гимель, далет, хе'],['בַּיִת','дом — читаем по буквам: ב + ַ + י + ִ + ת'],['שָׁלוֹם','привет — в конце ם']]},
  {n:2, icon:'🍎', he:'מִלִּים', title:'Первые слова', sub:'Читаем слова с никудом, 300–400 слов',
   desc:'Слово — картинка — звук. Семья, животные, цвета, числа, школа и еда. Русские подсказки постепенно исчезают.',
   sentences:[['זֶה כֶּלֶב','Это собака'],['זֹאת חֲתוּלָה','Это кошка'],['אֲנִי אוֹהֵב תַּפּוּחַ','Я люблю яблоко'],['הַסֵּפֶר עַל הַשֻּׁלְחָן','Книга на столе']]},
  {n:3, icon:'💬', he:'מִשְׁפָּטִים', title:'Предложения и разговор', sub:'Я / ты / он, глаголы в настоящем времени',
   desc:'Собираем предложения, задаём вопросы и читаем короткие истории с никудом. Диалоги с лисёнком Локи.',
   sentences:[['אֲנִי לוֹמֵד עִבְרִית','Я учу иврит'],['הִיא קוֹרֵאת סֵפֶר','Она читает книгу'],['אֵיפֹה הַתִּיק שֶׁלִּי?','Где моя сумка?'],['אֲנַחְנוּ מְשַׂחֲקִים בֶּחָצֵר','Мы играем во дворе'],['הוּא רָץ מַהֵר','Он быстро бежит']]},
  {n:4, icon:'🎓', he:'כִּתָּה ב׳', title:'Уровень 2 класса', sub:'Чтение почти без никуда, понимание текста, письмо',
   desc:'Короткие тексты, вопросы по прочитанному, мужской/женский род, единственное/множественное число, 800–1000 слов.',
   sentences:[['הַיֶּלֶד קָרָא סֵפֶר בַּבֹּקֶר','Мальчик читал книгу утром'],['הַיַּלְדוֹת מְשַׂחֲקוֹת בַּגַּן','Девочки играют в саду'],['מָחָר נֵלֵךְ לְבֵית הַסֵּפֶר','Завтра мы пойдём в школу']]}
];

/* ---------- progress ---------- */
const KEY = 'lz.lessonsRu';
let prog = {stars:0, done:{}, best:{}};
try { prog = Object.assign(prog, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch(_){}
const saveProg = () => { try { localStorage.setItem(KEY, JSON.stringify(prog)); } catch(_){} };
function award(game, stars){
  prog.stars += stars;
  prog.done[game] = (prog.done[game] || 0) + 1;
  prog.best[game] = Math.max(prog.best[game] || 0, stars);
  saveProg();
}

/* ---------- speech ---------- */
function speak(text, lang){
  try {
    const u = new SpeechSynthesisUtterance(String(text).replace(/[֑-ׇ]/g, m => m));
    u.lang = lang || 'he-IL'; u.rate = 0.82;
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith((lang || 'he').slice(0, 2)));
    if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch(_){}
}
const speakBtn = (text, lang) => `<button type="button" class="lru-speak" data-speak="${esc(text)}" data-lang="${lang || 'he-IL'}" aria-label="Послушать">🔊</button>`;

/* ---------- overlay shell ---------- */
let overlay = null;
function open(){
  close();
  overlay = document.createElement('div');
  overlay.className = 'lru-overlay';
  overlay.id = 'lessonsRuOverlay';
  overlay.innerHTML = `<div class="lru-shell" role="dialog" aria-label="Иврит с русского">
    <header class="lru-head">
      <button type="button" class="lru-close" id="lruClose" aria-label="Закрыть">✕</button>
      <div class="lru-title"><b dir="rtl">עברית מרוסית</b><span>· Иврит с русского</span>
        <small>Учим иврит с нуля · 1 класс → уровень 2 класса</small></div>
      <div class="lru-stars" title="Звёзды">⭐ <b id="lruStars">${prog.stars}</b></div>
    </header>
    <div class="lru-stars-bg" aria-hidden="true"></div>
    <div class="lru-body" id="lruBody"></div>
  </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add('lru-open');
  $('#lruClose', overlay).onclick = close;
  overlay.addEventListener('click', e => {
    const b = e.target.closest('[data-speak]');
    if (b){ speak(b.dataset.speak, b.dataset.lang); }
  });
  const bg = $('.lru-stars-bg', overlay);
  if (bg && !reducedMotion()){
    for (let i = 0; i < 42; i++){
      const st = document.createElement('i');
      const bub = i % 6 === 0, sz = bub ? 10 + Math.random()*22 : 2 + Math.random()*3;
      st.className = bub ? 'bub' : '';
      st.style.cssText = `left:${Math.random()*100}%;top:${bub?100:Math.random()*100}%;width:${sz}px;height:${sz}px;animation-delay:${-Math.random()*8}s;${bub?`animation-duration:${9+Math.random()*9}s;`:''}`;
      bg.appendChild(st);
    }
  }
  renderMap();
}
function close(){
  if (overlay){ overlay.remove(); overlay = null; document.body.classList.remove('lru-open'); }
  try { speechSynthesis.cancel(); } catch(_){}
}
const body = () => $('#lruBody', overlay);
function refreshStars(){ const el = $('#lruStars', overlay); if (el) el.textContent = prog.stars;
  const box = $('.lru-stars', overlay); if (box && !reducedMotion()){ box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump'); } }
/* ---------- fun fx: confetti, star bursts, fox cheers ---------- */
function confetti(n){
  if (!overlay || reducedMotion()) return;
  const shell = $('.lru-shell', overlay); if (!shell) return;
  const layer = document.createElement('div'); layer.className = 'lru-confetti';
  const colors = ['#ff963c','#ffd23c','#3fbf6f','#38bdf8','#ff5f8f','#a78bfa'];
  for (let i = 0; i < (n || 90); i++){
    const c = document.createElement('i');
    const sz = 6 + Math.random() * 8;
    c.style.cssText = `left:${Math.random()*100}%;width:${sz}px;height:${sz*(0.4+Math.random())}px;background:${colors[i%colors.length]};animation-duration:${1.6+Math.random()*1.6}s;animation-delay:${Math.random()*0.35}s;${Math.random()<0.4?'border-radius:50%;':''}`;
    layer.appendChild(c);
  }
  shell.appendChild(layer);
  setTimeout(() => layer.remove(), 3800);
}
function burst(el){
  if (!el || !overlay || reducedMotion()) return;
  const shell = $('.lru-shell', overlay); if (!shell) return;
  const r = el.getBoundingClientRect(), sr = shell.getBoundingClientRect();
  const layer = document.createElement('div'); layer.className = 'lru-burst';
  layer.style.left = (r.left - sr.left + r.width/2) + 'px';
  layer.style.top = (r.top - sr.top + r.height/2) + 'px';
  ['⭐','✨','🎉','💛','🌟'].forEach((e, i) => {
    const p = document.createElement('i'); p.textContent = e;
    const ang = (i / 5) * Math.PI * 2 + Math.random() * 0.6, d = 46 + Math.random() * 42;
    p.style.setProperty('--dx', Math.cos(ang) * d + 'px');
    p.style.setProperty('--dy', Math.sin(ang) * d - 26 + 'px');
    p.style.fontSize = (15 + Math.random() * 13) + 'px';
    layer.appendChild(p);
  });
  shell.appendChild(layer);
  setTimeout(() => layer.remove(), 950);
}
function cheerHTML(extra){
  return `<div class="lru-cheer"><span class="lru-fox cheer">🦊</span><b>${CHEERS[Math.floor(Math.random()*CHEERS.length)]}</b>${extra || ''}</div>`;
}
function setProgress(done, total){
  const f = $('#lruProgressFill', overlay);
  if (f) f.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
}

/* ---------- map ---------- */
function currentStage(){
  const games = (prog.done.match || 0) + (prog.done.words || 0) + (prog.done.build || 0);
  return Math.min(4, Math.floor(games / 2));
}
function renderMap(){
  const b = body(); if (!b) return;
  b.innerHTML = `
  <div class="lru-hero">
    <div class="lru-fox" aria-hidden="true">🦊</div>
    <div><b>Привет! Я Лисёнок Локи!</b>
    <p>Давай выучим иврит вместе! Выбирай остров и нажимай, чтобы играть. Все объяснения — по-русски, а слова на иврите — с огласовками (никуд) и звуком 🔊.</p></div>
  </div>
  <div class="lru-map">
    ${STAGES.map((s, idx) => `
    <button type="button" class="lru-stage${idx === currentStage() ? ' current' : ''}" data-stage="${s.n}" style="--c:${STAGE_COLORS[idx][0]};--c2:${STAGE_COLORS[idx][1]};animation-delay:${idx*0.09}s">
      <span class="lru-stage-num">${s.n}</span>
      <span class="lru-stage-icon">${esc(s.icon)}</span>
      <span class="lru-stage-txt"><b>${esc(s.title)}${idx === currentStage() ? '<span class="lru-current-tag">Сейчас здесь!</span>' : ''}</b><small>${esc(s.sub)}</small>
      <span class="lru-stage-he" dir="rtl">${esc(s.he)}</span></span>
      <span class="lru-stage-go">Играть ▶</span>
    </button>`).join('')}
  </div>
  <h3 class="lru-h3">🎮 Игры</h3>
  <div class="lru-games">
    <button type="button" class="lru-game-card" data-game="match" style="--c:#8b5cf6;animation-delay:0.35s"><span>א=Б</span><b>Соедини буквы</b><small>Иврит ↔ русский: одинаковые звуки</small><em>${prog.done.match ? '⭐ рекорд: ' + (prog.best.match || 0) : 'ещё не играл'}</em></button>
    <button type="button" class="lru-game-card" data-game="words" style="--c:#ff963c;animation-delay:0.43999999999999995s"><span>🍎</span><b>Слово и картинка</b><small>Прочитай слово на иврите и выбери перевод</small><em>${prog.done.words ? '⭐ рекорд: ' + (prog.best.words || 0) : 'ещё не играл'}</em></button>
    <button type="button" class="lru-game-card" data-game="build" style="--c:#38bdf8;animation-delay:0.53s"><span>🧩</span><b>Собери слово</b><small>Поставь буквы иврита в правильном порядке</small><em>${prog.done.build ? '⭐ рекорд: ' + (prog.best.build || 0) : 'ещё не играл'}</em></button>
    <button type="button" class="lru-game-card" data-game="letters" style="--c:#3fbf6f;animation-delay:0.62s"><span>אבג</span><b>Таблица букв</b><small>Все 22 буквы + 5 конечных, со звуком</small><em>справочник</em></button>
  </div>
  <p class="lru-note">Для родителей: путь рассчитан на русскоязычного первоклассника с нулевым ивритом. Сначала всё объясняется по-русски, затем подсказки постепенно убираются — к уровню 2 класса ребёнок читает короткие тексты почти без огласовок.</p>`;
  $$('.lru-stage', b).forEach(el => el.onclick = () => renderStage(+el.dataset.stage));
  $$('.lru-game-card', b).forEach(el => el.onclick = () => startGame(el.dataset.game));
  b.scrollTop = 0;
}

function renderStage(n){
  const s = STAGES[n], b = body(); if (!b) return;
  const words = n === 0 ? ALL_WORDS.filter(w => ['Семья и люди','Цвета','Числа'].includes(w.topic)).slice(0, 12)
    : n === 1 ? LETTERS.slice(0, 8).map(l => ({he:l.ex, ru:l.exRu, emoji:'🔤'}))
    : n === 2 ? ALL_WORDS.slice(0, 12)
    : ALL_WORDS.slice(12, 24);
  b.innerHTML = `
  <button type="button" class="lru-back" id="lruBack">‹ К карте</button>
  <div class="lru-stage-hero" style="--c:${STAGE_COLORS[n][0]};--c2:${STAGE_COLORS[n][1]};border-color:${STAGE_COLORS[n][0]}"><span class="lru-stage-num big">${s.n}</span>
    <div><h3>${esc(s.title)}</h3><p>${esc(s.desc)}</p></div></div>
  <h4 class="lru-h3">💬 Фразы этапа — нажимай 🔊 и повторяй</h4>
  <div class="lru-sentences">
    ${s.sentences.map(([he, ru], i) => `<div class="lru-sentence" style="animation-delay:${i*0.07}s"><span dir="rtl" class="lru-he">${esc(he)}</span><span class="lru-ru">${esc(ru)}</span>${speakBtn(he)}</div>`).join('')}
  </div>
  <h4 class="lru-h3">📚 Слова этапа</h4>
  <div class="lru-wordgrid">
    ${words.map((w, i) => `<div class="lru-wordcard" style="animation-delay:${i*0.05}s"><span class="lru-emoji">${w.emoji}</span><b dir="rtl">${esc(w.he)}</b><small>${esc(w.ru)}</small>${speakBtn(w.he)}</div>`).join('')}
  </div>
  <div class="lru-stage-games">
    <button type="button" class="lru-btn primary" data-game="${n <= 1 ? 'match' : 'words'}">🎮 Играть в игру этапа</button>
    <button type="button" class="lru-btn" data-game="build">🧩 Собери слово</button>
  </div>`;
  $('#lruBack', b).onclick = renderMap;
  $$('[data-game]', b).forEach(el => el.onclick = () => startGame(el.dataset.game));
  b.scrollTop = 0;
}

/* ---------- games ---------- */
function startGame(name){
  if (name === 'match') gameMatch();
  else if (name === 'words') gameWords();
  else if (name === 'build') gameBuild();
  else if (name === 'letters') renderLetters();
}
function gameShell(title, instr){
  const b = body();
  b.innerHTML = `<button type="button" class="lru-back" id="lruBack">‹ К карте</button>
    <h3 class="lru-game-title">${title}</h3><p class="lru-instr">${instr}</p>
    <div class="lru-scorebar"><span id="lruProgress"></span><span id="lruScore"></span></div><div class="lru-progress-track"><div class="lru-progress-fill" id="lruProgressFill"></div></div>
    <div id="lruGame"></div><div class="lru-feedback" id="lruFeedback" aria-live="polite"></div>`;
  $('#lruBack', b).onclick = renderMap;
  b.scrollTop = 0;
  return $('#lruGame', b);
}
function finishGame(game, score, total, againFn){
  const stars = score === total ? 3 : score >= total * 0.7 ? 2 : score >= total * 0.4 ? 1 : 0;
  award(game, stars); refreshStars(); setProgress(1, 1); confetti(stars === 3 ? 140 : 80);
  const fb = $('#lruFeedback', overlay);
  fb.innerHTML = `<div class="lru-finish"><div class="lru-finish-stars">${'⭐'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>
    <b>${score} из ${total}</b><p>${stars === 3 ? 'Идеально! Ты чемпион! 🏆' : stars >= 1 ? 'Отличная работа! Так держать! 💪' : 'Хорошая попытка! Попробуй ещё раз 🌱'}</p>
    <button type="button" class="lru-btn primary" id="lruAgain">🔁 Играть ещё</button>
    <button type="button" class="lru-btn" id="lruToMap">🗺 К карте</button></div>`;
  $('#lruAgain', fb).onclick = againFn;
  $('#lruToMap', fb).onclick = renderMap;
}

/* Game A: Hebrew <-> Russian letter matching by sound */
function gameMatch(){
  const pool = LETTERS.filter(l => l.ru && l.ru !== '—');
  const pairs = pick(pool, 6);
  const g = gameShell('א=Б Соедини буквы', 'Нажми букву иврита, а потом русскую букву с <b>тем же звуком</b>. Например: ב = Б, ש = Ш.');
  let selHe = null, matched = 0, mistakes = 0;
  const heCol = shuffle(pairs), ruCol = shuffle(pairs);
  g.innerHTML = `<div class="lru-match">
    <div class="lru-match-col">${heCol.map(l => `<button type="button" class="lru-letter he" data-he="${esc(l.he)}"><b dir="rtl">${esc(l.he)}</b><small>${esc(l.name)}</small></button>`).join('')}</div>
    <div class="lru-match-mid">⇄</div>
    <div class="lru-match-col">${ruCol.map(l => `<button type="button" class="lru-letter ru" data-ru="${esc(l.ru)}"><b>${esc(l.ru)}</b></button>`).join('')}</div>
  </div>
  <div class="lru-note">💡 Звуки без русской пары: <b dir="rtl">ח</b> (гортанный Х), <b dir="rtl">ע</b> и <b dir="rtl">ה</b> — их тренируем отдельно в таблице букв.</div>`;
  const upd = () => { setProgress(matched, pairs.length); $('#lruProgress', overlay).textContent = `Соединено: ${matched} / ${pairs.length}`; $('#lruScore', overlay).textContent = mistakes ? `Ошибок: ${mistakes}` : ''; };
  upd();
  $$('.lru-letter.he', g).forEach(btn => btn.onclick = () => {
    if (btn.classList.contains('done')) return;
    $$('.lru-letter.he', g).forEach(x => x.classList.remove('sel'));
    btn.classList.add('sel'); selHe = btn.dataset.he;
    const l = LETTERS.find(x => x.he === selHe);
    if (l) speak(l.name + '. ' + l.ex);
  });
  $$('.lru-letter.ru', g).forEach(btn => btn.onclick = () => {
    if (btn.classList.contains('done')) return;
    const fb = $('#lruFeedback', overlay);
    if (!selHe){ fb.innerHTML = '<p class="lru-warn">Сначала нажми букву иврита справа 👉</p>'; return; }
    const l = LETTERS.find(x => x.he === selHe);
    if (l && l.ru === btn.dataset.ru){
      btn.classList.add('done');
      const heBtn = $(`.lru-letter.he[data-he="${selHe}"]`, g);
      heBtn.classList.add('done'); heBtn.classList.remove('sel');
      matched++; selHe = null;
      fb.innerHTML = cheerHTML(`<span>Правильно! <b dir="rtl">${esc(l.he)}</b> = ${esc(l.ru)} — как в слове <b dir="rtl">${esc(l.ex)}</b> (${esc(l.exRu)})</span>`);
      burst(btn); burst(heBtn);
      speak(l.ex);
      upd();
      if (matched === pairs.length) finishGame('match', Math.max(0, pairs.length - mistakes), pairs.length, gameMatch);
    } else {
      mistakes++; btn.classList.add('shake');
      setTimeout(() => btn.classList.remove('shake'), 450);
      fb.innerHTML = `<p class="lru-warn">Не совсем. Послушай ещё раз: <b dir="rtl">${esc(selHe)}</b> — какой это звук?</p>`;
      if (l) speak(l.name);
      upd();
    }
  });
}

/* Game B: word-picture / translation choice */
function gameWords(){
  const rounds = pick(ALL_WORDS, 10);
  const g = gameShell('🍎 Слово и картинка', 'Прочитай слово на иврите (справа налево!) и выбери правильный перевод.');
  let i = 0, score = 0;
  function round(){
    if (i >= rounds.length){ g.innerHTML = ''; finishGame('words', score, rounds.length, gameWords); return; }
    const w = rounds[i];
    const opts = shuffle([w, ...pick(ALL_WORDS.filter(x => x.ru !== w.ru), 3)]);
    setProgress(i, rounds.length); $('#lruProgress', overlay).textContent = `Вопрос ${i + 1} / ${rounds.length}`;
    $('#lruScore', overlay).textContent = `⭐ ${score}`;
    $('#lruFeedback', overlay).innerHTML = '';
    g.innerHTML = `<div class="lru-word-q">
        <span class="lru-emoji big">${w.emoji}</span>
        <b dir="rtl" class="lru-he-big">${esc(w.he)}</b>
        ${speakBtn(w.he)}
        <small>Тема: ${esc(w.topic)}</small>
      </div>
      <div class="lru-opts">${opts.map(o => `<button type="button" class="lru-opt" data-ru="${esc(o.ru)}">${esc(o.ru)}</button>`).join('')}</div>`;
    $$('.lru-opt', g).forEach(btn => btn.onclick = () => {
      const ok = btn.dataset.ru === w.ru;
      $$('.lru-opt', g).forEach(x => { x.disabled = true; if (x.dataset.ru === w.ru) x.classList.add('right'); });
      if (ok){ score++; btn.classList.add('right'); }
      else btn.classList.add('wrong');
      if (ok) burst(btn);
      $('#lruFeedback', overlay).innerHTML = ok
        ? cheerHTML(`<span><b dir="rtl">${esc(w.he)}</b> — ${esc(w.ru)}</span>`)
        : `<p class="lru-warn">Не совсем. <b dir="rtl">${esc(w.he)}</b> — это «${esc(w.ru)}». Запомни! 🌱</p>`;
      speak(w.he);
      i++;
      setTimeout(round, 1500);
    });
  }
  round();
}

/* Game C: build the word from letters */
function gameBuild(){
  const pool = ALL_WORDS.filter(w => w.plain.length >= 3 && w.plain.length <= 5 && !w.plain.includes(' '));
  const rounds = pick(pool, 6);
  const g = gameShell('🧩 Собери слово', 'Нажимай буквы по порядку, чтобы собрать слово на иврите. Помни: иврит читается <b>справа налево</b> — первая буква справа!');
  let i = 0, score = 0;
  function round(){
    if (i >= rounds.length){ g.innerHTML = ''; finishGame('build', score, rounds.length, gameBuild); return; }
    const w = rounds[i];
    const letters = w.plain.split('');
    let built = [], mistakes = 0;
    setProgress(i, rounds.length); $('#lruProgress', overlay).textContent = `Слово ${i + 1} / ${rounds.length}`;
    $('#lruScore', overlay).textContent = `⭐ ${score}`;
    $('#lruFeedback', overlay).innerHTML = '';
    g.innerHTML = `<div class="lru-word-q">
        <span class="lru-emoji big">${w.emoji}</span>
        <b class="lru-ru-big">${esc(w.ru)}</b>
        <small>Собери это слово на иврите · букв: ${letters.length}</small>
        ${speakBtn(w.he)}
      </div>
      <div class="lru-build-slots" dir="rtl">${letters.map(() => '<span class="lru-slot"></span>').join('')}</div>
      <div class="lru-build-tiles">${shuffle(letters.map((ch, idx) => ({ch, idx}))).map(t => `<button type="button" class="lru-tile" data-ch="${esc(t.ch)}"><b dir="rtl">${esc(t.ch)}</b></button>`).join('')}</div>
      <button type="button" class="lru-btn" id="lruHint">💡 Подсказка</button>`;
    $('#lruHint', g).onclick = () => {
      $('#lruFeedback', overlay).innerHTML = `<p>Подсказка: слово пишется так — <b dir="rtl">${esc(w.he)}</b> (${esc(w.ru)})</p>`;
    };
    $$('.lru-tile', g).forEach(btn => btn.onclick = () => {
      if (btn.disabled) return;
      const need = letters[built.length];
      if (btn.dataset.ch === need){
        btn.disabled = true; btn.classList.add('used');
        built.push(btn.dataset.ch);
        const slots = $$('.lru-slot', g);
        slots[built.length - 1].textContent = btn.dataset.ch;
        slots[built.length - 1].classList.add('filled');
        if (built.length === letters.length){
          if (!mistakes) score++;
          burst($('.lru-build-slots', g));
          $('#lruFeedback', overlay).innerHTML = cheerHTML(`<span><b dir="rtl">${esc(w.he)}</b> — ${esc(w.ru)}${mistakes ? '' : ' · без ошибок ⭐'}</span>`);
          speak(w.he);
          i++;
          setTimeout(round, 1600);
        }
      } else {
        mistakes++; btn.classList.add('shake');
        setTimeout(() => btn.classList.remove('shake'), 450);
        $('#lruFeedback', overlay).innerHTML = '<p class="lru-warn">Эта буква не следующая. Какая буква идёт сейчас? Послушай слово 🔊</p>';
      }
    });
  }
  round();
}

/* ---------- letters table ---------- */
function renderLetters(){
  const b = body(); if (!b) return;
  b.innerHTML = `<button type="button" class="lru-back" id="lruBack">‹ К карте</button>
  <h3 class="lru-game-title">אבג Таблица букв иврита</h3>
  <p class="lru-instr">Нажимай 🔊, чтобы услышать букву и пример. Буквы читаются справа налево.</p>
  <div class="lru-letters">
    ${LETTERS.map((l, i) => `<div class="lru-letter-card" style="animation-delay:${(i%11)*0.045}s">
      <b dir="rtl" class="lru-letter-big">${esc(l.he)}</b>
      <span dir="rtl">${esc(l.name)}</span>
      <span class="lru-letter-ru">${l.ru === '—' ? 'нет русской пары' : '= ' + esc(l.ru)}</span>
      <span class="lru-letter-ex"><b dir="rtl">${esc(l.ex)}</b> · ${esc(l.exRu)}</span>
      ${l.note ? `<small>${esc(l.note)}</small>` : ''}
      ${speakBtn(l.name + '. ' + l.ex)}
    </div>`).join('')}
  </div>
  <h4 class="lru-h3">Конечные буквы — так пишут в конце слова</h4>
  <div class="lru-letters finals">
    ${FINALS.map(f => `<div class="lru-letter-card"><b dir="rtl" class="lru-letter-big">${esc(f.he)}</b>
      <span>конечная от <b dir="rtl">${esc(f.of)}</b></span>
      <span class="lru-letter-ex"><b dir="rtl">${esc(f.ex)}</b> · ${esc(f.exRu)}</span>${speakBtn(f.ex)}</div>`).join('')}
  </div>`;
  $('#lruBack', b).onclick = renderMap;
  b.scrollTop = 0;
}

/* ---------- entry point inside LokiLessons ---------- */
function injectCard(){
  const box = document.getElementById('lsSubjects');
  if (!box || document.getElementById('lsRuCard')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'lsRuCard';
  b.className = 'ls-subject lru-entry';
  b.innerHTML = `<span class="ls-ic">🦊</span><span class="ls-nm"><b>עברית מרוסית · Иврит с русского</b><small>С нуля до 2 класса · игры и буквы</small></span>`;
  b.onclick = open;
  box.insertBefore(b, box.firstChild);
}
const mo = new MutationObserver(() => injectCard());
mo.observe(document.documentElement, {childList: true, subtree: true});
injectCard();

window.LessonsRu = {open, close, LETTERS, WORDS: ALL_WORDS, STAGES};
})();
