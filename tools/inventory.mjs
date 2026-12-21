
import { open, login, visibleButtons } from './lib.mjs';
const out = process.argv[2];
for (const who of ['anon', 'rduser', 'rdadmin']) {
  const token = who === 'anon' ? null : await login(who);
  const { b, page, errs } = await open({ token });
  await page.screenshot({ path: out + '/before-' + who + '.png' });
  const btns = await visibleButtons(page);
  console.log('=== ' + who + ' (' + btns.length + ')\n' + btns.join('\n'));
  console.log('ERRS', [...new Set(errs)].slice(0, 12).join('\n'));
  await b.close();
}
