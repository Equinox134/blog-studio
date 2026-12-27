from __future__ import annotations
import base64, datetime as dt, hashlib, html, json, mimetypes, os, re, secrets, subprocess, sys, threading, unicodedata, uuid, webbrowser
from pathlib import Path
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs, unquote
import yaml

ROOT = Path(__file__).parent.resolve()
HOME = Path(os.environ.get('BLOG_STUDIO_HOME', Path(os.getenv('LOCALAPPDATA', Path.home())) / 'EquinoxBlogStudio')).resolve()
OWNER = 'Equinox134/equinox134.github.io'
REMOTE = 'https://github.com/' + OWNER + '.git'
BRANCH = 'master'
IMAGE_EXT = {'.png','.jpg','.jpeg','.gif','.webp','.svg','.avif','.bmp'}
POST_RE = re.compile(r'^\d{4}-\d{2}-\d{2}-.+\.(?:md|markdown)$',re.I)
ID_RE = re.compile(r'^[a-f0-9]{32}$')
TOKEN = secrets.token_urlsafe(32)
LOCK = threading.RLock()
SETTINGS = HOME / 'settings.json'
DRAFTS = HOME / 'drafts'
KST = dt.timezone(dt.timedelta(hours=9))

class Problem(Exception): pass

def atomic(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_name(path.name+'.tmp-'+uuid.uuid4().hex)
    tmp.write_bytes(data); os.replace(tmp,path)

def jsonsave(path, data): atomic(path, json.dumps(data,ensure_ascii=False,indent=2).encode())
def readjson(path, default=None):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else default

def settings(): return readjson(SETTINGS,{})
def today(): return dt.datetime.now(KST).date().isoformat()
def git(repo,*args,timeout=120):
    env=os.environ.copy(); env['GIT_TERMINAL_PROMPT']='0'
    try:
        p=subprocess.run(['git','-C',str(repo),*args],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=timeout,env=env)
    except FileNotFoundError: raise Problem('Git is not installed or is not on PATH.')
    except subprocess.TimeoutExpired: raise Problem('Git timed out. Check your connection and Git credentials.')
    if p.returncode: raise Problem('Git '+args[0]+' failed:\n'+(p.stderr.strip() or p.stdout.strip()))
    return p.stdout.strip()

def safe(repo, rel):
    result=(repo/rel).resolve()
    if not result.is_relative_to(repo.resolve()): raise Problem('Path is outside the repository.')
    return result

def check_repo(path):
    repo=Path(path).expanduser().resolve()
    if not repo.is_dir() or not (repo/'_posts').is_dir() or not (repo/'_config.yml').is_file(): raise Problem('Select the root of your Jekyll repository (containing _posts and _config.yml).')
    if Path(git(repo,'rev-parse','--show-toplevel')).resolve()!=repo: raise Problem('Select the repository root.')
    origin=git(repo,'remote','get-url','origin').lower().rstrip('/')
    orig=origin.removesuffix('.git')
    allowed={'https://github.com/'+OWNER.lower(),'git@github.com:'+OWNER.lower(),'ssh://git@github.com/'+OWNER.lower()}
    if orig not in allowed and os.getenv('BLOG_STUDIO_TEST')!='1': raise Problem('Origin is not your Equinox134/equinox134.github.io repository.')
    return repo

def get_repo():
    p=settings().get('repo')
    if not p: raise Problem('Connect a local repository first.')
    return check_repo(p)

def require_clean(repo):
    if git(repo,'branch','--show-current')!=BRANCH: raise Problem('Switch to master before publishing.')
    if git(repo,'status','--porcelain'): raise Problem('Your repository has uncommitted changes. Commit or stash them outside Blog Studio first; nothing was changed.')

def sync(repo):
    require_clean(repo); git(repo,'fetch','origin',BRANCH)
    git(repo,'merge','--ff-only','origin/'+BRANCH)

def prepublish(repo):
    require_clean(repo); git(repo,'fetch','origin',BRANCH)
    if git(repo,'rev-parse','HEAD')!=git(repo,'rev-parse','origin/'+BRANCH): raise Problem('Local master differs from GitHub. Use Sync first (or Push pending commit if a previous push failed).')

def fingerprint(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def post_path(repo,name):
    if Path(name).name!=name or not POST_RE.fullmatch(name): raise Problem('Invalid post filename.')
    return safe(repo,'_posts/'+name)

def split_post(text):
    if text.startswith('\ufeff'): text=text[1:]
    m=re.match(r'^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)',text,re.S)
    if not m: return {},text
    data=yaml.safe_load(m.group(1)) or {}
    if not isinstance(data,dict): raise Problem('Front matter must be a YAML mapping.')
    return data,text[m.end():]

def as_list(v):
    if isinstance(v,list): return [str(x) for x in v]
    return [str(v)] if v not in (None,'') else []

def text_value(v): return '' if v is None else str(v)
def new_draft(meta=None,body='',filename=None,revision=None):
    meta=meta or {}; day=str(meta.get('date',today()))[:10]
    try: dt.date.fromisoformat(day)
    except ValueError: day=today()
    return {'id':uuid.uuid4().hex,'filename':filename,'revision':revision,'title':text_value(meta.get('title')),'author':text_value(meta.get('author','Equinox134')),'date':day,'categories':', '.join(as_list(meta.get('categories'))),'tags':', '.join(as_list(meta.get('tags'))),'excerpt':text_value(meta.get('excerpt')),'math':bool(meta.get('math',True)),'mermaid':bool(meta.get('mermaid',True)),'body':body,'meta':yaml.safe_dump(meta,allow_unicode=True,sort_keys=False),'assets':[]}

def draft_dir(id):
    if not isinstance(id,str) or not ID_RE.fullmatch(id): raise Problem('Invalid draft ID.')
    return DRAFTS/id

def draft_load(id):
    d=readjson(draft_dir(id)/'draft.json')
    if not d: raise Problem('Draft not found.')
    return d

def draft_write(d):
    d['updated']=dt.datetime.now(KST).isoformat(); jsonsave(draft_dir(d['id'])/'draft.json',d); return d

def save_fields(id,fields):
    d=draft_load(id)
    for key in ['title','author','date','categories','tags','excerpt','body']:
        if key in fields:
            if not isinstance(fields[key],str): raise Problem('Invalid field '+key)
            d[key]=fields[key]
    for key in ['math','mermaid']:
        if key in fields: d[key]=bool(fields[key])
    return draft_write(d)

def slug(title):
    s=unicodedata.normalize('NFKC',title).lower(); s=re.sub(r'[^\w-]+','-',s,flags=re.UNICODE).strip('-_')
    return s[:100].strip('-') or 'post'

def serialize(d):
    if not d['title'].strip(): raise Problem('Enter a title before publishing.')
    if not d['body'].strip(): raise Problem('Write some content before publishing.')
    try: day=dt.date.fromisoformat(d['date'])
    except ValueError: raise Problem('Enter a valid date.')
    if day.isoformat()>today(): raise Problem('Future dates may prevent Jekyll from showing the post. Choose today or an earlier date.')
    m=yaml.safe_load(d['meta']) or {}
    m.update(title=d['title'].strip(),author=d['author'].strip() or 'Equinox134')
    old=m.get('date'); m['date']=old if old and str(old)[:10]==str(day) else day
    for key in ('categories','tags'): m[key]=[x.strip() for x in d[key].split(',') if x.strip()]
    m.update(math=d['math'],mermaid=d['mermaid'])
    if d['excerpt'].strip(): m['excerpt']=d['excerpt'].strip()
    else: m.pop('excerpt',None)
    # Keep the original filename when editing; Jekyll URLs can depend on it.
    name=d['filename'] or f'{day}-{slug(d["title"])}.md'
    return name,'---\n'+yaml.safe_dump(m,allow_unicode=True,sort_keys=False,width=1000)+'---\n'+d['body'].rstrip()+'\n'

def draft_plan(d, repo=None):
    folder = slug(d['title'])[:64].rstrip('-')
    if re.fullmatch(r'con|prn|aux|nul|(?:com|lpt)[1-9]', folder, re.I):
        folder = 'post-' + folder
    previous = ''
    if repo and d['filename']:
        original = post_path(repo, d['filename'])
        if original.is_file():
            previous = original.read_text(encoding='utf-8-sig')
    body = d['body']
    assets = []
    for asset in d['assets']:
        source = '/' + asset['path']
        reference = re.compile(re.escape(source) + r'(?=$|[\s"\x27)<>?#\]])')
        if not reference.search(body):
            continue
        destination = asset.get('published_path') or (
            asset['path'] if reference.search(previous) else f'assets/img/blog-studio/{folder}/{asset["name"]}'
        )
        body = reference.sub('/' + destination, body)
        assets.append({**asset, 'path': destination, 'draft_path': asset['path']})
    name, content = serialize({**d, 'body': body})
    return {'filename':name,'content':content,'assets':assets,'paths':['_posts/'+name]+[a['path'] for a in assets]}

def add_asset(id,name,b64):
    d=draft_load(id); base=Path(name.replace('\\','/')).name; ext=Path(base).suffix.lower()
    if ext not in IMAGE_EXT: raise Problem('Choose a PNG, JPG, GIF, WebP, SVG, AVIF or BMP image.')
    try: data=base64.b64decode(b64,validate=True)
    except Exception: raise Problem('Invalid image data.')
    if not data or len(data)>20*1024*1024: raise Problem('Image must be nonempty and no larger than 20 MB.')
    clean=slug(Path(base).stem)+'-'+uuid.uuid4().hex[:8]+ext
    path='assets/img/blog-studio/'+id+'/'+clean
    atomic(draft_dir(id)/'images'/clean,data)
    entry={'name':clean,'path':path}; d['assets'].append(entry); draft_write(d); return entry

def list_items():
    posts=[]; repo=None; err=''
    try:
        repo=get_repo()
        for p in sorted((repo/'_posts').iterdir(),reverse=True):
            if p.is_file() and POST_RE.fullmatch(p.name):
                try: m,_=split_post(p.read_text(encoding='utf-8-sig')); title=str(m.get('title') or p.stem[11:]); cats=as_list(m.get('categories')); tags=as_list(m.get('tags'))
                except Exception: title=p.name; cats=[]; tags=[]
                posts.append({'filename':p.name,'title':title,'date':p.name[:10],'categories':cats,'tags':tags})
    except Problem as e: err=str(e)
    drafts=[]
    for path in DRAFTS.glob('*/draft.json'):
        try:
            d=readjson(path); drafts.append({k:d.get(k) for k in ('id','title','date','updated','filename')})
        except Exception: pass
    drafts.sort(key=lambda x:x['updated'] or '',reverse=True)
    return {'repo':str(repo) if repo else None,'problem':err,'drafts':drafts,'posts':posts,'defaultPath':str(Path.home()/'equinox134.github.io')}

def publish(id,expected_digest):
    d=draft_load(id); repo=get_repo(); plan=draft_plan(d, repo)
    if hashlib.sha256(plan['content'].encode()).hexdigest()!=expected_digest: raise Problem('Draft changed after review. Review again.')
    prepublish(repo); p=post_path(repo,plan['filename'])
    if d['filename']:
        if not p.is_file() or fingerprint(p)!=d['revision']: raise Problem('Published file changed since you opened it. Reopen it before editing.')
    elif p.exists(): raise Problem('A post with this filename already exists. Change the title/date.')
    for a in plan['assets']:
        src=draft_dir(id)/'images'/a['name']; dest=safe(repo,a['path'])
        if not src.is_file(): raise Problem('Missing draft image '+a['name'])
        if dest.exists() and dest.read_bytes()!=src.read_bytes(): raise Problem('Image path conflict: '+a['path'])
    atomic(p,plan['content'].encode())
    for a in plan['assets']: atomic(safe(repo,a['path']),(draft_dir(id)/'images'/a['name']).read_bytes())
    git(repo,'add','--',*plan['paths'])
    if not git(repo,'status','--porcelain'): return {'status':'unchanged','message':'No changes to publish.'}
    try: git(repo,'commit','-m',('docs: update' if d['filename'] else 'docs: publish')+' post: '+d['title'][:150])
    except Problem as e: raise Problem(str(e)+'\nFiles remain in the local repository; resolve the commit problem manually. Draft is safe.')
    sha=git(repo,'rev-parse','HEAD'); d['filename']=p.name; d['revision']=fingerprint(p)
    destinations = {asset['draft_path']: asset['path'] for asset in plan['assets']}
    for asset in d['assets']:
        if asset['path'] in destinations:
            asset['published_path'] = destinations[asset['path']]
    draft_write(d)
    try: git(repo,'push','origin',BRANCH)
    except Problem as e: return {'status':'pending','message':'Local commit saved, but push failed. Use Push pending commit after fixing Git authentication/network.\n'+str(e),'sha':sha,'draft':d}
    return {'status':'pushed','message':'Pushed to GitHub. Pages deployment will run asynchronously.','sha':sha,'draft':d}

def delete_post(name,revision):
    repo=get_repo(); prepublish(repo); p=post_path(repo,name)
    if not p.is_file() or fingerprint(p)!=revision: raise Problem('Post changed; reopen it before deleting.')
    git(repo,'rm','--','_posts/'+name); git(repo,'commit','-m','docs: remove post: '+name)
    try: git(repo,'push','origin',BRANCH)
    except Problem as e: return {'status':'pending','message':'Deletion committed locally; push failed. '+str(e)}
    return {'status':'pushed','message':'Post removed on GitHub. Deployment is pending. Images were retained.'}

class FigureHTML(HTMLParser):
    tags = {
        'figure', 'figcaption', 'img', 'picture', 'source', 'div', 'p', 'center',
        'a', 'br', 'em', 'i', 'strong', 'b', 'small', 'span', 'sub', 'sup', 'code',
    }
    attributes = {
        'figure': {'class', 'style', 'align'}, 'figcaption': {'class', 'style', 'align'},
        'picture': {'class'}, 'source': {'srcset', 'media', 'type'},
        'img': {'src', 'srcset', 'alt', 'title', 'width', 'height', 'class', 'style', 'loading'},
        'div': {'class', 'style', 'align'}, 'p': {'class', 'style', 'align'},
        'span': {'class'}, 'a': {'href', 'title'},
    }

    def __init__(self, render_images=None):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.render_images = render_images

    @staticmethod
    def image_url(value):
        if re.search(r'[\x00-\x20\\]', value):
            return False
        try:
            return urlsplit(value).scheme.lower() in ('', 'http', 'https')
        except ValueError:
            return False

    def handle_starttag(self, tag, attrs):
        if tag not in self.tags:
            self.parts.append(html.escape(self.get_starttag_text()))
            return
        permitted = []
        styles = []
        for key, value in attrs:
            if key not in self.attributes.get(tag, ()) or value is None:
                continue
            if key in ('src', 'href') and not self.image_url(value):
                continue
            if key == 'align' and value.lower() not in ('left', 'center', 'right'):
                continue
            if key == 'align' and tag == 'figcaption':
                styles.insert(0, 'text-align: ' + value.lower())
                continue
            if key == 'srcset' and not all(
                items and self.image_url(items[0]) for items in
                (candidate.split() for candidate in value.split(','))
            ):
                continue
            if key == 'style':
                value = '; '.join(
                    match.group(0).strip() for rule in value.split(';')
                    if (match := re.fullmatch(
                        r'\s*(?:(?:max-)?(?:width|height)\s*:\s*(?:auto|\d+(?:\.\d+)?(?:px|%|rem|em|vw|vh)?)|'
                        r'text-align\s*:\s*(?:left|center|right|justify)|'
                        r'display\s*:\s*block|margin-(?:left|right)\s*:\s*(?:0(?:px)?|auto))\s*', rule, re.I))
                )
                if value:
                    styles.append(value)
                continue
            permitted.append(f'{key}="{html.escape(value, quote=True)}"')
        if styles:
            permitted.append(f'style="{html.escape("; ".join(styles), quote=True)}"')
        self.parts.append('<' + ' '.join([tag, *permitted]) + '>')

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        end = f'</{tag}>'
        self.parts.append(end if tag in self.tags else html.escape(end))

    def handle_data(self, data):
        if self.render_images and '![' in data:
            images = self.render_images(data)
            if images is not None:
                self.parts.append(images)
                return
        self.parts.append(html.escape(data))


def figure_block(state, start_line, end_line, silent):
    start = state.bMarks[start_line] + state.tShift[start_line]
    opening = state.src[start:state.eMarks[start_line]]
    if state.is_code_block(start_line) or not re.match(r'<figure(?:\s|>|$)', opening, re.I):
        return False
    if silent:
        return True
    for line in range(start_line, end_line):
        if state.sCount[line] < state.blkIndent and not state.isEmpty(line):
            break
        text = state.src[state.bMarks[line]:state.eMarks[line]]
        if re.search(r'</figure\s*>', text, re.I):
            state.line = line + 1
            token = state.push('figure_block', '', 0)
            token.map = [start_line, state.line]
            token.content = state.getLines(start_line, state.line, state.blkIndent, True)
            return True
    return False


def preview_html(self, tokens, idx, options, env):
    parser = FigureHTML()
    parser.feed(tokens[idx].content)
    parser.close()
    return ''.join(parser.parts)


def aligned_block(state, start_line, end_line, silent):
    start = state.bMarks[start_line] + state.tShift[start_line]
    opening = state.src[start:state.eMarks[start_line]]
    match = re.fullmatch(r'<div style="text-align: (left|center|right|justify)" markdown="1">[ \t]*', opening)
    if state.is_code_block(start_line) or not match:
        return False
    if silent:
        return True
    depth = 1
    fence = ''
    for line in range(start_line + 1, end_line):
        if state.sCount[line] < state.blkIndent and not state.isEmpty(line):
            break
        text = state.src[state.bMarks[line]:state.eMarks[line]].strip()
        marker = re.match(r'(\x60{3,}|~{3,})(.*)$', text)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2]:
                fence = ''
            continue
        if state.is_code_block(line):
            continue
        if marker:
            fence = marker[1]
            continue
        if re.match(r'<div(?:\s|>)', text) and '</div>' not in text:
            depth += 1
        elif text == '</div>':
            depth -= 1
            if depth == 0:
                state.line = line + 1
                token = state.push('aligned_block', 'div', 0)
                token.map = [start_line, state.line]
                token.content = state.getLines(start_line + 1, line, state.blkIndent, True)
                token.meta['alignment'] = match[1]
                return True
    return False


def preview_code(code, language, attrs=''):
    if not language or language.lower() == 'mermaid':
        return ''
    try:
        from pygments import highlight
        from pygments.formatters import HtmlFormatter
        from pygments.lexers import get_lexer_by_name
        from pygments.util import ClassNotFound
    except ImportError:
        return ''
    try:
        lexer = get_lexer_by_name(language)
    except ClassNotFound:
        return ''
    formatter = HtmlFormatter(noclasses=True, nowrap=True)
    return highlight(code, lexer, formatter)


def markdown_renderer():
    from markdown_it import MarkdownIt
    from mdit_py_plugins.dollarmath import dollarmath_plugin

    md = MarkdownIt('commonmark', {'html': True, 'linkify': False, 'highlight': preview_code})
    md.enable('table').enable('strikethrough').use(dollarmath_plugin)
    md.block.ruler.before('html_block', 'figure_block', figure_block, {'alt': ['paragraph', 'reference', 'blockquote']})
    md.block.ruler.before('html_block', 'aligned_block', aligned_block, {'alt': ['paragraph', 'reference', 'blockquote']})

    def render_aligned(renderer, tokens, idx, options, env):
        token = tokens[idx]
        return f'<div style="text-align: {token.meta["alignment"]}">\n' + md.render(token.content, env) + '</div>\n'

    def render_figure(renderer, tokens, idx, options, env):
        def render_images(text):
            nodes = md.parseInline(text, env)[0].children
            if any(node.type == 'image' for node in nodes) and all(
                node.type in ('image', 'softbreak') or (node.type == 'text' and not node.content.strip())
                for node in nodes
            ):
                return renderer.renderInline(nodes, options, env)
            return None

        parser = FigureHTML(render_images)
        parser.feed(tokens[idx].content)
        parser.close()
        return ''.join(parser.parts)

    md.add_render_rule('figure_block', render_figure)
    md.add_render_rule('aligned_block', render_aligned)
    md.add_render_rule('html_block', preview_html)
    md.add_render_rule('html_inline', preview_html)
    return md


def live_blocks(body):
    md = markdown_renderer()
    env = {}
    tokens = md.parse(body, env)
    blocks = []
    plain_inline = {'text', 'softbreak', 'image', 'math_inline'}
    for index, token in enumerate(tokens):
        if token.level or token.map is None or token.type in ('fence', 'math_block'):
            continue
        end = index + 1
        if token.nesting == 1:
            while tokens[end].level:
                end += 1
            end += 1
        if token.type == 'paragraph_open':
            inline = tokens[index + 1]
            if all(child.type in plain_inline for child in inline.children):
                reference_image = any(child.type == 'image' for child in inline.children) and not re.search(
                    r'!\[[^\n]*?\]\(', inline.content
                )
                plain_text = ''.join(
                    '\n' if child.type == 'softbreak' else child.content for child in inline.children
                )
                has_media = any(child.type in ('image', 'math_inline') for child in inline.children)
                if not reference_image and (has_media or plain_text == inline.content):
                    continue
        blocks.append({
            'lines': token.map,
            'html': md.renderer.render(tokens[index:end], md.options, env),
            'figure': token.type == 'figure_block',
        })
    return blocks


def preview(body):
    try:
        return markdown_renderer().render(body)
    except ImportError:
        # Pandoc is a useful fallback for development or installations that already have it.
        try:
            p=subprocess.run(['pandoc','-f','markdown-raw_html','-t','html','--mathjax'],input=body,text=True,capture_output=True,encoding='utf-8',timeout=15)
            if not p.returncode: return p.stdout
        except (OSError,subprocess.TimeoutExpired): pass
        return '<p>Markdown preview dependencies are missing. Run the launcher again.</p><pre>'+html.escape(body)+'</pre>'

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def send(self,code,body,ctype='application/json'):
        if isinstance(body,dict): body=json.dumps(body,ensure_ascii=False).encode()
        elif isinstance(body,str): body=body.encode()
        self.send_response(code); self.send_header('Content-Type',ctype); self.send_header('Content-Length',str(len(body))); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff');
        if ctype.startswith('image/'): self.send_header('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'")
        self.end_headers(); self.wfile.write(body)
    def valid_host(self): return self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
    def do_GET(self):
        if not self.valid_host(): return self.send(403,{'error':'Invalid host'})
        u=urlsplit(self.path); route=u.path
        try:
            if route=='/': return self.send(200,(ROOT/'static/index.html').read_text(encoding="utf-8").replace('__TOKEN__',TOKEN),'text/html; charset=utf-8')
            if route in ('/style.css','/app.js','/live-editor.js'):
                return self.send(200,(ROOT/'static'/route[1:]).read_bytes(),mimetypes.guess_type(route)[0]+'; charset=utf-8')
            if route.startswith('/assets/'):
                rel=unquote(route[1:]); p=None
                if rel.startswith('assets/img/blog-studio/'):
                    chunks=rel.split('/')
                    if len(chunks)==5 and ID_RE.fullmatch(chunks[3]) and Path(chunks[4]).name==chunks[4]: p=draft_dir(chunks[3])/'images'/chunks[4]
                if not p or not p.is_file():
                    repo=get_repo(); p=safe(repo,rel)
                    if not p.is_relative_to(safe(repo,'assets')): raise Problem('Invalid asset path')
                if p.is_file() and p.suffix.lower() in IMAGE_EXT: return self.send(200,p.read_bytes(),mimetypes.guess_type(p.name)[0] or 'application/octet-stream')
            return self.send(404,{'error':'Not found'})
        except Exception as e: return self.send(400,{'error':str(e)})
    def do_POST(self):
        if not self.valid_host() or self.headers.get('X-Studio-Token')!=TOKEN: return self.send(403,{'error':'Invalid session'})
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=30*1024*1024: raise Problem('Invalid request size.')
            a=json.loads(self.rfile.read(size)); route=urlsplit(self.path).path
            with LOCK:
                result=self.action(route,a)
            self.send(200,{'ok':True,'data':result})
        except Exception as e: self.send(400,{'error':str(e)})
    def action(self,r,a):
        if r=='/api/list': return list_items()
        if r=='/api/connect':
            repo=check_repo(a['path']); jsonsave(SETTINGS,{'repo':str(repo)}); return list_items()
        if r=='/api/clone':
            dest=Path(a['path']).expanduser().resolve()
            if dest.exists(): raise Problem('Clone destination already exists. Connect it instead, or select a new folder.')
            dest.parent.mkdir(parents=True,exist_ok=True); git(dest.parent,'clone','--branch',BRANCH,REMOTE,str(dest),timeout=240)
            repo=check_repo(dest); jsonsave(SETTINGS,{'repo':str(repo)}); return list_items()
        if r=='/api/new': return draft_write(new_draft())
        if r=='/api/open':
            p=post_path(get_repo(),a['filename']); m,b=split_post(p.read_text(encoding='utf-8-sig')); return draft_write(new_draft(m,b,p.name,fingerprint(p)))
        if r=='/api/import':
            m,b=split_post(a['text']); d=new_draft(m,b)
            if not d['title']: d['title']=Path(a.get('name','Untitled')).stem
            return draft_write(d)
        if r=='/api/draft': return draft_load(a['id'])
        if r=='/api/save': return save_fields(a['id'],a['fields'])
        if r=='/api/image': return add_asset(a['id'],a['name'],a['data'])
        if r=='/api/preview': return preview(a['body'])
        if r=='/api/live-blocks': return live_blocks(a['body'])
        if r=='/api/highlight': return preview_code(a['code'], a['language'])
        if r=='/api/plan':
            try: repo=get_repo()
            except Problem: repo=None
            plan=draft_plan(draft_load(a['id']), repo); plan['digest']=hashlib.sha256(plan['content'].encode()).hexdigest(); return plan
        if r=='/api/publish': return publish(a['id'],a['digest'])
        if r=='/api/delete':
            d=draft_load(a['id'])
            if not d['filename']: raise Problem('Not a published post.')
            return delete_post(d['filename'],d['revision'])
        if r=='/api/discard':
            import shutil
            shutil.rmtree(draft_dir(a['id'])); return list_items()
        if r=='/api/sync': sync(get_repo()); return list_items()
        if r=='/api/push':
            repo=get_repo(); require_clean(repo); git(repo,'fetch','origin',BRANCH); git(repo,'merge-base','--is-ancestor','origin/'+BRANCH,'HEAD'); git(repo,'push','origin',BRANCH); return {'message':'Push completed. Check GitHub Actions for deployment.'}
        raise Problem('Unknown action')

def main():
    HOME.mkdir(parents=True,exist_ok=True); DRAFTS.mkdir(exist_ok=True)
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler); url=f'http://127.0.0.1:{server.server_port}/'; print('Blog Studio: '+url,flush=True)
    if '--no-browser' not in sys.argv: webbrowser.open(url)
    try: server.serve_forever()
    except KeyboardInterrupt: pass

if __name__=='__main__': main()
