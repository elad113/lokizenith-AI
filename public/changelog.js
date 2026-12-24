/* Lokizenith AI — Changelog. Made by Lokiz Studios.
 *
 * ⚠️ EVERY FUTURE UPDATE MUST UPDATE TODAY'S ENTRY IN-PLACE IF AN ENTRY FOR
 *    TODAY ALREADY EXISTS, OR ADD A NEW TOP ENTRY IF IT IS A NEW DAY.
 *    Use `window.Changelog.recordUpdateForToday({ title, new, fixed, changed })`
 *    or edit today's top entry directly so there is never more than 1 entry per day.
 */
(function(){
'use strict';
const TODAY_ISO = new Date().toISOString().slice(0, 10);
const CHANGELOG = [
  {version:'3.2', date:'2026-12-22', title:'Meet LokiBot in More',
   new:[
     'Give your bots a name, skills, fur color and a hat. Chat individually or bring them into a group and mention teammates with @.',
     'Look up sources, compare products, attach text files and export conversations. Schedule tasks in Routines and keep private notes in the encrypted device vault.',
     'For connected accounts, open an isolated Linux desktop or a personal mailbox at bots.lokizenith.com. Review outgoing messages and commands before sending.'
   ], changed:[], fixed:['The legacy computer now stops when secure isolation is unavailable in production.'] },
  {version:'3.1', date: '2026-12-16', title:'A brand-new dark design, a new model picker, and Ultron 4.1 (preview for admins)',
   new:[
     'A completely new look: near-black and dark gray, clean white text, new fonts, and no more neon or animated grid by default',
     'New sidebar with Lokichats at the top. Click it to switch to LokiCode. Below it: New chat, More, Space, Images and Settings, then your chats',
     'More opens a full page of every Lokizenith page as rounded tiles, each with its own custom-drawn icon, with search',
     'New model button at the top, for example Lokizen 4.0 Stark auto. It opens a small menu with Model, Thinking and Answer length, each with its own list',
     'Thinking and Answer length now default to Auto, which picks the right depth and length for each message',
     'Ultron 4.1 appears in the model list. Admins can use it now; everyone else sees it locked with Coming soon',
     'Lokizen 4.0 Stark is now the default model and has no hourly limit',
     'White Log in and Create account buttons in the top bar. The sign-in page is redesigned and opens on Create account',
     'Settings redesigned with every setting kept, custom icons for every tab, and a new Site design option to switch back to the classic theme and background',
     'The site detects phone or computer and shows a layout made for each: a full-screen sidebar, tab strip in Settings, and a picker that fits the screen',
     'Emoji icons across the interface are replaced with custom-drawn icons',
     'Admins get the Admin button in the top bar; every other top-bar button moved to the sidebar, More, or the profile menu',
     'Rewind 1.5 upgrade: every image prompt now gets a realism and detail booster (natural lighting, real textures, sharp focus) unless you ask for a style like cartoon or logo, and the fast engines run more refinement steps for cleaner, more realistic images',
     'Voice messages: tap the microphone to record. A live waveform moves with your voice, the send button becomes Stop, and you can play the clip before sending. It arrives as a voice-message bubble with a waveform, length, play and pause, and a moving progress bar. The AI understands what you said and answers it',
     'Ultron 4.1 (admins): private long-term memory for each user, a built-in science library (electrical engineering, physics, mathematics, geometry, mechanics and chemistry), interactive graphs, charts and geometry with labeled points you can drag, and live formula calculators inside answers',
     'Math and physics symbols render as real formulas everywhere: fractions, roots, vectors, integrals, sums, Greek letters and units',
     'Images you create in chat are collected in Images and in Space',
     'Follow-up suggestions are a clean list under the answer, and the working indicator is plain black and white',
     'The site opens straight into the app: no intro popup and no Click to enter screen'
   ],
   fixed:[
     'On phones, the sidebar let the page behind it show through',
     'On phones, the Answer length list covered the message box',
     'A stray Choose box that appeared in the top-left corner of the model menu',
     'Google sign-in no longer shows the terms popup before an account exists; terms appear only after a new account is created',
     'Special answer blocks (drawings, formula cards, charts) never show raw code or data; if one cannot be drawn, a readable version appears instead',
     'Requests to draw a graph or geometry figure no longer get sent to the image generator',
     'LokiLessons on phones: chapters and tools wrap instead of being cut off'
   ],
   changed:[
     'The old design is still available: Settings, Appearance, Site design, Classic'
   ]
  },
  {version:'3.0', date: '2026-11-25', title:'Stability, Support, a remade Account page, legal pages, chess Impossible, and accounts that last',
   new:[
     'Introducing Lokizen 4 Stark: a long article (also as a first-visit popup) with the launch film, what the model can do, Rewind 1.5, LokiCode, files, the API, EurekaWorld, and interactive scores — open it from the top of Updates',
     'A new colorful, animated placeholder while Rewind 1.5 creates an image',
     'Updates has a View Benchmarks button above the changelog: a redesigned comparison of Lokizen 4.0 Stark against GPT, Claude, Grok and Gemini, with more tests, a speed leaderboard, and a final 1st–5th ranking. Stark was tested live on real questions; the others use published scores',
     'Create Account now opens the Terms and Privacy consent on top of the sign-in card, so it no longer looks frozen. Log out is instant. An email added at sign-up is saved as pending until you click Confirm email in the message from Lokizenith Support',
     'Accounts are stored permanently in the admin users list, update live, and survive site updates. The users list is the same on every device',
     'A rebuilt Command Suite admin panel: organized modules, live user updates, a more comfortable layout on phones, and clearer tools for plans, sessions, codes and logs',
     'Huge, numbered Terms of Service and Privacy Policy, linked from the sidebar, Settings, and sign-up — not only from Create Account',
     'Create Account now opens a consent popup: open Terms and Privacy, tick accept, then continue. Your acceptance is saved on the account',
     'Optional email on sign-up. You can continue with just a username and password',
     'Forgot password: enter your username and, if the account has a confirmed email, Lokizenith Support sends a branded reset email with a green Reset password button to lokizenith.com/reset. The link lasts 30 minutes and works once',
     'Settings → Account remade as organized green cards: profile header with avatar, username and plan tag; email status; code-verified username, password and email changes; sessions and devices; terms acceptance; Log out; and a danger zone. Built for phones, with light motion',
     'Talk to Support from a new top-bar button with a headphones icon, next to Quick. Choose a category and problem, describe it, and get a ticket number. A named support agent replies in 2–10 minutes the first time, then in 1–5 minutes, 24/7. Tickets and statuses stay in the Support panel, and you or support can close them. Opening a ticket, every reply, and status changes are emailed in one Gmail thread from Lokizenith Support if the account has a confirmed email; you can reply to that email and it lands in the ticket at the same time. Otherwise a note in Support asks you to add one, and tickets still work on the site',
     'Changing your username, password, or email opens a floating 6-digit code window. A fresh code is emailed immediately, lasts 10 minutes, and is only valid for that request. The boxes auto-advance, accept paste, and show a countdown, Resend code (30s cooldown, new code replaces the old), and clear errors for a wrong or expired code, with a try limit',
     'Chess remade: smoother board, less lag (the engine runs in a background worker), and an Impossible level powered by a full chess engine that searches millions of positions after your move',
     'The AI can visit websites, read the page, follow links and submit forms (private and internal addresses are blocked)',
     'Routines, richer weather, quiz timers and points, 8 chat-bubble styles, 8 working styles, and new animated backgrounds from earlier today stay in this build',
     'Dev code eureka: 6 months of Ultimate, twice in total, blocked if you already have a subscription'
   ],
   fixed:[
     'Site-wide "Service Unavailable" freezes caused by the server waiting on database writes — saves now run in the background',
     'A later update that hid the top-bar buttons, froze clicks, and could open the site on an account you do not control — sign-in now never uses a cached response or a guessed session, and the account menu, Invite, and notifications stay in the top bar',
     'Updates no longer sign people out; only you or an admin ending a session does that',
     'Permanent admin-granted plans no longer expire, and the PERMANENT tag shows on every device',
     'An account disappearing from the admin users list — implicit database deletes are blocked; only a deliberate admin delete can remove an account',
     'Provider names removed from the chat, LokiCode, the changelog and search labels'
   ],
   changed:[
     'Web search uses many more sources; Wikipedia is limited and ranked lower',
     'File analysis is much stronger, with table-aware CSV, longer PDFs and a document outline',
     'Fera and Stark know who they are and know about Lokiz Studios'
   ]},
  {version:'2.8', date: '2026-11-20', title:'Computer use, Screen share and better voice calls in the Windows app (v1.1.0)',
   new:[
     'Computer use (Windows app): type @ and pick Computer use, then say what you want done. Lokizenith takes control of your PC with its own blue mouse and keyboard. A blue "Lokizenith is in control" banner appears, and it sees your screen live. It clicks, types, scrolls, opens apps and websites, and keeps going until the task is done or you press Stop',
     'Stop any time with the floating Stop button at the top of your screen, the Stop button in the floating bar or in chat, or Ctrl+Alt+S. Every step is shown live in a log',
     'Screen share (Windows app): a floating Stop button stays at the top of your screen and a floating prompt bar stays on top of every app, so you can ask about whatever is on your screen while you work elsewhere (Ctrl+Alt+Space opens the bar)',
     'Voice calls work while Lokizenith controls your PC. Say "also open Spotify" to add to the task or "stop" to stop it, and it tells you when it is done. You can also start a task by voice ("take control and open Chrome")',
     'Voice calls are faster and easier to use: replies start speaking after the first sentence, you can interrupt just by talking, the greeting is shorter, and there are shortcuts (M to mute, Space to interrupt, Esc to end). A call can also be started and controlled from the floating bar',
     'Windows app 1.1.0 grants its own screen, microphone and notification permissions, checks them on first start and shows the exact fix if Windows blocks one. New tray options: Start with Windows (off by default) and Run as administrator, which lets Computer use control admin windows',
     'Computer use is much faster and stays on task: the fastest vision models race each other with instant fallback when one is busy, several actions run per step (e.g. click + type + Enter), no fixed waits, a quicker blue cursor, and it does only what you asked. If it is unsure it asks you in the bar instead of guessing',
     'Screen share answers stream in about a second: the latest screen frame is kept ready so there is no capture delay',
     'The floating command bar can be dragged anywhere and remembers its spot. Close it with X and a small round L button stays on screen to reopen it; closing the bar never stops the task (only Stop does)',
     'Stopping or closing the app now always removes the blue banner, blue mouse and floating windows',
     'On the website, Computer use and Screen share show a popup with a Download for Windows button. In the Android app they are not shown'
   ],
   fixed:[
     'The Download for Windows button now gives the new 1.1.0 installer'
   ],
   changed:[
     'Share screen button next to the voice call button (Windows app; opens the download popup on the website)'
   ]},
  {version:'2.7.1', date: '2026-11-19', title:'Much faster answers, Stability fix, Plugins, fast Vision, Download App, Turbo, and verified LokiCode',
   new:[
     'Settings → Plugins with 12 plugins (Gmail, Google Calendar, Google Drive, GitHub, Spotify, Discord, Dropbox, Todoist, Notion, Slack, plus Weather and Wikipedia). Each has its official logo and name, a Connect button that opens a real authorization page, and @ in chat to use a connected plugin. Tokens are stored encrypted per user on the server, with refresh and Disconnect. Write actions (send email, create an issue, post a message) ask you to confirm first. Weather and Wikipedia work immediately with no account',
     'Photo and file analysis rebuilt for speed: images are compressed on your device, uploaded in parallel, and answered in about a second by a first-token race across Lokizenith vision models, with results cached by hash',
     'Video upload and analysis: attach an MP4 or WebM clip — Lokizenith grabs scene-change keyframes, transcribes the audio, and explains what happens on a timeline',
     'Multi-photo answers (up to 10 at once): each photo is labeled Photo 1, Photo 2, … with its own section, then a comparison and summary, plus tray tools for OCR, compare, alt text, and asking about a region',
     'In this release (shipping alongside this update): Settings → Plugins with at least 8 real, wired plugins including Gmail and GitHub — each with its logo and name, a Connect button that opens a real authorization page, and @ in chat to use connected plugins',
     'In this release (shipping alongside this update): much faster photo and file analysis (under 1 second, or 2 at most), video analysis, and organized answers when you send several photos at once',
     'Download App section (next to LokiCode and Team Chat) with Download for Windows and Download for Android (APK). The Windows and Android apps are independent of the website, can be updated separately, and the PC app has extras the site and APK do not (system tray, global hotkey, local files, offline cache, notifications, auto-update). A user who signs up in either app appears in the website admin users list, and chats stay in sync',
     'Turbo mode: the regular chatbot answers around 10× faster, with stronger thinking, long full answers and custom interactive UI in a few seconds, near-instant verification, and much faster web search',
     'LokiCode now writes only as much code as the task needs — it no longer pads to ~200 lines or repeats the same blocks — and verifies that the result works',
     'LSL in LokiCode was rebuilt for Eureka World: every script is checked with a real OpenSim/OSSL compiler, test-run in an LSL emulator, and auto-fixed for up to 3 rounds',
     'LokiCode can compile and verify JavaScript, TypeScript, Python, HTML/CSS, JSON, Bash and LSL in well under a second, with structure checks for C++, Go, Rust, Java and C#',
     'Fix errors button in LokiCode keeps fixing and re-checking a script until there are 0 errors, and shows each round as it goes',
     'Deep search can go through more than 100 websites, read them, and reach a sourced conclusion in seconds',
     'Trust meter is real and per source: every result gets its own score and a short reason, instead of a single generic meter',
     'Answer length picker next to thinking mode: Short, Medium, Detailed, or Long',
     'Answers now start streaming in about half a second for every message, with smooth typing that never slows them down',
     'The AI can build brand-new custom interactive apps from scratch when you ask for something specific, plus diagrams, drawings, examples, and widgets inside the answer',
     'Settings background library with live previews and names, plus 8 new animated backgrounds: Starfield, Nebula, Liquid, Synthwave, Constellation, Plasma, Embers and Ripples',
     'Deleting a chat opens a glowing red-and-black animated popup with Delete and Cancel, instead of the plain browser confirm box'
   ],
   fixed:[
     'Fixed slow replies: every answer now starts in about 0.3–0.5s on a fast model lane (with automatic fallback), and plugin lookups no longer delay normal messages',
     'Fixed answers sometimes appearing twice (a finished bubble plus a second copy still typing)',
     'Fixed the Short / Medium / Detailed / Long picker so each length really changes the answer (Short = 1–3 sentences … Long = very extensive)',
     'Fixed Gmail, Google Calendar and Google Drive Connect failing with an invalid client secret',
     'Current-events questions now get quick web sources with the trust meter on every model',
     'The site can no longer freeze or crash when saving user data: Firestore writes now happen in the background with short timeouts and retries, only changed documents are written, and chat stays usable if the database is slow or at its free daily limit',
     'Sending a message no longer hangs without a Working indicator while quota or sync calls are slow',
     'The working indicator now stays visible after the next message in a new chat — it was disappearing when the chat redrew itself mid-reply',
     'Asking about an attached video no longer opens the AI video generator',
     'Photo analysis no longer waits for a full JSON card before the first words appear — answers now stream immediately'
   ],
   changed:[
     'The + menu upload accepts photos, videos and office documents, and the tray shows live Photo/Video labels plus keyframe counts',
     'LokiCode verification is now a real compile / run / fix loop, not only a style pass, and today\'s updates are listed in this single changelog entry',
     'Reloading or reopening the site or app now opens a fresh new chat (empty hero) instead of the latest conversation. Previous chats stay in the sidebar and are not added to history until you send the first message',
     'The quick-action chip bar above the prompt (Deep search, Web search, Image, LokiCode, Length, Thinking, Export, Read aloud) was removed. Those features stay in the + menu, the length picker next to thinking mode, message actions, and Settings'
   ]},
  {version:'2.6', date:'2026-11-18', title:'Subscription Plans (Free, Pro & Ultimate), PayPal Instant Sync, Animated Video Banners, Smooth Typewriter Chat, Enlarged Settings, Profiles & Voice Calls',
   new:[
     'Subscription Plans Studio (Replaced Benches with Plans): compare Loki Free ($0/Month), Loki Pro ($7.99/Month with 5× more usage — 125,000 tokens, 15 daily images/16h, 52 LokiCode generations/4h, 85 Lokizen 4.0 Stark messages/6h, 25 file/photo attachments/4h, 12 weekly shared chats, Animated Backgrounds & 4s Video Profile Banner), and Loki Ultimate ($12.99/Month or $5.00/Month prorated upgrade from Pro + one-time 3-Day Free Trial with Unlimited usage, images, LokiCode, Stark & attachments, Ultra Thinking Mode at Turbo speed, and AI Design Studio)',
     'Instant PayPal Subscription Activation & Cancelation Retention: integrated live PayPal Subscription checkout with instant plan activation upon PayPal approval, automatic lower-tier unobtainable lockouts, and cancelation support that preserves your active plan benefits until the end of your billing cycle',
     'Plan Tier Tags (FREE / PRO / ✦ ULTIMATE) & Admin Plan Manager: live plan tags next to your username in the Topbar, Sidebar, Profile Studio, Public Profile, and Admin Directory, plus Admin ability to assign any plan or Special Stark Authorization to any user (including self) without payment',
     'User Profile Studio & 4-Second Looping Video Banners: customize your circular Profile Picture, 600 × 240 image or silent looping 4-second video Banner (Pro+), Display Name (1st change free + 14-day cooldown), Bio, and animated overlays',
     'Team Chat 1000× Redesign: live Group Voice Calls with full-screen incoming call popup (Join / Decline), volume-reactive talking avatar pulse, per-user Local Mute, live Screen Sharing, purple waveform voice messages, and @mention autocomplete',
     'Share Conversation via Unique Link & MATLAB in LokiCode: generate shareable conversation copy links (resets Friday 3:00 PM EST) and compile MATLAB + 8 other languages with interactive stdin input'
   ],
   fixed:[
     'Fixed LokiCode button interactivity and restored full action bar responsiveness across all 9 languages',
     'Fixed AI Chat answers occasionally stopping early or failing by eliminating premature chunk-watchdog aborts and adding multi-layer live streaming failover',
     'Formula Calculator now evaluates every scalar, vector, derivative, and phase-gradient formula in real time inside a spacious unclipped formula box',
     'Admin Command Suite navigation tabs and badges redesigned so buttons and counters never collide or overlap'
   ],
   changed:[
     'AI Chat answers now type out smoothly with fast progressive typewriter streaming (at least 3 seconds of fluid writing) instead of appearing all at once',
     'Settings modal significantly enlarged into a wide, spacious multi-page studio where each section opens on its own dedicated page',
     'Changelog system automatically merges all same-day updates into today’s single changelog entry'
   ]},
  {version:'2.5', date:'2026-11-13', title:'WebSocket Live Sync, Turbo Intelligence Boost, Formula Calculator, Invite Rewards & Auto-Stop Dictation',
   new:[
     'WebSocket real-time synchronization for Team Chat and LokiCode Teams with instant live cursor indicators, reconnect sync, and zero-refresh updates',
     'Formula Calculator tool (Labs, Plus menu, /formula command & inline chat cards) — prompt any formula in math, physics, engineering, finance or everyday domains and calculate interactively with KaTeX rendering',
     'Invite Friends (+25k) sharing system: share your personal referral link so every new account registered through your link automatically awards you +25,000 bonus tokens live',
     'Optional Internet Topic Images: answers about real-world landmarks, animals, science, history, architecture, and places can now attach verified web photos with lightbox & credits',
     'Smart auto-stop voice dictation: improved prompt speech-to-text with Voice Activity Detection that automatically ends recording once you finish speaking'
   ],
   fixed:[
     'Bonus tokens now dynamically expand your active cycle quota ceiling (x / new limit) and cleanly return to the base cycle quota after automatic or admin resets',
     'Updated AI knowledge base with official Lokizenith Studios creator & model architecture attribution (Elad Benczel / אלעד בנצל)'
   ],
   changed:[
     'Turbo reasoning and flagship responses upgraded with next-gen reasoning tiers and parallel failover for significantly higher accuracy and faster delivery',
     'Base usage limit updated to 25,000 tokens per 6-hour cycle; valid gift codes and developer codes are now strictly private during redemption'
   ]},
  {version:'2.4', date:'2026-11-13', title:'Accounts, Live Quota, Gift/Dev Codes, Real-Time Teams & Turbo LokiCode',
   new:[
     'First-visit Log In & Create Account screen with unique Username and Password authentication saved on the server across devices and retained on refresh',
     'Live Usage Remaining progress bar right below Settings displaying % remaining, tokens left, and a live 6-hour reset countdown',
     '0% limit enforcement with quick Gift Code (single-use per account) and unlimited DEV CODE redemption buttons',
     'Lokizenith Admin top bar control ("Reset limit for all") with confirmation dialog that resets every user in real time and displays a live popup with OK',
     'Real-Time Team Chat: create rooms, share with accounts, collaborate live with @ai / Ask AI, and creator access removal',
     'Real-Time LokiCode Teams: create teams, add or remove members, and watch code edits and AI generations update instantaneously for the whole team',
     'Shared Hub & Notifications bell: share chats and code snippets directly with users or publicly, with Like and 1-click Fork into LokiCode'
   ],
   fixed:[
     'Account conversations, settings, LokiCode workspace and code history now sync automatically to the server per account'
   ],
   changed:[
     'LokiCode upgraded to true real-time SSE streaming with instant frame-synced syntax highlighting — dramatically faster code creation and delivery',
     'Moved Shared Hub to the top bar and removed LokiLessons and the floating mascot for a cleaner workspace with ample space for chat history'
   ]},
  {version:'2.3', date:'2026-11-04', title:'Turbo thinking, 12K tokens & supercharged LokiCode',
   new:[
     'Token usage limit raised to 12,000 tokens with automatic reset every 6 hours',
     'Image creation now tracks token spending with 0% limit enforcement',
     'Thinking modes upgraded to modern dropdown with a brand-new “Turbo” mode (10× faster answers with great reasoning) and “Recommended” badge on High',
     'LokiCode supercharged: generates complete scripts of tens or hundreds of lines with an automated syntax/error verification pass before writing',
     'LokiCode editor and page are now fully and infinitely scrollable with line numbers',
     'Loki mascot actively suggests prompt ideas and speaks fresh AI suggestions every 8 seconds',
     'Design Assistant now includes a Refresh button that asks the AI for fresh tailored design ideas'
   ],
   fixed:[
     'Code page scrolling fixed — now supports infinite scrolling on large multi-hundred-line programs',
     'LSL script generation now produces 100% complete, fully working and compilable Second Life scripts'
   ],
   changed:[
     'Thinking level control converted from horizontal track to sleek dropdown menu with detailed mode descriptions'
   ]},
  {version:'2.2', date:'2026-11-04', title:'Places, maps, mascot & a lot more',
   new:[
     'Location & Places: find the best restaurants, museums, cafés and more near you, with photos, distance, hours, phone and website',
     'Navigate: interactive map with the route from your location, car / walking toggle, ETA, turn-by-turn steps and “Start in Google Maps”',
     'Quizzes in regular chat — “create a quiz about …” gives the same interactive quiz as LokiLessons',
     '8 new animated backgrounds: Aurora, Warp, Bokeh, Waves, Horizon, Fireflies, Hex pulse and Orbits',
     'Design assistant in Settings — describe a look or a new background and it is applied live; saved as Custom designs with toggle / undo / delete',
     'Loki, the animated mascot: blinks, follows your cursor, looks around, walks along the message box, thinks while working, talks while answering, celebrates, waves and joins voice calls (Settings → Mascot)',
     'LokiCode interactive terminal: programs that ask for input (Python input(), C++ cin, JS prompt) let you type right in the output window',
     '10 new tools: Weather, Currency converter, Unit converter, QR codes, Timers & reminders, Regex tester, Diagrams, Recipe from ingredients, Text recognition (OCR) and Color palette from image',
     'This changelog, with a “What’s new” badge for every update',
     'Full mobile polish: compact top bar, slide-in sidebar with swipe to close, bottom-sheet dialogs, safe-area support'
   ],
   fixed:[
     'The Working label is now translated inside the Hebrew LokiLessons view',
     'Quiz answer keys are verified in a second pass — wrong keys are fixed or the question is replaced',
     'Composer on phones: the mode chip no longer squeezes the message box'
   ],
   changed:[
     'Timers everywhere use one format: 42s · 1m 36s · 2m 30s (Working, Worked, image ETA, LokiCode, lessons)'
   ]},
  {version:'2.1', date:'2026-11-04', title:'3× faster, lessons, widgets & voice calls',
   new:[
     'Answers stream word by word — about 3× faster',
     'Beautiful animated image placeholder with a live ETA',
     'LokiLessons: 9th-grade tutor (Hebrew by default) with quizzes, AI-graded open answers, flashcards with spaced repetition, summaries and mind maps',
     'Interactive widgets in chat (calculators, games, simulators) with fullscreen, new tab and download',
     'Interface in English, Hebrew and Arabic with full right-to-left support',
     'Live voice call with captions',
     'LokiCode: Kotlin and LSL (Second Life) with highlighting and a simulated run',
     '5 more Labs: Math Solver, Translator, Mind Map, Doc Q&A and URL Summarizer'
   ],
   fixed:['Long quizzes no longer time out', 'Language switching back to English', 'Ending a voice call no longer shows an error'],
   changed:['More settings and smoother animations']},
  {version:'2.0', date:'2026-11-03', title:'Fera & Stark',
   new:[
     'Two models: Lokizenith 3.5 Fera (fast, default) and Lokizen 4.0 Stark (images, web search, PowerPoint and files)',
     'Thinking levels: Medium, High, Extra High and Ultra',
     'The Working indicator with a live timer and an activity log',
     'LokiCode — describe it, watch it get written, run it',
     'Settings: accent color, background, fonts, voice and more',
     'Labs with 5 features: Voice Mode, Prompt Enhancer, Deep Research, Site Builder and Chart Studio'
   ],
   fixed:[],
   changed:['Brand-new green animated design']},
  {version:'1.1', date:'2026-11-02', title:'Reliable conversations',
   new:['Multiple backup engines with automatic fallback'],
   fixed:['Chats no longer stop answering after 2 messages'],
   changed:[]},
  {version:'1.0', date:'2026-11-01', title:'First release',
   new:['Lokizenith AI chat site', 'Chat history saved on your device'],
   fixed:[], changed:[]}
];
const A = () => window.App;
const t = s => window.I18N ? I18N.t(s) : s;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LATEST = CHANGELOG[0].version;
const seen = () => localStorage.getItem('lz.seenVersion');
function fmtDate(d){ try { return new Date(d + 'T12:00:00').toLocaleDateString(document.documentElement.lang || undefined, {day:'numeric', month:'short', year:'numeric'}); } catch(_){ return d; } }
function ensureModal(){
  let m = document.getElementById('changelogModal'); if (m) return m;
  m = document.createElement('div'); m.className = 'modal'; m.id = 'changelogModal'; m.hidden = true;
  m.innerHTML = `<div class="modal-card wide cl-card"><div class="modal-head"><h2>🗒 ${esc(t('Changelog'))}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div><div class="modal-body" id="clBody"></div></div>`;
  document.body.appendChild(m);
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) A().closeModal('changelogModal'); });
  return m;
}
function sec(cls, icon, label, list){
  if (!list || !list.length) return '';
  return `<div class="cl-sec ${cls}"><h4>${icon} ${esc(t(label))}</h4><ul>${list.map(x => `<li dir="auto">${esc(t(x))}</li>`).join('')}</ul></div>`;
}
function open(){
  ensureBenchCss();
  document.querySelectorAll('.whatsnew').forEach(el => el.remove());
  ensureModal();
  const b = document.getElementById('clBody');
  const he = (window.I18N && I18N.lang === 'he');
  const launchLbl = he ? 'צפה במבחני הביצועים' : t('View Benchmarks');
  const launchSub = he ? 'Vision 4.2 מול מודלי ה-AI הטובים ביותר — 10/20 מדוד בזמן אמת' : 'Vision 4.2 vs the best AI models — measured live 10/20';
  const launchGo = he ? 'פתח' : t('Open');
  const artLbl = 'Introducing Lokizen 4 Stark';
  const artSub = 'The new model, Rewind 1.5, LokiCode, the API, and what it can do';
  b.innerHTML = `<button type="button" class="si-launch" id="clOpenStark" aria-label="${artLbl}"><span class="si-launch-card"><span class="si-launch-ic">✦</span><span class="si-launch-txt"><b>${artLbl}</b><small>${artSub}</small></span><span class="si-launch-go">Read →</span></span></button><button type="button" class="bm-launch" id="clOpenBench" aria-label="${esc(launchLbl)}"><span class="bm-launch-card"><span class="bm-launch-ic">📊</span><span class="bm-launch-txt"><b>${esc(launchLbl)}</b><small dir="auto">${esc(launchSub)}</small></span><span class="bm-launch-go">${esc(launchGo)} →</span></span></button><div id="clStark" hidden></div><div id="clBench" hidden></div><div id="clUpd"><p class="cl-intro">${esc(t('Every update to Lokizenith AI, from the very beginning.'))}</p><div class="cl-timeline">${CHANGELOG.map((v, i) => `
    <article class="cl-item${i === 0 ? ' latest' : ''}" style="--d:${i * 90}ms">
      <div class="cl-dot"></div>
      <div class="cl-box">
        <div class="cl-top"><span class="cl-ver">v${esc(v.version)}</span>${i === 0 ? `<span class="cl-new">${esc(t('Latest'))}</span>` : ''}<span class="cl-date">${esc(fmtDate(v.date))}</span></div>
        <h3 dir="auto">${esc(t(v.title))}</h3>
        ${sec('n', '✨', 'New', v.new)}${sec('f', '🛠', 'Fixed', v.fixed)}${sec('c', '🔄', 'Changed', v.changed)}
      </div>
    </article>`).join('')}</div></div>`;
  const openB = document.getElementById('clOpenBench');
  if (openB) openB.onclick = () => showTab('b');
  const openS = document.getElementById('clOpenStark');
  if (openS) openS.onclick = () => showTab('s');
  A().openModal('changelogModal');
  localStorage.setItem('lz.seenVersion', LATEST); badge();
}
function ensureBenchCss(){
  if (document.querySelector('link[href^="/benchmarks.css"]')) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/benchmarks.css?v=20261224vision42'; document.head.appendChild(l);
}
function loadBench(){
  ensureBenchCss();
  if (window.LZBench) return Promise.resolve();
  return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = '/benchmarks.js?v=20261224vision42c'; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
}
function setClTitle(k){
  const h = document.querySelector('#changelogModal .modal-head h2');
  const he = (window.I18N && I18N.lang === 'he');
  if (h) h.textContent = k === 'b' ? (he ? '📊 מבחני ביצועים' : '📊 ' + t('Benchmarks')) : k === 's' ? '✦ Introducing Lokizen 4 Stark' : ('🗒 ' + t('Changelog'));
}
function showTab(k){
  const b = document.getElementById('clBody'); if (!b) return;
  const u = document.getElementById('clUpd'), bm = document.getElementById('clBench'), st = document.getElementById('clStark');
  const gate = document.getElementById('clOpenBench');
  const art = document.getElementById('clOpenStark');
  if (u) u.hidden = k !== 'u';
  if (bm) bm.hidden = k !== 'b';
  if (st) st.hidden = k !== 's';
  if (gate) gate.hidden = k !== 'u';
  if (art) art.hidden = k !== 'u';
  setClTitle(k);
  if (k === 's' && st && !st.dataset.done){
    st.dataset.done = '1';
    if (window.StarkArticle) StarkArticle.mount(st);
    else st.textContent = 'Could not load the article.';
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'bm-launch'; back.style.margin = '0 0 16px';
    back.innerHTML = '<span class="bm-launch-card"><span class="bm-launch-txt"><b>← Back to Updates</b></span></span>';
    back.onclick = () => showTab('u');
    st.prepend(back);
  }
  if (k === 'b' && bm && !bm.dataset.done){
    bm.dataset.done = '1';
    loadBench().then(() => window.LZBench.render(bm, {onBack(){ showTab('u'); }})).catch(() => { bm.dataset.done = ''; bm.textContent = 'Could not load benchmarks.'; });
  }
  b.scrollTop = 0;
}
function badge(){ const b = document.getElementById('openChangelog'); if (b) b.classList.toggle('has-new', seen() !== LATEST); }
function init(){
  const b = document.getElementById('openChangelog');
  if (b) b.onclick = () => { open(); document.body.classList.remove('sb-open'); };
  badge();
  if (seen() !== LATEST){
    setTimeout(() => {
      if (seen() === LATEST || document.querySelector('#changelogModal:not([hidden])')) return;
      const tt = document.createElement('div'); tt.className = 'whatsnew';
      tt.innerHTML = `<span class="wn-ic"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.9L19 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg></span><span><b>${esc(t("What's new in"))} v${LATEST}</b><small dir="auto">${esc(t(CHANGELOG[0].title))}</small></span><button class="btn-primary">${esc(t('See updates'))}</button><button class="wn-x" aria-label="Dismiss">✕</button>`;
      document.body.appendChild(tt);
      const close = () => { tt.classList.add('out'); setTimeout(() => tt.remove(), 400); };
      tt.querySelector('.btn-primary').onclick = () => { close(); open(); };
      tt.querySelector('.wn-x').onclick = () => { localStorage.setItem('lz.seenVersion', LATEST); badge(); close(); };
      setTimeout(() => tt.isConnected && close(), 12000);
    }, 2500);
  }
}
function recordUpdateForToday(patch = {}){
  const todayStr = new Date().toISOString().slice(0, 10);
  const dedupe = (a = [], b = []) => {
    const out = [];
    const seenSet = new Set();
    for (const item of [...a, ...b]){
      const k = String(item || '').trim();
      if (!k || seenSet.has(k.toLowerCase())) continue;
      seenSet.add(k.toLowerCase());
      out.push(k);
    }
    return out;
  };
  if (CHANGELOG.length && CHANGELOG[0].date === todayStr){
    const top = CHANGELOG[0];
    if (patch.title) top.title = patch.title;
    top.new = dedupe(patch.new || [], top.new || []);
    top.fixed = dedupe(patch.fixed || [], top.fixed || []);
    top.changed = dedupe(patch.changed || [], top.changed || []);
    return top;
  }
  const nextVer = (parseFloat(CHANGELOG[0]?.version || '2.6') + 0.1).toFixed(1);
  const created = {
    version: patch.version || nextVer,
    date: todayStr,
    title: patch.title || 'Lokizenith AI Update',
    new: dedupe(patch.new || []),
    fixed: dedupe(patch.fixed || []),
    changed: dedupe(patch.changed || [])
  };
  CHANGELOG.unshift(created);
  return created;
}
window.Changelog = {open, CHANGELOG, LATEST, recordUpdateForToday, openBenchmarks(){ open(); showTab('b'); }};
init();
})();
