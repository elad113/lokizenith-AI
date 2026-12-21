/**
 * BUI-24 SEO: server-rendered landing pages, /features hub, /about, robots.txt, sitemap.xml and the
 * raw-HTML index (Google site verification + crawlable links). Everything here is plain HTML in the first
 * response (no JS needed) so crawlers see the brand terms immediately.
 * Page copy lives in seoContent.json. Node 24 type stripping: no enums, parameter properties or namespaces.
 */
import fs from 'fs';
import path from 'path';
import type express from 'express';

import { ORIGIN, SEO_LASTMOD, BRAND_ALT_EN, BRAND_ALT_HE, BRAND_ALL, SAME_AS, LLMS_TXT, HUMANS_TXT, manifestJson, indexNowKey, sendTextCompressed } from './seoExtras.ts';
// BUI-38: page transition CSS (single source: public/page-transitions.css), inlined so SEO pages need no extra request
const PAGE_TRANSITION_CSS: string = (() => {
  for (const d of ['public', 'dist']) {
    try {
      return fs.readFileSync(path.join(process.cwd(), d, 'page-transitions.css'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '').replace(/\s*([{};,>])\s*/g, '$1');
    } catch { /* try next */ }
  }
  return '';
})();
const OG_IMAGE = ORIGIN + '/media/og-lokizenith.png';
const LOGO = ORIGIN + '/media/lokizenith-logo.png';
const BRAND_SHOTS: { src: string; alt: string; title: string; caption: string }[] = [
  { src: '/media/loki-ai-chat.webp', alt: 'Loki AI chat in Lokizenith AI', title: 'Loki AI chat', caption: 'Loki AI chat — talk with Loki AI (Lokizenith AI).' },
  { src: '/media/lokizen-4-0-stark.webp', alt: 'Lokizen 4.0 Stark, the Stark AI chat model', title: 'Lokizen 4.0 Stark', caption: 'Lokizen 4.0 Stark, also called Stark AI, is the chat model in Loki AI.' },
  { src: '/media/stark-ai-model.webp', alt: 'Stark AI model — Lokizen 4.0 Stark', title: 'Stark AI model', caption: 'Stark AI is Lokizen 4.0 Stark, the AI chat model inside Loki AI.' },
  { src: '/media/lokicode-lsl-coding.webp', alt: 'LokiCode LSL coding in Loki AI', title: 'LokiCode LSL coding', caption: 'LokiCode writes and runs LSL and 10 other languages in Loki AI.' },
  { src: '/media/lokizen-sites-website-builder.webp', alt: 'Lokizen Sites website builder in Loki AI', title: 'Lokizen Sites website builder', caption: 'Lokizen Sites builds and publishes websites with AI.' },
  { src: '/media/loki-ai-voice.webp', alt: 'Loki AI voice — Live Voice in Lokizenith AI', title: 'Loki AI voice', caption: 'Speak with Loki AI in English or Hebrew using Live Voice.' },
  { src: '/media/ai-image-generation.webp', alt: 'AI image generation with Rewind 1.5 in Loki AI', title: 'AI image generation', caption: 'Create images with Rewind 1.5 inside Loki AI (Lokizenith AI).' },
  { src: '/media/modeled-in-3d-by-lokizen-4-0-stark.webp', alt: 'Modeled in 3D by Lokizen 4.0 Stark (Stark AI)', title: 'Modeled in 3D by Lokizen 4.0 Stark', caption: '3D models generated with Lokizen 4.0 Stark, the Stark AI model.' },
  { src: '/media/lokilessons-study.webp', alt: 'LokiLessons study studio in Loki AI', title: 'LokiLessons study studio', caption: 'LokiLessons is the interactive AI study studio in Loki AI.' },
  { src: '/media/lokizenith-ai-platform.webp', alt: 'Lokizenith AI platform, also called Loki AI and LokiZenith', title: 'Lokizenith AI platform', caption: 'Lokizenith AI — also called Loki AI, LokiZenith and Lokizen — by Lokiz Studios.' },
];
const BRAND_SHOT_URLS = BRAND_SHOTS.map((s) => ORIGIN + s.src);
function galleryHtml(heading: string, eagerFirst?: boolean): string {
  const figs = BRAND_SHOTS.map((im, i) => {
    const lazy = !eagerFirst || i > 0;
    return `<figure><img src="${esc(im.src)}" alt="${esc(im.alt)}" width="1200" height="630"${lazy ? ' loading="lazy"' : ''} decoding="async"><figcaption>${esc(im.caption)}</figcaption></figure>`;
  }).join('');
  return `<section class="shots"><h2>${esc(heading)}</h2><div class="gallery">${figs}</div></section>`;
}

const X_URL = 'https://x.com/Lokiezprime';
const GH_URL = 'https://github.com/elad113';

interface Section { h: string; p: string[]; ul: string[] }
interface Feature {
  slug: string; name: string; he_name: string; cat: string; title: string; desc: string; h1: string; lead: string; he: string;
  sections: Section[]; faq: string[][]; hash: string; img: string; appcat: string; cta: string;
}

function loadFeatures(): Feature[] {
  const candidates = [
    path.join(process.cwd(), 'src', 'server', 'seoContent.json'),
    new URL('./seoContent.json', import.meta.url).pathname,
  ];
  for (const f of candidates) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')) as Feature[]; } catch { /* try next */ }
  }
  return [];
}
const FEATURES: Feature[] = loadFeatures();

const esc = (s: unknown) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const jsonLd = (o: unknown) => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>';

const CATS = ['Models', 'Chat', 'Build', 'Create', 'Learn', 'Agents', 'Collaborate', 'Play', 'Platform'];
const CAT_HE: Record<string, string> = { Models: 'מודלים', Chat: 'צ׳אט וחיפוש', Build: 'בנייה', Create: 'יצירה', Learn: 'למידה', Agents: 'סוכנים ואוטומציה', Collaborate: 'שיתוף פעולה', Play: 'משחקים', Platform: 'פלטפורמה' };

function googleVerifyTag(): string {
  const v = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  return /^[A-Za-z0-9_-]{10,200}$/.test(v) ? `<meta name="google-site-verification" content="${v}">` : '';
}

