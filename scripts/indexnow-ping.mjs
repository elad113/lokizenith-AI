// BUI-32: tell IndexNow (Bing, Yandex, Seznam, Naver...) which Lokizenith URLs changed. Run AFTER a deploy:
//   node scripts/indexnow-ping.mjs            -> submits every URL in https://lokizenith.com/sitemap.xml
//   node scripts/indexnow-ping.mjs /faq /he   -> submits only those paths
//   INDEXNOW_KEY=... overrides the key served at https://lokizenith.com/<key>.txt
const ORIGIN = 'https://lokizenith.com';
const KEY = process.env.INDEXNOW_KEY || '';
let urls = process.argv.slice(2).map((p) => (p.startsWith('http') ? p : ORIGIN + (p.startsWith('/') ? p : '/' + p)));
if (!urls.length) {
  const xml = await (await fetch(ORIGIN + '/sitemap.xml')).text();
  urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}
const keyCheck = await fetch(`${ORIGIN}/${KEY}.txt`).then((r) => r.text()).catch(() => '');
if (keyCheck.trim() !== KEY) { console.error('Key file is not live yet at', `${ORIGIN}/${KEY}.txt`, '- deploy first.'); process.exit(1); }
const res = await fetch('https://api.indexnow.org/IndexNow', {
  method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: 'lokizenith.com', key: KEY, keyLocation: `${ORIGIN}/${KEY}.txt`, urlList: urls }),
});
console.log('IndexNow', res.status, res.statusText, 'urls:', urls.length);
