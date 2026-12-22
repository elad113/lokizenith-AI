import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatLokiBotReply} from '../public/lokibot-markdown.js';
test('headings, emphasis, lists and source links render without visible markdown tokens',()=>{
  const r=formatLokiBotReply('**Bottom line:** Before solving.\n\n## Pip’s Opening\n### Details\n- *First*\n- Second\n\n[Store](https://example.com/item)');
  assert.match(r,/<strong>Bottom line:<\/strong>/);
  assert.match(r,/<h2>Pip’s Opening<\/h2>/);
  assert.match(r,/<h3>Details<\/h3>/);
  assert.match(r,/<ul><li><em>First<\/em><\/li><li>Second<\/li><\/ul>/);
  assert.match(r,/href="https:\/\/example.com\/item"/);
  assert.doesNotMatch(r,/\*\*Bottom|## Pip|### Details/);
});
test('raw HTML stays text and script URLs never become anchors',()=>{
  const r=formatLokiBotReply('<img src=x onerror=alert(1)> [unsafe](javascript:alert(1))\n**<script>bad</script>**');
  assert.match(r,/&lt;img/);
  assert.match(r,/&lt;script&gt;/);
  assert.doesNotMatch(r,/<img|<script|href="javascript:/i);
});
test('fenced code preserves characters and download controls',()=>{
  const r=formatLokiBotReply('Example:\n\x60\x60\x60bash\necho "**literal** <tag>"\n\x60\x60\x60\n**Done**');
  assert.match(r,/data-do="copy-code"/);
  assert.match(r,/data-lang="bash"/);
  assert.match(r,/echo &quot;\*\*literal\*\* &lt;tag&gt;&quot;/);
  assert.match(r,/<strong>Done<\/strong>/);
});
