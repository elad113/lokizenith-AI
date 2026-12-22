// Text-only markdown: never interpret model or user HTML as markup.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeHref(url){
  try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)?u.href:'';}catch{return '';}
}
function inline(text,depth=0){
  if(depth>2)return esc(text);
  const pattern=/\[([^\]\n]+)\]\((https?:\/\/[^\s<>]+?)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|~~([^~\n]+)~~|(https?:\/\/[^\s<>"']+)/g;
  let html='',start=0;
  for(const m of text.matchAll(pattern)){
    html+=esc(text.slice(start,m.index));
    if(m[1]&&m[2]){
      const href=safeHref(m[2]);
      html+=href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(m[1])}</a>`:esc(m[0]);
    }else if(m[3])html+=`<code class="inline-code">${esc(m[3])}</code>`;
    else if(m[4]||m[5])html+=`<strong>${inline(m[4]||m[5],depth+1)}</strong>`;
    else if(m[6]||m[7])html+=`<em>${inline(m[6]||m[7],depth+1)}</em>`;
    else if(m[8])html+=`<s>${inline(m[8],depth+1)}</s>`;
    else if(m[9]){
      const body=m[9].replace(/[.,!?;:]+$/,'');
      const href=safeHref(body);
      html+=href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(body)}</a>`+esc(m[9].slice(body.length)):esc(m[0]);
    }
    start=m.index+m[0].length;
  }
  return html+esc(text.slice(start));
}
function prose(text){
  const output=[];let listType='',paragraph=[];
  const flushParagraph=()=>{if(paragraph.length){output.push('<p>'+paragraph.map(line=>inline(line)).join('<br>')+'</p>');paragraph=[];}};
  const closeList=()=>{if(listType){output.push('</'+listType+'>');listType='';}};
  for(const line of text.split(/\r?\n/)){
    if(!line.trim()){flushParagraph();closeList();continue;}
    const heading=line.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)\s*#*$/);
    if(heading){flushParagraph();closeList();const level=Math.min(4,Math.max(2,heading[1].length));output.push('<h'+level+'>'+inline(heading[2])+'</h'+level+'>');continue;}
    const item=line.match(/^\s{0,3}(?:([-+*])|(\d+)\.)[ \t]+(.+)$/);
    if(item){
      flushParagraph();const wanted=item[1]?'ul':'ol';
      if(listType!==wanted){closeList();listType=wanted;output.push('<'+wanted+'>');}
      output.push('<li>'+inline(item[3])+'</li>');continue;
    }
    closeList();paragraph.push(line);
  }
  flushParagraph();closeList();return output.join('');
}
export function formatLokiBotReply(input){
  const text=String(input??'');
  const chunks=text.split(/\x60\x60\x60([\w.+#-]*)\r?\n([\s\S]*?)\x60\x60\x60/g);
  let html=prose(chunks[0]);
  for(let i=1;i<chunks.length;i+=3){
    const lang=chunks[i]||'txt';
    html+=`<span class="snippet"><span class="label">${esc(lang)}<button data-do="copy-code">Copy</button><button data-do="save-code" data-lang="${esc(lang)}">Download</button></span><code dir="ltr">${esc(chunks[i+1])}</code></span>`+prose(chunks[i+2]);
  }
  return html;
}
