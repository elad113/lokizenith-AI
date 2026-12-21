
import re, os, glob
GREEN_HEX = {'#00ff9c','#00ffa3','#10b981','#34d399','#22c55e','#4ade80','#5eead4','#2dd4bf','#14b8a6','#16a34a','#059669','#6ee7b7','#a7f3d0','#00e68a','#00d084','#7bffcb','#00cc7d','#06d6a0','#3ddc97','#00c853','#1de9b6','#64ffda','#00bfa5','#0d9488','#047857','#065f46','#86efac','#bbf7d0','#03140b','#06110c','#06100c','#0b1914','#10231c','#e8fff4','#8fb8a5','#eafff5','#00d4ff','#22d3ee','#06b6d4','#67e8f9','#8be9fd'}
def is_green_rgb(r,g,b):
    mx=max(r,g,b); mn=min(r,g,b)
    if mx-mn<8: return False
    if g<r: return False
    # hue
    d=mx-mn
    if mx==r: h=(60*((g-b)/d))%360
    elif mx==g: h=60*((b-r)/d)+120
    else: h=60*((r-g)/d)+240
    return 70<=h<=195
def neutral(r,g,b):
    l=round(0.3*r+0.59*g+0.11*b)
    return l
def hex2rgb(h):
    h=h.lstrip('#')
    if len(h)==3: h=''.join(c*2 for c in h)
    return int(h[0:2],16),int(h[2:4],16),int(h[4:6],16)
def fix_value(v):
    changed=[False]
    def rh(m):
        h=m.group(0).lower()
        if len(h) not in (4,7): return m.group(0)
        r,g,b=hex2rgb(h)
        if h in GREEN_HEX or is_green_rgb(r,g,b):
            changed[0]=True; l=neutral(r,g,b); l=max(l,40) if l>120 else l
            return '#%02x%02x%02x'%(l,l,l)
        return m.group(0)
    v=re.sub(r'#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b',rh,v)
    def rr(m):
        r,g,b=int(m.group(2)),int(m.group(3)),int(m.group(4))
        if is_green_rgb(r,g,b):
            changed[0]=True; l=neutral(r,g,b)
            if l>150: l=225
            return m.group(1)+'(%d,%d,%d'%(l,l,l)
        return m.group(0)
    v=re.sub(r'(rgba?)\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)',rr,v)
    return v, changed[0]
def prefix(sel):
    out=[]
    for s in sel.split(','):
        s=s.strip()
        if not s: continue
        if s.startswith('@') or re.match(r'^(from|to|\d+%)$',s): return None
        if s.startswith(':root'): s='html.rd41'+s[5:]
        elif s.startswith('html'): s='html.rd41'+s[4:] if not s.startswith('html.rd41') else s
        elif s.startswith('body'): s='html.rd41 '+s
        else: s='html.rd41 '+s
        out.append(s)
    return ','.join(out)
def process(css):
    res=[]
    css=re.sub(r'/\*.*?\*/','',css,flags=re.S)
    # walk blocks
    i=0; stack=[]
    def walk(text):
        out=[]; pos=0
        while True:
            m=re.search(r'([^{}]+)\{',text[pos:])
            if not m: break
            sel=m.group(1).strip(); start=pos+m.end()
            depth=1; j=start
            while j<len(text) and depth:
                if text[j]=='{': depth+=1
                elif text[j]=='}': depth-=1
                j+=1
            body=text[start:j-1]; pos=j
            if sel.startswith('@media') or sel.startswith('@supports'):
                inner=walk(body)
                if inner: out.append(sel+'{'+inner+'}')
            elif sel.startswith('@'):
                continue
            else:
                ps=prefix(sel)
                if not ps: continue
                decls=[]
                for d in body.split(';'):
                    if ':' not in d: continue
                    k,v=d.split(':',1); k=k.strip()
                    if not k or k.startswith('--') and False: pass
                    nv,ch=fix_value(v)
                    if ch:
                        nv=nv.replace('!important','').strip()
                        decls.append(k+':'+nv+'!important')
                if decls: out.append(ps+'{'+';'.join(decls)+'}')
        return ''.join(out)
    return walk(css)
base='/workspace/lokizenith-redesign/public/'
files=[f for f in sorted(glob.glob(base+'*.css')) if not os.path.basename(f).startswith('rd41') and 'admin-v2' not in f]
total=0; outs=['/* generated: neutral (no-green) overrides for every legacy stylesheet, rd41 theme only */']
for f in files:
    try: o=process(open(f,encoding='utf-8',errors='ignore').read())
    except Exception as e: print('ERR',f,e); continue
    if o: outs.append('/* '+os.path.basename(f)+' */\n'+o); total+=o.count('!important')
open(base+'rd41-nogreen.css','w').write('\n'.join(outs))
print(len(files),'files', total,'declarations', os.path.getsize(base+'rd41-nogreen.css'))
