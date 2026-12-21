/* Shared “Introducing Lokizen 4 Stark” article — popup + Updates. */
(function(){
'use strict';
var B=[
  {t:'Coding',n:'97',u:'%',w:97,h:'HumanEval: writing Python functions that must pass hidden unit tests. Stark solved 97 of 100, and the code was actually run to check it. That is ahead of Grok 4.7’s published 96.0.'},
  {t:'Speed',n:'0.72',u:'s',w:90,h:'Time until the first words of an answer appear. This is the median over 1,500 live calls to the Lokizenith API, so answers start almost instantly.'},
  {t:'Thinking',n:'100',u:'%',w:100,h:'ARC-Easy: grade-school science reasoning questions. Stark answered all 100 questions in our sample correctly, a perfect score.'},
  {t:'Math',n:'95',u:'%',w:95,h:'MATH-500: competition-level math problems with exact-answer grading. Stark solved 95 of 100, and 93% on GSM8K word problems.'},
  {t:'Files',n:'0.6',u:'s',w:85,h:'File analysis: a spreadsheet question answered in 0.6 seconds with 4 of 4 answers correct, and a 63-page PDF searched in 2.7 seconds.'},
  {t:'Output',n:'137',u:' tok/s',w:73,h:'How fast Stark writes once it starts: about 137 tokens per second, measured over the same live API run.'}
];
function fig(src,cap){return '<figure class="lzsi-fig"><img src="'+src+'" alt="'+cap+'" loading="lazy"><figcaption>'+cap+'</figcaption></figure>';}
function html(){
  return ''+
  '<div class="lzsi-kick">New model · November 2026</div>'+
  '<div class="lzsi-h1">Introducing <span>Lokizen 4 Stark</span></div>'+
  '<p class="lzsi-lead">Lokizen 4.0 Stark is our smartest, fastest and most capable model yet. It thinks deeply when a question is hard, answers in under a second when it isn’t, and turns its replies into real, usable interfaces: tables, charts, live cards and working code.</p>'+
  fig('/media/art-chat.jpg','A long Stark answer with a live pricing UI, tables and charts, from the launch film.')+
  '<h2>What Stark can do</h2>'+
  '<p>Stark was built to be the one assistant you reach for all day. Ask it to plan a product launch and you get a full plan with a market table, pricing cards you can click, a timeline and starter code. Ask it a quick question and the first words appear in about 0.7 seconds. Ask it to think carefully, and it will take the extra time to reason before it answers.</p>'+
  '<p>It writes in a clear voice, in English or Hebrew. It can draft emails, lessons, stories, research briefs and product copy. It can also build things you can actually use: comparison cards, calculators, mind maps, quizzes and small interactive apps, right in the chat.</p>'+
  '<div class="lzsi-grid">'+
  '<div class="lzsi-f"><b>⚡ Instant answers</b><span>Replies start in about 0.72 seconds and stream at around 137 tokens per second.</span></div>'+
  '<div class="lzsi-f"><b>🧩 Answers built like apps</b><span>Rich UI right in the chat: tables, charts, calculators, comparison cards.</span></div>'+
  '<div class="lzsi-f"><b>📂 Reads your files</b><span>PDFs, spreadsheets, Word documents, scans and images, analysed in seconds.</span></div>'+
  '<div class="lzsi-f"><b>🇮🇱 Speaks your language</b><span>Fluent in Hebrew and English, from poems to business emails.</span></div>'+
  '<div class="lzsi-f"><b>💻 LokiCode</b><span>11 languages, live compile, and 97% on HumanEval — ahead of Grok.</span></div>'+
  '<div class="lzsi-f"><b>🎨 Rewind 1.5</b><span>A new image model in chat and in the API, with its own keys in Settings.</span></div>'+
  '</div>'+
  '<h2>Long answers that you can use</h2>'+
  '<p>When you pick Detailed or Long, Stark no longer stops early. Long mode can write up to about 4,500 words, and it continues automatically if a reply is cut off. The point is not just length: a long answer is structured, with headings, next steps, and pieces you can copy or click.</p>'+
  '<p>That is why a launch plan comes back as a document you can actually work from, not a wall of text. Pricing can be a live card with a monthly or yearly toggle. A schedule can be a table. A first version of the product can be a code block you paste into LokiCode.</p>'+
  '<h2>Drop in any file</h2>'+
  '<p>Drag a report, a spreadsheet or a scanned PDF into the chat and ask what matters. Stark reads every sheet and page, finds the numbers behind the story, and gives you clear next steps. You can send several files at once, each with its own progress bar.</p>'+
  '<p>In our tests, a spreadsheet was answered in 0.6 seconds with every check correct, a Word document in 0.4 seconds, a scanned PDF in 1.3 seconds, and a 63-page PDF was searched for a specific fact in 2.7 seconds. Images with text are read too, not just described.</p>'+
  fig('/media/art-files.jpg','Dragging a spreadsheet into chat and getting a clear breakdown of what went wrong, and how to fix it.')+
  '<h2>LokiCode, powered by Stark</h2>'+
  '<p>For coding, open <b>LokiCode</b> from the sidebar. Pick from 11 languages, including Python, JavaScript, TypeScript, C++, C#, Java, Rust, Go, HTML/CSS, MATLAB and LSL, describe what you want, and Stark writes the program in seconds. You can start from scratch or edit existing code, attach an image of a design, and run the result in the live compiler.</p>'+
  '<p>On HumanEval, Stark solved <b>97%</b> of the problems, with every answer actually run against hidden tests. That is ahead of Grok 4.7’s published 96.0, and less than a point behind the top published scores. It is Stark’s strongest head-to-head result.</p>'+
  fig('/media/art-code.jpg','LokiCode writing a program, then running it in a standalone compiler with a live result.')+
  '<h2>3D, design and things you can see</h2>'+
  '<p>Stark can describe and specify 3D objects in careful detail — materials, proportions and how they should be built — so you can turn an idea into a model. The crystal chess king, emerald knot and hourglass in the launch film were shaped from Stark’s own instructions. It can also help with layouts, color, presentations and UI copy when you are designing something of your own.</p>'+
  fig('/media/art-3d.jpg','A 3D model specified by Lokizen 4.0 Stark: an emerald knot on a marble stand.')+
  '<h2>EurekaWorld workspace</h2>'+
  '<p>Type <b>/workspace</b> in chat (it also appears first in the / autocomplete) to open a live preview of an AI-driven EurekaWorld session. A tile of the avatar’s screen refreshes about every second and a half. Type what you want in the tile, or tap it for fullscreen. The AI uses your avatar automatically, and it can only act inside EurekaWorld.</p>'+
  '<p>In testing, the AI talked in English and Hebrew, walked, looked around, built, edited and deleted objects, and ran a script it wrote. A few honest limits: the preview is a simplified drawing of what the avatar sees, not the real viewer picture; EurekaWorld allows only one login per avatar, so the AI and you will kick each other off if you are both in at once; and it can only build where the land allows building.</p>'+
  '<h2>Build with the API</h2>'+
  '<p>Every account can create API keys in Settings → API Keys. Give a key a name, choose <b>Lokizenith</b> (chat), <b>Rewind 1.5</b> (images), or both, then copy it. New keys can be revealed and copied again at any time. The API uses OpenAI’s format, so it works with curl, Python, JavaScript and any tool that accepts a custom address.</p>'+
  '<p>Chat endpoint: <b>https://lokizenith.com/api/v1/chat/completions</b>. Image endpoint: <b>https://lokizenith.com/api/v1/images/generations</b>. The official model name is <b>Lokizenith</b>; older spellings such as “Lokizen 4.0 Stark” still work. The base address <b>https://lokizenith.com/api/v1</b> also accepts chat requests, which helps testers that post to the root. The full guide is on the <a href="/developers" style="color:#9effd8">developers page</a>.</p>'+
  '<p>Standard keys are limited to 30 chat requests a minute and 1,000 a day, and 10 images a minute and 200 a day. Keys owned by an admin or an Ultimate plan have no per-key limits. If someone leaves Ultimate, their limits come back on their own. The API runs on the same free capacity as the site’s chat, so under heavy use it can occasionally be slower.</p>'+
  '<h2>Also coming with: <span class="lzsi-g">Rewind 1.5</span></h2>'+
  '<p>Rewind 1.5 is our new image model. Describe anything — a crystal hummingbird, a rainy Tokyo alley, a jade dragon at sunrise — and get a sharp, detailed picture. It lives in the chat, and in the API, so you can create a Rewind 1.5 key in Settings. Images carry a Rewind 1.5 badge, and no other model names are shown.</p>'+
  '<p>Typical images take a few seconds. The examples below were generated with the live Rewind 1.5 API.</p>'+
  '<div class="lzsi-rw">'+
  '<img src="/media/art-rw1.jpg" alt="Crystal hummingbird">'+
  '<img src="/media/art-rw2.jpg" alt="Bioluminescent jellyfish">'+
  '<img src="/media/art-rw3.jpg" alt="Astronaut and ringed planet">'+
  '<img src="/media/art-rw4.jpg" alt="Tokyo alley in the rain">'+
  '<img src="/media/rw1.jpg" alt="Snow leopard">'+
  '<img src="/media/rw3.jpg" alt="Jade dragon at sunrise">'+
  '</div>'+
  '<h2>Speed, in plain numbers</h2>'+
  '<p>We ran 1,500 live calls through the public API. The median time to first text was <b>0.72 seconds</b>, and output ran at about <b>137 tokens per second</b>. That is why a short question feels instant, and a long answer still starts almost immediately. Speed is not part of the overall ranking against other companies’ models, because their published first-token times often include long “thinking” pauses and are not comparable.</p>'+
  '<h2>Hebrew, and every language you work in</h2>'+
  '<p>Stark is at home in Hebrew and English, and can move between them in the same conversation: a poem, a school explanation, a contract draft, a customer email. The site itself can run in Hebrew too, including Updates and Benchmarks. In our Hebrew reading test (Belebele), Stark scored 86% on a 100-question sample. That test is listed under “also tested”, because the current flagship rivals have not published a score on it.</p>'+
  fig('/media/art-he.jpg','Stark writing a short Hebrew poem about sunrise in Tel Aviv.')+
  '<h2>Safety and honesty</h2>'+
  '<p>Stark is a helpful assistant, not an authority. It can be wrong, especially on new events or private details, so check anything important. Do not share passwords, full card numbers or private keys in a chat. API keys should be treated like passwords: if one leaks, delete it in Settings and create a new one.</p>'+
  '<p>On public benchmarks we never invent a competitor’s number. Where we could not run another model ourselves, we used its published score and labelled it that way. Stark is <b>not first overall</b> in that comparison. Its strengths are speed, coding and the tests in the section below. Its weaker spot is very hard PhD-level science questions, where a long answer was sometimes cut off before the final line. The full, sourced comparison is in Updates → Benchmarks.</p>'+
  '<h2>Tips to get more from Stark</h2>'+
  '<ul class="lzsi-tips"><li>Switch to <b>Lokizen 4.0 Stark</b> in the model menu at the top of the chat.</li><li>Use <b>Detailed</b> or <b>Long</b> when you want a full plan, a lesson, or a document.</li><li>Type <b>/</b> for tools (including <b>/workspace</b>) and <b>@</b> for connected plugins.</li><li>Drop files directly onto the chat, or use + to attach several at once.</li><li>Open <b>LokiCode</b> for programs you want to run, not just read.</li><li>Create API keys in Settings when you want Stark or Rewind 1.5 inside your own apps.</li><li>If a reply stops early, ask it to continue — Long mode will also resume on its own.</li></ul>'+
  '<h2>Lokizen 4.0 Stark leads in…</h2>'+
  '<div class="lzsi-bh"></div><div class="lzsi-bc"><div class="lzsi-num"></div><div class="lzsi-bar"><i></i></div><p class="lzsi-bt" style="margin:0"></p></div>'+
  '<p class="lzsi-note">These are Stark’s own scores, measured by Lokiz Studios through the live API in November 2026 on 100-question samples (1,500 calls for speed). They are not an overall ranking. See Updates → Benchmarks for the full head-to-head comparison with Gemini, GPT, Claude and Grok, including sources.</p>'+
  fig('/media/art-bench.jpg','The launch film’s benchmark board: real standout scores, not an overall #1 claim.')+
  '<h2>Try it now</h2>'+
  '<p>Stark is ready in the model menu. Start a new chat, type <b>/</b> for tools, and see what it can build for you. The launch film at the top of this article is also the fastest way to watch every new piece in about two minutes.</p>';
}
function bind(root){
  var tabs=root.querySelector('.lzsi-bh'),num=root.querySelector('.lzsi-num'),bar=root.querySelector('.lzsi-bar i'),bt=root.querySelector('.lzsi-bt');
  if(!tabs||!num) return;
  tabs.innerHTML='';
  function pick(i){[].forEach.call(tabs.children,function(c,j){c.classList.toggle('on',i===j);});var b=B[i];num.innerHTML=b.n+'<small>'+b.u+'</small>';if(bar){bar.style.width='0';requestAnimationFrame(function(){requestAnimationFrame(function(){bar.style.width=b.w+'%';});});}if(bt)bt.textContent=b.h;}
  B.forEach(function(b,i){var x=document.createElement('button');x.className='lzsi-tab';x.type='button';x.textContent=b.t;x.onclick=function(){pick(i);};tabs.appendChild(x);});
  pick(0);
}
function mount(el){el.innerHTML=html();bind(el);}
window.StarkArticle={html:html,bind:bind,mount:mount};
})();