const CSS = `:root{color-scheme:dark;--bg:#06110c;--card:#0d1c16;--text:#e8fff4;--muted:#8fb8a5;--acc:#00ff9c;--line:rgba(0,255,156,.18);--soft:rgba(0,255,156,.08)}
*{box-sizing:border-box}body{margin:0;font:16px/1.7 "DM Sans",Inter,system-ui,sans-serif;background:radial-gradient(900px 500px at 10% -10%,rgba(0,255,156,.12),transparent 60%),radial-gradient(700px 400px at 100% 0,rgba(0,212,255,.08),transparent 55%),var(--bg);color:var(--text)}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
.top{position:sticky;top:0;z-index:5;backdrop-filter:blur(16px);background:rgba(6,17,12,.86);border-bottom:1px solid var(--line)}
.top-in{max-width:1040px;margin:0 auto;padding:12px 20px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.brand{display:flex;gap:10px;align-items:center;font-weight:800;letter-spacing:-.03em;color:var(--text)}
.brand i{width:28px;height:28px;border-radius:9px;background:linear-gradient(135deg,#00ff9c,#00d4ff);display:grid;place-items:center;color:#04110c;font-style:normal;font-weight:800}
.top nav{display:flex;gap:14px;flex-wrap:wrap;font-size:.92rem}
.btn{display:inline-block;background:var(--acc);color:#04110c!important;font-weight:700;border-radius:12px;padding:10px 18px}.btn:hover{text-decoration:none;filter:brightness(1.08)}
.btn.ghost{background:transparent;color:var(--acc)!important;border:1px solid var(--line)}
main{max-width:860px;margin:0 auto;padding:40px 20px 30px}
h1{font-family:"Plus Jakarta Sans",system-ui,sans-serif;font-size:2.4rem;letter-spacing:-.04em;line-height:1.12;margin:0 0 .6rem}
h2{font-size:1.3rem;letter-spacing:-.02em;margin:2.1rem 0 .5rem}
.lead{font-size:1.15rem;color:#d7f6e8}.kick{color:var(--acc);font-weight:700;letter-spacing:.12em;text-transform:uppercase;font-size:.78rem}
p,li{color:#d7f6e8}ul{padding-left:1.2rem}li{margin:.3rem 0}
.he{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 16px;margin:1.2rem 0}
.cta{display:flex;gap:12px;flex-wrap:wrap;margin:1.4rem 0}
figure{margin:1.6rem 0}figure img{max-width:100%;border-radius:18px;border:1px solid var(--line);height:auto}figcaption{color:var(--muted);font-size:.88rem}.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin:1.6rem 0}.gallery figure{margin:0}.gallery img{width:100%;aspect-ratio:1200/630;object-fit:cover}
.faq details{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 16px;margin:10px 0}.faq summary{cursor:pointer;font-weight:700}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
.tile{display:block;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;color:var(--text)}.tile:hover{border-color:var(--acc);text-decoration:none}
.tile b{display:block;color:var(--acc)}.tile span{color:var(--muted);font-size:.9rem}
footer{border-top:1px solid var(--line);margin-top:30px;background:rgba(3,8,6,.7)}
.foot{max-width:1040px;margin:0 auto;padding:28px 20px 40px;display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:20px;font-size:.9rem}
.foot h3{margin:0 0 6px;font-size:.78rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}.foot a{display:block;padding:2px 0;color:#cdeee0}
.copy{max-width:1040px;margin:0 auto;padding:0 20px 30px;color:var(--muted);font-size:.85rem}
@media(max-width:600px){h1{font-size:1.8rem}}`;

function footerHtml(): string {
  const cols = CATS.map((c) => {
    const items = FEATURES.filter((f) => f.cat === c);
    if (!items.length) return '';
    return `<div><h3>${esc(c)}</h3>${items.map((f) => `<a href="/${f.slug}">${esc(f.name)}</a>`).join('')}</div>`;
  }).join('');
  return `<footer><nav class="foot" aria-label="Lokizenith AI features">${cols}<div><h3>Lokizenith</h3><a href="/">Lokizenith AI app</a><a href="/features">All features</a><a href="/about">About Lokizenith</a><a href="/faq">FAQ</a><a href="/brand">Brand and logo</a><a href="/he" hreflang="he" lang="he">עברית</a><a href="/developers">API for developers</a><a href="/routines">Routines</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="${X_URL}" rel="me noopener">Lokizenith on X</a><a href="${GH_URL}" rel="me noopener">Lokizenith on GitHub</a><a href="/llms.txt">llms.txt</a><a href="/sitemap.xml">Sitemap</a></div></nav><div class="copy">&copy; Lokizenith AI by Lokiz Studios. Lokizenith AI is also written Loki AI, Loki, LokiZenith, Lokizen, Lokizen AI, and in Hebrew לוקיזנית, לוקיזניט or לוקיזן. Lokizen 4.0 Stark (Stark AI), LokiCode, LokiLessons, Routines and Lokizen Sites are part of Lokizenith AI. Official site: lokizenith.com.</div></footer>`;
}

interface LayoutOpts { pathname: string; title: string; desc: string; body: string; ld: unknown[]; image?: string; lang?: string; alts?: string[][]; noindex?: boolean; }

const EN_HEADER = '<header class="top"><div class="top-in"><a class="brand" href="/"><i>L</i> Lokizenith AI</a><nav aria-label="Main"><a href="/stark">Lokizen 4.0 Stark</a><a href="/lokicode">LokiCode</a><a href="/sites">Lokizen Sites</a><a href="/lessons">LokiLessons</a><a href="/features">All features</a><a href="/faq">FAQ</a><a href="/about">About</a><a href="/he" hreflang="he" lang="he">עברית</a></nav></div></header>';
const HE_HEADER = '<header class="top"><div class="top-in"><a class="brand" href="/he"><i>L</i> לוקיזנית · Lokizenith AI</a><nav aria-label="תפריט ראשי"><a href="/stark">Lokizen 4.0 Stark</a><a href="/lokicode">לוקיקוד</a><a href="/sites">לוקיזן סייטס</a><a href="/he/faq">שאלות נפוצות</a><a href="/he/about">אודות</a><a href="/" hreflang="en" lang="en">English</a></nav></div></header>';

function layout(o: LayoutOpts): string {
  const url = ORIGIN + (o.pathname === '/' ? '/' : o.pathname);
  const img = o.image ? ORIGIN + o.image : OG_IMAGE;
  const he = o.lang === 'he';
  const alts = (o.alts || []).map((a) => `<link rel="alternate" hreflang="${a[0]}" href="${ORIGIN}${a[1]}">`).join('\n');
  return `<!doctype html>
<html lang="${he ? 'he' : 'en'}"${he ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<meta name="keywords" content="Loki AI, Loki, Stark AI, Stark, Lokizenith AI, LokiZenith, Lokizen, Lokizen 4.0 Stark, LokiCode, Lokizen Sites">
<link rel="canonical" href="${url}">
<meta name="robots" content="${o.noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large,max-snippet:-1'}">
<meta name="theme-color" content="#030806">
<meta name="author" content="Lokiz Studios">
${alts}
${googleVerifyTag()}
<link rel="icon" href="/favicon.ico" type="image/x-icon">
<link rel="icon" type="image/png" sizes="48x48" href="/media/favicon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/media/icon-192.png">
<link rel="apple-touch-icon" href="/media/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
<link rel="me" href="${X_URL}">
<meta property="og:locale" content="${he ? 'he_IL' : 'en_US'}">
<meta property="og:locale:alternate" content="${he ? 'en_US' : 'he_IL'}">
<meta property="og:image:alt" content="${esc(o.title)}">
<meta name="twitter:image:alt" content="${esc(o.title)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Lokizenith AI">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${img}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@Lokiezprime">
<meta name="twitter:title" content="${esc(o.title)}">
<meta name="twitter:description" content="${esc(o.desc)}">
<meta name="twitter:image" content="${img}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=Plus+Jakarta+Sans:wght@700;800&display=swap" rel="stylesheet" media="print" onload="this.media='all'">
<noscript><link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=Plus+Jakarta+Sans:wght@700;800&display=swap" rel="stylesheet"></noscript>
<style>${CSS}${PAGE_TRANSITION_CSS}</style>
${o.ld.map(jsonLd).join('\n')}
</head>
<body>
${he ? HE_HEADER : EN_HEADER}
${o.body}
${footerHtml()}
</body>
</html>`;
}

const orgRef = { '@id': ORIGIN + '/#organization' };

function crumbs(items: [string, string][]): unknown {
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it[0], item: ORIGIN + it[1] })) };
}

function featurePage(f: Feature): string {
  const url = '/' + f.slug;
  const appLink = '/' + (f.hash ? '#' + f.hash : '');
  const isApp = f.cat !== 'Platform' && f.slug !== 'benchmarks';
  const ld: unknown[] = [];
  const main: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': isApp ? 'SoftwareApplication' : 'WebPage',
    '@id': ORIGIN + url + '#app',
    name: f.name, url: ORIGIN + url, description: f.desc, inLanguage: 'en', publisher: orgRef, image: f.img ? ORIGIN + f.img : OG_IMAGE,
  };
  if (isApp) {
    main.applicationCategory = f.appcat; main.operatingSystem = 'Web';
    main.offers = { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: 'Free plan available' };
  } else {
    main.isPartOf = { '@id': ORIGIN + '/#website' };
  }
  if (f.slug === 'stark') main.alternateName = ['Stark', 'Stark AI', 'Lokizen 4.0 Stark'].concat(f.he_name ? [f.he_name] : []);
  else if (f.slug === 'chat') main.alternateName = ['Loki AI', 'Loki', 'Lokizenith AI chat'].concat(f.he_name ? [f.he_name] : []);
  else if (f.he_name) main.alternateName = f.he_name;
  ld.push(main);
  ld.push({ '@context': 'https://schema.org', ...orgLd() });
  ld.push(crumbs([['Lokizenith AI', '/'], ['Features', '/features'], [f.name, url]]));
  if (f.faq && f.faq.length) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: f.faq.map((q) => ({ '@type': 'Question', name: q[0], acceptedAnswer: { '@type': 'Answer', text: q[1] } })) });
  const sections = f.sections.map((s) => `<section><h2>${esc(s.h)}</h2>${s.p.map((p) => `<p>${esc(p)}</p>`).join('')}${s.ul.length ? `<ul>${s.ul.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</section>`).join('');
  const faq = f.faq && f.faq.length ? `<section class="faq"><h2>Frequently asked questions</h2>${f.faq.map((q) => `<details open><summary>${esc(q[0])}</summary><p>${esc(q[1])}</p></details>`).join('')}</section>` : '';
  const others = FEATURES.filter((x) => x.slug !== f.slug && (x.cat === f.cat)).slice(0, 4);
  const more = `<section><h2>More from Lokizenith AI</h2><div class="grid">${[...others, ...FEATURES.filter((x) => x.slug !== f.slug && x.cat !== f.cat).slice(0, Math.max(0, 6 - others.length))].map((x) => `<a class="tile" href="/${x.slug}"><b>${esc(x.name)}</b><span>${esc(x.desc.length > 110 ? x.desc.slice(0, 107) + '...' : x.desc)}</span></a>`).join('')}</div><p><a href="/features">See all Lokizenith AI features</a></p></section>`;
  const body = `<main><p class="kick">${esc(f.cat)} · Lokizenith AI</p><h1>${esc(f.h1)}</h1><p class="lead">${esc(f.lead)}</p><div class="cta"><a class="btn" href="${esc(appLink)}">${esc(f.cta)}</a><a class="btn ghost" href="/features">All features</a></div>${f.img ? `<figure><img src="${esc(f.img)}" alt="${esc(f.name)} in Loki AI (Lokizenith AI)" width="1200" height="630" loading="lazy" decoding="async"><figcaption>${esc(f.name)} in Loki AI (Lokizenith AI)</figcaption></figure>` : ''}<p class="he" lang="he" dir="rtl">${esc(f.he)}</p>${sections}${faq}${more}</main>`;
  return layout({ pathname: url, title: f.title, desc: f.desc, body, ld, image: f.img || undefined });
}

function featuresHub(): string {
  const ld: unknown[] = [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', '@id': ORIGIN + '/features#page', name: 'Lokizenith AI features', url: ORIGIN + '/features', description: 'Every feature of Loki AI (Lokizenith AI): Stark AI (Lokizen 4.0 Stark), LokiCode, Lokizen Sites, LokiLessons, Routines, Live Voice, Rewind 1.5, Nordic 1.1 and more.', image: BRAND_SHOT_URLS, isPartOf: { '@id': ORIGIN + '/#website' }, publisher: orgRef },
    { '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: FEATURES.map((f, i) => ({ '@type': 'ListItem', position: i + 1, name: f.name, url: ORIGIN + '/' + f.slug })) },
    crumbs([['Lokizenith AI', '/'], ['Features', '/features']]),
  ];
  const groups = CATS.map((c) => {
    const items = FEATURES.filter((f) => f.cat === c);
    if (!items.length) return '';
    return `<section><h2>${esc(c)} <small lang="he" dir="rtl" style="color:#8fb8a5;font-weight:400">· ${esc(CAT_HE[c] || '')}</small></h2><div class="grid">${items.map((f) => `<a class="tile" href="/${f.slug}"><b>${esc(f.name)}${f.he_name ? ' <small lang="he" dir="rtl" style="color:#8fb8a5;font-weight:400">' + esc(f.he_name) + '</small>' : ''}</b><span>${esc(f.desc.length > 130 ? f.desc.slice(0, 127) + '...' : f.desc)}</span></a>`).join('')}</div></section>`;
  }).join('');
  const body = `<main><p class="kick">Lokizenith AI · Loki AI</p><h1>Lokizenith AI features: Loki AI, Stark AI, LokiCode, Lokizen Sites and more</h1><p class="lead">Lokizenith AI, also called Loki AI or Loki (and sometimes LokiZenith or Lokizen), is an AI platform by Lokiz Studios. This page lists every part of it, each with its own guide: the Lokizen 4.0 Stark chat model (also called Stark AI), the LokiCode coding studio, the Lokizen Sites website builder, the LokiLessons study center, Routines, Live Voice, Rewind 1.5 images, Nordic 1.1 video and more.</p><div class="cta"><a class="btn" href="/">Open Loki AI</a></div>${galleryHtml("Loki AI and Stark AI in pictures", true)}${groups}</main>`;
  return layout({ pathname: '/features', title: 'Loki AI features: Stark AI, LokiCode, Lokizen Sites and more | Lokizenith AI', desc: 'All Loki AI (Lokizenith AI) features: Stark AI (Lokizen 4.0 Stark) chat, LokiCode, Lokizen Sites, LokiLessons, Routines, Live Voice, Rewind 1.5, Nordic 1.1, plugins, skills and more.', body, ld });
}

function aboutPage(): string {
  const ld: unknown[] = [
    { '@context': 'https://schema.org', '@type': 'AboutPage', name: 'About Lokizenith AI', url: ORIGIN + '/about', description: 'Loki AI (Lokizenith AI) is an AI platform made by Lokiz Studios. Its chat model is Stark AI (Lokizen 4.0 Stark).', image: BRAND_SHOT_URLS, isPartOf: { '@id': ORIGIN + '/#website' }, about: orgRef },
    crumbs([['Lokizenith AI', '/'], ['About', '/about']]),
  ];
  const body = `<main><p class="kick">About</p><h1>About Lokizenith AI (Loki AI)</h1><p class="lead">Lokizenith AI, also called Loki AI or Loki (and sometimes LokiZenith or Lokizen), is an AI platform made by Lokiz Studios. In Hebrew it is לוקיזניט or לוקיזנית. It combines a chat model, a coding studio, a website builder and learning tools in one account at lokizenith.com.</p>
<section><h2>What is in Lokizenith AI</h2><ul>${FEATURES.filter((f) => ['stark', 'lokicode', 'sites', 'lessons', 'routines', 'rewind', 'nordic', 'search', 'voice'].includes(f.slug)).map((f) => `<li><a href="/${f.slug}"><b>${esc(f.name)}</b></a>: ${esc(f.desc)}</li>`).join('')}</ul><p><a href="/features">See every feature</a></p></section>
<section><h2>The names</h2><p><b>Lokizenith AI</b> is the platform. People also look for <b>Loki AI</b> or <b>Loki</b>, and sometimes write <b>LokiZenith</b> or <b>Lokizen</b> — those names all refer to this same product. <b>Lokizen 4.0 Stark</b>, also called <b>Stark AI</b> or <b>Stark</b>, is its chat model. <b>LokiCode</b> is the coding studio, <b>Lokizen Sites</b> the website builder, <b>LokiLessons</b> the study center and <b>Routines</b> runs scheduled AI tasks. <b>Rewind 1.5</b> makes images and <b>Nordic 1.1</b> makes video. Lokizenith AI is not affiliated with other products that share part of the name.</p><p class="he" lang="he" dir="rtl">לוקיזניט AI (Lokizenith, Loki AI) היא פלטפורמת AI של Lokiz Studios, הכוללת את לוקיזן 4.0 סטארק (Stark AI), לוקיקוד, לוקיזן סייטס ולוקי-לסונס.</p></section>
${galleryHtml("Pictures of Loki AI and Stark AI")}
<section><h2>Languages</h2><p>The site and the AI work in English, Hebrew and Arabic. <a href="/he" hreflang="he" lang="he">לוקיזנית בעברית</a>.</p></section>
<section><h2>Questions</h2><p>New here? Read the <a href="/faq">Lokizenith FAQ</a> (what is Lokizen, is Lokizenith free) or the <a href="/brand">brand page</a> with the logo and official links.</p></section>
<section><h2>Developers</h2><p>Lokizenith AI has an API for chat and images. See the <a href="/developers">developer guide</a>.</p></section>
<section><h2>Contact and community</h2><p>Open a ticket from the Support button inside the app, or follow <a href="${X_URL}" rel="me noopener">Lokizenith on X</a>. Read our <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p></section></main>`;
  ld.push(brandGraph());
  return layout({ pathname: '/about', title: 'About Loki AI (Lokizenith AI): Stark AI, LokiCode and Lokiz Studios', desc: 'About Loki AI, also called Lokizenith AI, LokiZenith or Loki, by Lokiz Studios: the platform behind Stark AI (Lokizen 4.0 Stark), LokiCode, Lokizen Sites, LokiLessons and Routines.', body, ld, alts: ALT_ABOUT });
}

// ---------------------------------------------------------------------------------------------
// BUI-32: brand graph (Organization + WebSite + SoftwareApplication with every spelling), /faq, /brand,
// the Hebrew pages (/he, /he/about, /he/faq) and a real 404 page.
// ---------------------------------------------------------------------------------------------
const FAQ_EN: string[][] = [
  ['What is Lokizenith AI?', 'Lokizenith AI is an AI platform made by Lokiz Studios. In one account you get the Lokizen 4.0 Stark chat model, the LokiCode coding studio, the Lokizen Sites website builder, LokiLessons for studying, Routines for scheduled AI tasks, Rewind 1.5 for images and Nordic 1.1 for video. It lives at lokizenith.com.'],
  ['What is Lokizen? Is it the same as Lokizenith?', 'Yes. Lokizen is the short name of Lokizenith AI. People also write Loki AI, Loki, LokiZenith, Lokizen AI, and in Hebrew לוקיזנית, לוקיזניט or לוקיזן. They all mean the same platform at lokizenith.com. Lokizen 4.0 Stark, also called Stark AI, is the name of its chat model.'],
  ['Is Loki AI the same as Lokizenith AI?', 'Yes. Loki AI and Loki are names people use for Lokizenith AI, the AI platform at lokizenith.com. LokiZenith and Lokizen refer to the same product.'],
  ['What is Stark AI?', 'Stark AI is Lokizen 4.0 Stark, the chat model inside Loki AI (Lokizenith AI). It answers in English and Hebrew, reads files, and can turn replies into tables, charts and small apps.'],
  ['Is Lokizenith free?', 'Yes. The Loki Free plan costs nothing and includes a starting allowance. Paid plans give you more usage of the chat model, LokiCode, image generation, attachments and sharing; they are listed inside the app and on the plans page.'],
  ['Who makes Lokizenith AI?', 'Lokizenith AI is made by Lokiz Studios.'],
  ['Which languages does Lokizenith AI support?', 'The website and the AI work in English, Hebrew and Arabic, including right-to-left layouts.'],
  ['What can I do with Lokizenith AI?', 'Chat and search with Lokizen 4.0 Stark, analyze PDFs, spreadsheets and images, write and run code in 11 languages with LokiCode, build and publish websites with Lokizen Sites, make images and videos, create presentations and diagrams, and study with LokiLessons.'],
  ['What is the official website of Lokizenith AI?', 'The official website is https://lokizenith.com. Official social accounts are linked from the Brand page: X @Lokiezprime and GitHub elad113.'],
  ['Does Lokizenith AI have an API?', 'Yes. The developer guide at /developers explains the chat and image API.'],
  ['Is there a Windows or Android app?', 'Yes. There is a 64-bit installer for Windows 10 or later and an Android APK, both on the download page. You sign in with the same account as on the website.'],
  ['How do I contact Lokizenith support?', 'Open a ticket from the Support button in the top bar of the app, or message @Lokiezprime on X.'],
];
const FAQ_HE: string[][] = [
  ['מה זה לוקיזנית (Lokizenith AI)?', 'לוקיזנית (Lokizenith AI) היא פלטפורמת בינה מלאכותית של Lokiz Studios. בחשבון אחד יש מודל הצ׳אט Lokizen 4.0 Stark, סטודיו הקוד לוקיקוד, בונה האתרים לוקיזן סייטס, לוקילסנס ללמידה, רוטינות למשימות AI מתוזמנות, Rewind 1.5 ליצירת תמונות ו-Nordic 1.1 ליצירת וידאו. האתר נמצא ב-lokizenith.com.'],
  ['מה זה לוקיזן? האם זה אותו דבר כמו לוקיזנית?', 'כן. לוקיזן הוא השם הקצר של Lokizenith AI. אפשר לראות גם את הכתיבה Loki AI, Loki, LokiZenith, Lokizen AI, לוקיזנית ולוקיזניט. כולם מתייחסים לאותה פלטפורמה ב-lokizenith.com. Lokizen 4.0 Stark, שנקרא גם Stark AI, הוא שם מודל הצ׳אט שלה.'],
  ['האם Loki AI זה אותו דבר כמו לוקיזנית?', 'כן. Loki AI ו-Loki הם שמות שמשתמשים בהם ל-Lokizenith AI, הפלטפורמה ב-lokizenith.com.'],
  ['מה זה Stark AI?', 'Stark AI הוא Lokizen 4.0 Stark, מודל הצ׳אט של Loki AI (לוקיזנית). הוא עונה בעברית ובאנגלית, קורא קבצים ויכול להפוך תשובות לטבלאות, גרפים ואפליקציות קטנות.'],
  ['האם לוקיזנית בחינם?', 'כן. תוכנית Loki Free היא ללא עלות וכוללת מכסה התחלתית. תוכניות בתשלום נותנות יותר שימוש במודל הצ׳אט, בלוקיקוד, ביצירת תמונות, בקבצים מצורפים ובשיתוף. הן מופיעות באפליקציה.'],
  ['מי יצר את לוקיזנית?', 'לוקיזנית נוצרה על ידי Lokiz Studios.'],
  ['באילו שפות עובדת לוקיזנית?', 'האתר והבינה המלאכותית עובדים בעברית, באנגלית ובערבית, כולל תצוגה מימין לשמאל.'],
  ['מה אפשר לעשות עם לוקיזנית?', 'לשוחח ולחפש עם Lokizen 4.0 Stark, לנתח קבצי PDF, גיליונות ותמונות, לכתוב ולהריץ קוד ב-11 שפות עם לוקיקוד, לבנות ולפרסם אתרים עם לוקיזן סייטס, ליצור תמונות ווידאו, מצגות ודיאגרמות וללמוד עם לוקילסנס.'],
  ['מהו האתר הרשמי של לוקיזנית?', 'האתר הרשמי הוא https://lokizenith.com. החשבונות הרשמיים: X ‏@Lokiezprime ו-GitHub ‏elad113.'],
  ['איך יוצרים קשר עם התמיכה?', 'פותחים פנייה מכפתור התמיכה בסרגל העליון של האפליקציה, או כותבים ל-@Lokiezprime ב-X.'],
];

function orgLd(): Record<string, unknown> {
  return {
    '@type': 'Organization', '@id': ORIGIN + '/#organization', name: 'Lokizenith', alternateName: BRAND_ALL, url: ORIGIN + '/',
    legalName: 'Lokiz Studios',
    logo: { '@type': 'ImageObject', url: LOGO, width: 512, height: 512 }, image: [OG_IMAGE, ...BRAND_SHOT_URLS],
    description: 'Lokizenith AI, also called Loki AI, is an AI platform made by Lokiz Studios: the Lokizen 4.0 Stark chat model (Stark AI), the LokiCode coding studio and the Lokizen Sites website builder.',
    sameAs: SAME_AS, knowsLanguage: ['en', 'he', 'ar'],
  };
}
function websiteLd(): Record<string, unknown> {
  return { '@type': 'WebSite', '@id': ORIGIN + '/#website', url: ORIGIN + '/', name: 'Lokizenith', alternateName: BRAND_ALL, description: 'Loki AI (Lokizenith AI) by Lokiz Studios, with the Stark AI chat model, LokiCode and Lokizen Sites.', inLanguage: ['en', 'he'], publisher: orgRef, image: [OG_IMAGE, ...BRAND_SHOT_URLS] };
}
function appLd(): Record<string, unknown> {
  return {
    '@type': ['SoftwareApplication', 'WebApplication'], '@id': ORIGIN + '/#app', name: 'Lokizenith AI', alternateName: BRAND_ALL.filter((n) => n !== 'Lokizenith AI'), url: ORIGIN + '/',
    applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Windows, Android', image: [OG_IMAGE, ...BRAND_SHOT_URLS], publisher: orgRef,
    description: 'Loki AI (Lokizenith AI): chat with Stark AI (Lokizen 4.0 Stark), write code with LokiCode, and build sites with Lokizen Sites.',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: 'Free plan available' },
  };
}
function brandGraph(): unknown { return { '@context': 'https://schema.org', '@graph': [orgLd(), websiteLd(), appLd()] }; }
function faqLd(faq: string[][], lang: string, url: string): unknown {
  return { '@context': 'https://schema.org', '@type': 'FAQPage', '@id': ORIGIN + url + '#faq', inLanguage: lang, isPartOf: { '@id': ORIGIN + '/#website' }, mainEntity: faq.map((q) => ({ '@type': 'Question', name: q[0], acceptedAnswer: { '@type': 'Answer', text: q[1] } })) };
}
const faqHtml = (faq: string[][], title: string) => `<section class="faq"><h2>${esc(title)}</h2>${faq.map((q) => `<details open><summary>${esc(q[0])}</summary><p>${esc(q[1])}</p></details>`).join('')}</section>`;

const ALT_HOME = [['en', '/'], ['he', '/he'], ['x-default', '/']];
const ALT_ABOUT = [['en', '/about'], ['he', '/he/about'], ['x-default', '/about']];
const ALT_FAQ = [['en', '/faq'], ['he', '/he/faq'], ['x-default', '/faq']];

function faqPage(): string {
  const ld = [brandGraph(), faqLd(FAQ_EN, 'en', '/faq'), crumbs([['Lokizenith AI', '/'], ['FAQ', '/faq']])];
  const body = `<main><p class="kick">FAQ</p><h1>Lokizenith AI FAQ: what is Lokizen, is Lokizenith free and more</h1><p class="lead">Short answers about Lokizenith AI, also called Loki AI, Loki, LokiZenith, Lokizen or Lokizen AI (לוקיזנית). Stark AI is its chat model. Made by Lokiz Studios at lokizenith.com.</p>${faqHtml(FAQ_EN, 'Frequently asked questions')}<div class="cta"><a class="btn" href="/">Open Lokizenith AI</a><a class="btn ghost" href="/he/faq" hreflang="he" lang="he">שאלות נפוצות בעברית</a><a class="btn ghost" href="/about">About Lokizenith AI</a></div></main>`;
  return layout({ pathname: '/faq', title: 'Lokizenith AI FAQ: what is Lokizen, is Lokizenith free, who makes it', desc: 'Answers about Loki AI (Lokizenith AI, Loki, LokiZenith, Lokizen): what it is, what Stark AI is, whether it is free, which languages it supports, who makes it and how to get help.', body, ld, alts: ALT_FAQ });
}

function brandPage(): string {
  const ld = [brandGraph(), { '@context': 'https://schema.org', '@type': 'WebPage', '@id': ORIGIN + '/brand#page', name: 'Lokizenith brand names and logo', url: ORIGIN + '/brand', isPartOf: { '@id': ORIGIN + '/#website' }, about: orgRef, primaryImageOfPage: { '@type': 'ImageObject', url: LOGO } }, crumbs([['Lokizenith AI', '/'], ['Brand', '/brand']])];
  const names = BRAND_ALL.map((n) => `<li><b${/[\u0590-\u05ff]/.test(n) ? ' lang="he" dir="rtl"' : ''}>${esc(n)}</b></li>`).join('');
  const body = `<main><p class="kick">Brand</p><h1>Lokizenith brand names, logo and official links</h1><p class="lead">How to write the name of Lokizenith AI, where to get the logo and which accounts are official. Lokizenith AI is made by Lokiz Studios.</p>
<section><h2>The name</h2><p>The product is called <b>Lokizenith AI</b>, or <b>Lokizenith</b> for short. People also search for <b>Loki AI</b> or <b>Loki</b>, and sometimes write <b>LokiZenith</b> or <b>Lokizen</b>. These spellings all refer to the same platform at lokizenith.com. <b>Stark</b> and <b>Stark AI</b> are names for its chat model, Lokizen 4.0 Stark. Lokizenith AI is not affiliated with other products that share part of the name.</p><ul>${names}</ul><p>Product names inside it: Lokizen 4.0 Stark (Stark AI), LokiCode, Lokizen Sites, LokiLessons, Routines, Rewind 1.5 and Nordic 1.1.</p></section>
<section><h2>Logo and colors</h2><figure><img src="/media/lokizenith-logo.png" width="160" height="160" alt="Lokizenith AI logo"><figcaption>Lokizenith AI logo (PNG, 512x512, transparent). <a href="/media/lokizenith-logo.png" download>Download</a> · <a href="/media/og-lokizenith.png" download>Social card 1200x630</a></figcaption></figure><p>Main colors: green #00ff9c on near-black #030806.</p></section>
<section><h2>Official links</h2><ul><li>Website: <a href="${ORIGIN}/">lokizenith.com</a></li><li>X: <a href="${X_URL}" rel="me noopener">@Lokiezprime</a></li><li>GitHub: <a href="${GH_URL}" rel="me noopener">elad113</a></li><li>For machines: <a href="/llms.txt">llms.txt</a>, <a href="/sitemap.xml">sitemap.xml</a>, <a href="/humans.txt">humans.txt</a></li></ul><p>The only official website is lokizenith.com. Read the <a href="/faq">FAQ</a> or <a href="/about">About page</a> for more.</p></section></main>`;
  return layout({ pathname: '/brand', title: 'Lokizenith brand: names, logo and official links', desc: 'How to write Lokizenith AI (Loki AI, Loki, LokiZenith, Lokizen, Stark AI, לוקיזנית), the official logo and the official website and social accounts.', body, ld });
}

function heHome(): string {
  const feats = FEATURES.filter((f) => ['stark', 'lokicode', 'sites', 'lessons', 'routines', 'rewind', 'nordic', 'search', 'voice'].includes(f.slug));
  const ld = [brandGraph(), { '@context': 'https://schema.org', '@type': 'WebPage', '@id': ORIGIN + '/he#page', name: 'לוקיזנית (Lokizenith AI)', url: ORIGIN + '/he', inLanguage: 'he', isPartOf: { '@id': ORIGIN + '/#website' }, about: orgRef }, crumbs([['Lokizenith AI', '/'], ['עברית', '/he']])];
  const body = `<main><p class="kick">Lokizenith AI · עברית</p><h1>לוקיזנית (Lokizenith AI): פלטפורמת בינה מלאכותית בעברית ובאנגלית</h1><p class="lead">לוקיזנית, בכתיבה באנגלית Lokizenith AI או Loki AI, ובקיצור לוקיזן (Lokizen, ולפעמים LokiZenith או Loki), היא פלטפורמת בינה מלאכותית של Lokiz Studios. מודל הצ׳אט שלה הוא Lokizen 4.0 Stark, שנקרא גם Stark AI. בחשבון אחד יש צ׳אט מהיר בעברית, סטודיו קוד, בונה אתרים, יצירת תמונות ווידאו וכלי למידה. האתר: lokizenith.com.</p><div class="cta"><a class="btn" href="/">פתחו את לוקיזנית</a><a class="btn ghost" href="/he/faq">שאלות נפוצות</a><a class="btn ghost" href="/he/about">אודות</a></div>
<section><h2>מה יש בלוקיזנית</h2><ul>${feats.map((f) => `<li><a href="/${f.slug}"><b>${esc(f.name)}</b>${f.he_name ? ' · <span lang="he">' + esc(f.he_name) + '</span>' : ''}</a>: ${esc(f.he || f.desc)}</li>`).join('')}</ul></section>
<section><h2>השמות</h2><p>השם הרשמי הוא <b>Lokizenith AI</b>. בעברית כותבים <b>לוקיזנית</b>, <b>לוקיזניט</b> או <b>לוקיזן</b>, ובאנגלית גם Lokizen ו-Lokizen AI. כולם מתייחסים לאותה פלטפורמה.</p></section>
${faqHtml(FAQ_HE.slice(0, 4), 'שאלות נפוצות')}<p><a href="/he/faq">לכל השאלות הנפוצות</a> · <a href="/">English version</a></p></main>`;
  return layout({ pathname: '/he', title: 'לוקיזנית (Lokizenith AI): צ׳אט בינה מלאכותית, לוקיקוד ובניית אתרים', desc: 'לוקיזנית (Lokizenith AI, לוקיזן) היא פלטפורמת בינה מלאכותית של Lokiz Studios: צ׳אט עם Lokizen 4.0 Stark, כתיבת והרצת קוד ב-11 שפות ובניית אתרים.', body, ld, lang: 'he', alts: ALT_HOME });
}

function heAbout(): string {
  const ld = [brandGraph(), { '@context': 'https://schema.org', '@type': 'AboutPage', name: 'אודות לוקיזנית (Lokizenith AI)', url: ORIGIN + '/he/about', inLanguage: 'he', isPartOf: { '@id': ORIGIN + '/#website' }, about: orgRef }, crumbs([['Lokizenith AI', '/'], ['עברית', '/he'], ['אודות', '/he/about']])];
  const body = `<main><p class="kick">אודות</p><h1>אודות לוקיזנית (Lokizenith AI)</h1><p class="lead">לוקיזנית (Lokizenith AI, ובקיצור לוקיזן) היא פלטפורמת בינה מלאכותית של Lokiz Studios. היא מחברת מודל צ׳אט, סטודיו קוד, בונה אתרים וכלי למידה בחשבון אחד ב-lokizenith.com.</p>
<section><h2>הרעיון</h2><p>במקום להחליף בין כלים שונים, לוקיזנית נותנת מקום אחד: לשאול ולחפש עם Lokizen 4.0 Stark, לכתוב ולהריץ קוד עם לוקיקוד, לבנות אתר ולפרסם אותו עם לוקיזן סייטס, ליצור תמונות עם Rewind 1.5 ווידאו עם Nordic 1.1, וללמוד עם לוקילסנס.</p></section>
<section><h2>השמות</h2><p><b>Lokizenith AI</b> היא הפלטפורמה. <b>Lokizen 4.0 Stark</b> הוא מודל הצ׳אט. <b>לוקיקוד</b> הוא סטודיו הקוד, <b>לוקיזן סייטס</b> בונה האתרים, <b>לוקילסנס</b> מרכז הלמידה ו<b>רוטינות</b> מריצות משימות AI לפי תזמון.</p></section>
<section><h2>שפות</h2><p>האתר והבינה המלאכותית פועלים בעברית, באנגלית ובערבית.</p></section>
<section><h2>קשר וקהילה</h2><p>פותחים פנייה מכפתור התמיכה באפליקציה או עוקבים ב-<a href="${X_URL}" rel="me noopener">X</a>. ראו גם את <a href="/terms">תנאי השימוש</a> ו<a href="/privacy">מדיניות הפרטיות</a> (באנגלית), ואת <a href="/about">About Lokizenith AI</a> באנגלית.</p></section></main>`;
  return layout({ pathname: '/he/about', title: 'אודות לוקיזנית (Lokizenith AI): Lokiz Studios, Stark ולוקיקוד', desc: 'אודות לוקיזנית (Lokizenith AI, לוקיזן) של Lokiz Studios: הפלטפורמה שמאחורי Lokizen 4.0 Stark, לוקיקוד ולוקיזן סייטס.', body, ld, lang: 'he', alts: ALT_ABOUT });
}

function heFaq(): string {
  const ld = [brandGraph(), faqLd(FAQ_HE, 'he', '/he/faq'), crumbs([['Lokizenith AI', '/'], ['עברית', '/he'], ['שאלות נפוצות', '/he/faq']])];
  const body = `<main><p class="kick">שאלות נפוצות</p><h1>שאלות נפוצות על לוקיזנית (Lokizenith AI): מה זה לוקיזן והאם זה בחינם</h1><p class="lead">תשובות קצרות על לוקיזנית, הידועה גם כ-Lokizenith, לוקיזן, Lokizen AI. נוצרה על ידי Lokiz Studios ונמצאת ב-lokizenith.com.</p>${faqHtml(FAQ_HE, 'שאלות ותשובות')}<div class="cta"><a class="btn" href="/">פתחו את לוקיזנית</a><a class="btn ghost" href="/faq" hreflang="en" lang="en">FAQ in English</a></div></main>`;
  return layout({ pathname: '/he/faq', title: 'שאלות נפוצות על לוקיזנית (Lokizenith AI): מה זה לוקיזן, האם בחינם', desc: 'תשובות על לוקיזנית (Lokizenith AI, לוקיזן): מה זה, האם בחינם, באילו שפות היא עובדת, מי יצר אותה ואיך מקבלים עזרה.', body, ld, lang: 'he', alts: ALT_FAQ });
}

function notFoundPage(): string {
  const body = `<main><p class="kick">404</p><h1>Page not found</h1><p class="lead">This file does not exist on Lokizenith AI (Lokizen). Try the home page, the feature list or the FAQ.</p><div class="cta"><a class="btn" href="/">Lokizenith AI</a><a class="btn ghost" href="/features">All features</a><a class="btn ghost" href="/faq">FAQ</a></div></main>`;
  return layout({ pathname: '/404', title: 'Page not found | Lokizenith AI', desc: 'This page does not exist. Go to Lokizenith AI (Lokizen), the AI platform by Lokiz Studios.', body, ld: [], noindex: true });
}

interface SmEntry { loc: string; freq: string; prio: string; alts?: string[][]; imgs?: string[][] }
function sitemapEntries(): SmEntry[] {
  const hot = ['/stark', '/lokicode', '/sites', '/lessons'];
  const e: SmEntry[] = [
    { loc: '/', freq: 'daily', prio: '1.0', alts: ALT_HOME.slice(0, 2), imgs: [[OG_IMAGE, 'Lokizenith AI'], ...BRAND_SHOTS.map((im) => [ORIGIN + im.src, im.title])] },
    { loc: '/he', freq: 'weekly', prio: '0.9', alts: ALT_HOME.slice(0, 2) },
    { loc: '/about', freq: 'monthly', prio: '0.8', alts: ALT_ABOUT.slice(0, 2), imgs: BRAND_SHOTS.map((im) => [ORIGIN + im.src, im.title]) },
    { loc: '/he/about', freq: 'monthly', prio: '0.6', alts: ALT_ABOUT.slice(0, 2) },
    { loc: '/faq', freq: 'monthly', prio: '0.8', alts: ALT_FAQ.slice(0, 2) },
    { loc: '/he/faq', freq: 'monthly', prio: '0.6', alts: ALT_FAQ.slice(0, 2) },
    { loc: '/brand', freq: 'monthly', prio: '0.6', imgs: [[LOGO, 'Lokizenith AI logo']] },
    { loc: '/features', freq: 'weekly', prio: '0.9', imgs: BRAND_SHOTS.map((im) => [ORIGIN + im.src, im.title]) },
  ];
  for (const f of FEATURES) e.push({ loc: '/' + f.slug, freq: 'weekly', prio: hot.includes('/' + f.slug) ? '0.9' : '0.7', imgs: f.img ? [[ORIGIN + f.img, f.name]] : undefined });
  for (const u of ['/developers', '/privacy', '/terms']) e.push({ loc: u, freq: 'monthly', prio: '0.4' });
  return e;
}
function sitemapXml(): string {
  const rows = sitemapEntries().map((u) => {
    const url = ORIGIN + (u.loc === '/' ? '/' : u.loc);
    const alts = (u.alts || []).map((a) => `<xhtml:link rel="alternate" hreflang="${a[0]}" href="${ORIGIN}${a[1] === '/' ? '/' : a[1]}"/>`).join('');
    const x = u.alts ? `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}${u.alts[0][1] === '/' ? '/' : u.alts[0][1]}"/>` : '';
    const imgs = (u.imgs || []).map((i) => `<image:image><image:loc>${esc(i[0])}</image:loc><image:title>${esc(i[1])}</image:title></image:image>`).join('');
    return `<url><loc>${url}</loc><lastmod>${SEO_LASTMOD}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.prio}</priority>${alts}${x}${imgs}</url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${rows}\n</urlset>\n`;
}
function imageSitemapXml(): string {
  const rows = sitemapEntries().filter((u) => u.imgs && u.imgs.length).map((u) => `<url><loc>${ORIGIN}${u.loc === '/' ? '/' : u.loc}</loc>${(u.imgs || []).map((i) => `<image:image><image:loc>${esc(i[0])}</image:loc><image:title>${esc(i[1])}</image:title><image:caption>${esc(i[1] + ' on Lokizenith AI (Lokizen)')}</image:caption></image:image>`).join('')}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${rows}\n</urlset>\n`;
}

const DISALLOW = `Disallow: /api/
Disallow: /admin
Disallow: /sites/p/
Disallow: /sites/t/
Disallow: /sites/r/
Disallow: /reset
Disallow: /confirm-email
`;
const ROBOTS = `# Lokizenith AI (Loki AI, LokiZenith, Lokizen, Stark AI, לוקיזנית) - https://lokizenith.com
User-agent: *
Allow: /
${DISALLOW}
# AI search and assistant crawlers may read the public pages too
${['OAI-SearchBot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Applebot'].map((b) => `User-agent: ${b}\nAllow: /\n${DISALLOW}`).join('\n')}
Sitemap: ${ORIGIN}/sitemap.xml
Sitemap: ${ORIGIN}/sitemap-images.xml
`;

function llmsFull(): string {
  const feats = FEATURES.map((f) => `## ${f.name}\nURL: ${ORIGIN}/${f.slug}\n${f.lead}\n${(f.faq || []).map((q) => `Q: ${q[0]}\nA: ${q[1]}`).join('\n')}`).join('\n\n');
  return `${LLMS_TXT}\n\n# Frequently asked questions\n\n${FAQ_EN.map((q) => `Q: ${q[0]}\nA: ${q[1]}`).join('\n\n')}\n\n# Features in detail\n\n${feats}\n`;
}

/** Links injected into the hidden-until-JS intro in index.html (raw HTML, crawlable). */
function indexLinks(): string {
  return FEATURES.filter((f) => !['stark', 'lokicode', 'sites'].includes(f.slug)).map((f) => ` · <a href="/${f.slug}">${esc(f.name)}</a>`).join('') + ' · <a href="/faq">FAQ</a> · <a href="/brand">Brand</a> · <a href="/he" hreflang="he" lang="he">לוקיזנית</a>';
}

/** Early middleware: private surfaces never get indexed (API, admin, owner previews, account links). */
export function registerNoindexHeaders(app: express.Express): void {
  app.use((req, res, next) => {
    const p = String(req.path || '');
    if (p.startsWith('/api/') || p === '/api' || p.startsWith('/admin') || p.startsWith('/sites/p/') || p.startsWith('/reset') || p.startsWith('/confirm-email')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
  });
}

export function registerSeoRoutes(app: express.Express): void {
  const CC = 'public, max-age=300';
  const html = (req: express.Request, res: express.Response, key: string, body: string) => { void sendTextCompressed(req, res, key, body, 'text/html; charset=utf-8', CC); };
  const xml = (req: express.Request, res: express.Response, key: string, body: string) => { void sendTextCompressed(req, res, key, body, 'application/xml; charset=utf-8', 'public, max-age=3600'); };
  const txt = (req: express.Request, res: express.Response, key: string, body: string) => { void sendTextCompressed(req, res, key, body, 'text/plain; charset=utf-8', 'public, max-age=3600'); };
  const sm = sitemapXml(); const smi = imageSitemapXml(); const full = llmsFull();
  app.get('/robots.txt', (req, res) => txt(req, res, 'robots', ROBOTS));
  app.get('/sitemap.xml', (req, res) => xml(req, res, 'sitemap', sm));
  app.get('/sitemap-images.xml', (req, res) => xml(req, res, 'sitemap-images', smi));
  app.get('/llms.txt', (req, res) => txt(req, res, 'llms', LLMS_TXT));
  app.get('/llms-full.txt', (req, res) => txt(req, res, 'llms-full', full));
  app.get('/humans.txt', (req, res) => txt(req, res, 'humans', HUMANS_TXT));
  app.get('/manifest.webmanifest', (req, res) => { void sendTextCompressed(req, res, 'manifest', manifestJson(), 'application/manifest+json; charset=utf-8', 'public, max-age=86400'); });
  app.get('/' + indexNowKey() + '.txt', (req, res) => txt(req, res, 'indexnow', indexNowKey()));
  const pages: [string, string][] = [['/features', featuresHub()], ['/about', aboutPage()], ['/faq', faqPage()], ['/brand', brandPage()], ['/he', heHome()], ['/he/about', heAbout()], ['/he/faq', heFaq()]];
  for (const [u, h] of pages) app.get(u, (req, res) => html(req, res, 'page:' + u, h));
  for (const f of FEATURES) {
    const h = featurePage(f);
    app.get('/' + f.slug, (req, res) => html(req, res, 'page:/' + f.slug, h));
  }
}

const NOT_FOUND_HTML = notFoundPage();

let indexCache: { file: string; mtime: number; html: string } | null = null;

/** Serves the built SPA index.html with the Google verification meta and crawlable feature links filled in. */
export function sendIndexHtml(req: express.Request, res: express.Response, distPath: string): void {
  const file = path.join(distPath, 'index.html');
  try {
    const st = fs.statSync(file);
    if (!indexCache || indexCache.file !== file || indexCache.mtime !== st.mtimeMs) {
      indexCache = { file, mtime: st.mtimeMs, html: fs.readFileSync(file, 'utf8') };
    }
    const html = indexCache.html
      .replace('<!--LZ_GOOGLE_SITE_VERIFICATION-->', googleVerifyTag())
      .replace('<!--LZ_SEO_LINKS-->', indexLinks());
    const p = String(req.path || '/');
    // A missing file (has an asset extension) is a real 404, not the app shell.
    if (/\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp4|webm|mp3|wav|pdf|zip|exe|apk|json|xml|txt|webmanifest)$/i.test(p)) {
      void sendTextCompressed(req, res, 'notfound', NOT_FOUND_HTML, 'text/html; charset=utf-8', 'no-cache', 404);
      return;
    }
    // Unknown app paths fall back to the SPA: keep them out of the index so only real pages rank.
    if (p !== '/' && p !== '/index.html') res.setHeader('X-Robots-Tag', 'noindex');
    void sendTextCompressed(req, res, 'index|' + indexCache.mtime + '|' + (googleVerifyTag() ? 'v' : ''), html, 'text/html; charset=utf-8', 'no-cache');
  } catch {
    res.sendFile(file);
  }
}
