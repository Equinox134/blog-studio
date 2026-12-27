'use strict';
const $=id=>document.getElementById(id), token=document.querySelector('meta[name=studio-token]').content;
let active=null, catalog={drafts:[],posts:[]}, saveTimer, previewTimer, saveChain=Promise.resolve(), review=null, busy=false, toastTimer;
const strings=['title','author','date','categories','tags','excerpt','body'], flags=['math','mermaid'];
const workspace = $('workspace'), sidePreview = $('sidePreview');
const previewUpdateMode = $('previewUpdateMode'), updatePreview = $('updatePreview');
const side = {frame: $('sidePreviewFrame'), request: 0, document: 0, offset: 0};
const full = {frame: $('previewFrame'), request: 0, document: 0, offset: 0};
const previews = [side, full];
const previewModeKey = 'blog-studio-preview-update-mode';
try {
  if (sessionStorage.getItem(previewModeKey) === 'manual') previewUpdateMode.value = 'manual';
} catch { /* The preview mode can still be changed without browser storage. */ }
const liveEditor = new LiveEditor($('liveBody'), $('body'), $('mathFrame'), change,
  (code, language) => api('highlight', {code, language}),
  body => api('live-blocks', {body}), image => openImageCaption(image));
let previewDraft;
window.addEventListener('message', event => {
  const data = event.data;
  if (data?.type !== 'studio-preview-scroll' || !Number.isFinite(data.offset)) return;
  const preview = previews.find(item => event.source === item.frame.contentWindow);
  if (preview && data.document === preview.document) {
    preview.offset = data.offset;
  }
});
async function api(route,data={}){const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Token':token},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw Error(result.error||'Request failed');return result.data}
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),6500)}
function fail(e){toast(e.message||String(e))}
function fields(){return Object.fromEntries([...strings.map(k=>[k,$(k).value]),...flags.map(k=>[k,$(k).checked])])}
function saveNow(){clearTimeout(saveTimer);if(!active)return saveChain;let id=active.id,data=fields();$('saveStatus').textContent='Saving…';saveChain=saveChain.catch(()=>{}).then(()=>api('save',{id,fields:data})).then(d=>{if(active?.id===id){active={...active,...d};$('saveStatus').textContent='Saved locally';}let item=catalog.drafts.find(x=>x.id===id);if(item){item.title=d.title;item.date=d.date;item.updated=d.updated;}renderLists();return d}).catch(e=>{$('saveStatus').textContent='Save failed';throw e});return saveChain}
function change(){if(!active)return;$('saveStatus').textContent='Unsaved changes';updateStats();clearTimeout(saveTimer);saveTimer=setTimeout(()=>saveNow().catch(fail),600);schedulePreview()}
function updateStats(){const t=$('body').value.trim();$('stats').textContent=`${t?t.split(/\s+/).length:0} words · ${$('body').value.length} characters`}
async function refresh(){catalog=await api('list');renderLists();$('connection').classList.toggle('connected',!!catalog.repo);$('repoLabel').textContent=catalog.repo?'Repository connected':'Not connected';$('repoLabel').title=catalog.repo||catalog.problem||'';if(!$('repoPath').value)$('repoPath').value=catalog.repo||catalog.defaultPath;}
function renderLists() {
  const query = $('search').value.toLowerCase();
  for (const [type, destination] of [['drafts', 'draftList'], ['posts', 'postList']]) {
    const drafts = type === 'drafts';
    const items = catalog[type];
    $(drafts ? 'draftCount' : 'postCount').textContent = items.length;
    const list = $(destination);
    list.replaceChildren();
    for (const item of items) {
      const searchable = [item.title, item.filename, item.date, ...(item.categories || []), ...(item.tags || [])];
      if (!searchable.join(' ').toLowerCase().includes(query)) continue;
      const row = document.createElement('div');
      row.className = 'list-row';
      const title = item.title || 'Untitled article';
      const open = document.createElement('button');
      open.classList.toggle('active', drafts ? active?.id === item.id : active?.filename === item.filename);
      open.textContent = title;
      const date = document.createElement('small');
      date.textContent = item.date + (drafts && item.filename ? ' · editing post' : '');
      open.append(date);
      open.onclick = () => openItem(drafts ? 'draft' : 'open', drafts ? {id: item.id} : {filename: item.filename});
      row.append(open);
      if (drafts) {
        const remove = document.createElement('button');
        remove.className = 'remove-draft';
        remove.textContent = '×';
        remove.title = 'Discard draft';
        remove.setAttribute('aria-label', 'Discard draft: ' + title);
        remove.onclick = () => discardDraft(item.id, remove);
        row.append(remove);
      }
      list.append(row);
    }
    if (!list.children.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = query ? 'No matching articles' : (!drafts && !catalog.repo ? 'Connect a repository' : 'No ' + type);
      list.append(empty);
    }
  }
}
function show(d){active=d;for(const k of strings)$(k).value=d[k]||'';for(const k of flags)$(k).checked=!!d[k];$('welcome').hidden=true;$('editor').hidden=false;$('kind').textContent=d.filename?'EDITING PUBLISHED POST':'LOCAL DRAFT';$('filename').textContent=d.filename||'Filename generated at publication';$('delete').hidden=!d.filename;$('saveStatus').textContent='Saved locally';$('body').setSelectionRange(0,0);if($('workspace').dataset.view==='live')liveEditor.load();updateStats();schedulePreview();renderLists()}
async function openItem(route,args={}){if(busy)return;busy=true;try{await saveNow();show(await api(route,args));await refresh()}catch(e){fail(e)}finally{busy=false}}
function safeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function visiblePreview() {
  if (!active) return null;
  if (workspace.dataset.view === 'preview') return full;
  return workspace.dataset.sidePreview === 'true' ? side : null;
}

function previewInput() {
  const body = $('body').value, title = $('title').value;
  const math = $('math').checked, mermaid = $('mermaid').checked;
  return {body, title, math, mermaid, key: JSON.stringify([body, title, math, mermaid])};
}

function updatePreviewControls() {
  const visible = visiblePreview();
  const manual = visible === side && previewUpdateMode.value === 'manual';
  $('sidePreviewControls').hidden = visible !== side;
  side.frame.hidden = visible !== side;
  full.frame.hidden = visible !== full;
  updatePreview.hidden = !manual;
  updatePreview.disabled = !!side.updating;
  const status = $('previewUpdateStatus');
  let message = '';
  if (manual) {
    if (side.updating) message = 'Updating…';
    else if (side.key === undefined) message = 'Awaiting first update';
    else if (side.key !== previewInput().key) message = 'Preview out of date';
  }
  if (status.textContent !== message) status.textContent = message;
}

async function refreshPreview(preview, input, request) {
  try {
    const rendered = await api('preview', {body: input.body});
    if (request !== preview.request) return;
    renderFrame(preview, input.title, rendered, input.math, input.mermaid);
    preview.key = input.key;
  } catch (error) {
    if (request === preview.request) fail(error);
  } finally {
    if (request === preview.request) {
      preview.updating = false;
      updatePreviewControls();
    }
  }
}

function schedulePreview() {
  clearTimeout(previewTimer);
  if (previewDraft !== active?.id) {
    previewDraft = active?.id;
    for (const preview of previews) {
      preview.request++;
      preview.document++;
      preview.key = undefined;
      preview.offset = 0;
      preview.updating = false;
      preview.frame.removeAttribute('srcdoc');
    }
  }
  updatePreviewControls();
  const preview = visiblePreview();
  if (!preview || (preview === side && previewUpdateMode.value === 'manual')) return;
  const input = previewInput(), request = ++preview.request;
  if (input.key === preview.key) return;
  previewTimer = setTimeout(() => refreshPreview(preview, input, request), 260);
}
function renderFrame(preview,title,content,math,mermaid){
  // Preview runs in an opaque-origin sandbox. External rendering libraries cannot access the editor or its credentials.
  const config=JSON.stringify({math,mermaid});
  const previewFrame = preview.frame, previewOffset = preview.offset;
  const documentId = ++preview.document;
  const scrollScript = `<script>
    window.scrollTo(0, ${previewOffset});
    window.addEventListener('scroll', () => parent.postMessage({
      type: 'studio-preview-scroll', document: ${documentId}, offset: window.scrollY
    }, ${JSON.stringify(location.origin)}), {passive: true});
  </script>`;
  previewFrame.srcdoc=`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net data:; img-src ${location.origin} https: data:; connect-src 'none'; base-uri ${location.origin}; form-action 'none';"><base href="${location.origin}/"><style>body{font:16px/1.75 Georgia,serif;color:#26333d;padding:22px 25px 50px;max-width:840px;margin:auto;overflow-wrap:break-word}h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.3;color:#18272e}h1{font-size:29px;margin:0 0 25px}h2{font-size:22px;border-bottom:1px solid #e1e5e6;padding-bottom:6px}h3{font-size:18px}a{color:#166b59}img{display:block;max-width:100%;height:auto;margin:15px auto}pre{background:#f2f5f5;padding:13px;border-radius:6px;overflow:auto;font:13px/1.6 Consolas,monospace}code{font-family:Consolas,monospace;background:#f2f5f5;font-size:.88em;padding:2px 4px}pre code{padding:0}blockquote{border-left:3px solid #80ad9d;padding:0 14px;margin-left:0;color:#566}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border:1px solid #dce3e5;padding:7px;text-align:left}th{background:#f0f5f2}.math.block{text-align:center;overflow:auto}#renderNote{font:11px system-ui;color:#a25a21}svg{max-width:100%;height:auto}</style></head><body>${title?'<h1>'+safeHtml(title)+'</h1>':''}<article>${content}</article><p id="renderNote"></p><script>const flags=${config};const note=document.getElementById('renderNote');document.querySelectorAll('a').forEach(a=>{a.target='_blank';a.rel='noopener';a.onclick=e=>e.preventDefault()});function err(s){note.textContent+=(note.textContent?' · ':'')+s}function load(src){return new Promise((ok,no)=>{let s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.append(s)})}if(flags.math){document.querySelectorAll('.math').forEach(e=>{let t=e.textContent;if(!t.startsWith('\\\\(')&&!t.startsWith('\\\\[')) e.textContent=(e.classList.contains('block')||e.classList.contains('display')?'\\\\[':'\\\\(')+t+(e.classList.contains('block')||e.classList.contains('display')?'\\\\]':'\\\\)')});window.MathJax={tex:{inlineMath:[['\\\\(','\\\\)']],displayMath:[['\\\\[','\\\\]']]},options:{skipHtmlTags:['script','noscript','style','textarea','pre','code']},startup:{typeset:true}};if(document.querySelector('.math'))load('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js').catch(()=>err('Math preview unavailable (internet connection required).'))}if(flags.mermaid){const nodes=[...document.querySelectorAll('code.language-mermaid,pre.mermaid,code.mermaid')];if(nodes.length){load('https://cdn.jsdelivr.net/npm/mermaid@10.9.3/dist/mermaid.min.js').then(async()=>{mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'neutral'});for(let i=0;i<nodes.length;i++){const n=nodes[i];try{const result=await mermaid.render('diagram'+i,n.textContent);let div=document.createElement('div');div.innerHTML=result.svg;(n.closest('pre')||n).replaceWith(div)}catch(e){err('Invalid Mermaid diagram')}}}).catch(()=>err('Diagram preview unavailable (internet connection required).'))}}</script>${scrollScript}</body></html>`;
}
function insert(before,after='',fallback=''){if($('workspace').dataset.view==='live'){liveEditor.insert(before,after,fallback);return}const el=$('body'), start=el.selectionStart,end=el.selectionEnd;const str=el.value.slice(start,end)||fallback;el.setRangeText(before+str+after,start,end,'end');el.focus();change()}

function writingSelection() {
  return workspace.dataset.view === 'live'
    ? liveEditor.selection
    : [$('body').selectionStart, $('body').selectionEnd];
}

function replaceSource(start, end, source, {followCaret = true} = {}) {
  if (workspace.dataset.view === 'live') {
    liveEditor.replace(start, end, source, undefined, undefined, {followCaret});
    return;
  }
  const body = $('body');
  const scrollTop = body.scrollTop;
  body.focus({preventScroll: true});
  body.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, source)) {
    body.setRangeText(source, start, end, 'end');
    change();
  }
  if (!followCaret) body.scrollTop = scrollTop;
}

function selectedLines(text, start, end, paragraph = false) {
  let first = start ? text.lastIndexOf('\n', start - 1) + 1 : 0;
  let last = text.indexOf('\n', end > start && text[end - 1] === '\n' ? end - 1 : end);
  if (last < 0) last = text.length;
  if (!paragraph || start !== end || !text.slice(first, last).trim()) return [first, last];
  while (first > 0) {
    const prior = first > 1 ? text.lastIndexOf('\n', first - 2) + 1 : 0;
    if (!text.slice(prior, first - 1).trim()) break;
    first = prior;
  }
  while (last < text.length) {
    const following = text.indexOf('\n', last + 1);
    const limit = following < 0 ? text.length : following;
    if (!text.slice(last + 1, limit).trim()) break;
    last = limit;
  }
  return [first, last];
}

function standaloneBlock(text, start, end, source) {
  const before = text.slice(0, start), after = text.slice(end);
  const leading = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trailing = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return leading + source + trailing;
}

function alignText(alignment) {
  const text = $('body').value, [start, end] = writingSelection();
  const blocks = text.matchAll(/^<div style="text-align: (left|center|right|justify)" markdown="1">\n[\s\S]*?^<\/div>[ \t]*$/gm);
  const current = Array.from(blocks).find(block => block.index <= start && end <= block.index + block[0].length);
  if (current) {
    const offset = current.index + '<div style="text-align: '.length;
    replaceSource(offset, offset + current[1].length, alignment);
    return;
  }
  const [first, last] = selectedLines(text, start, end, true);
  const selected = text.slice(first, last) || 'Aligned text';
  const source = '<div style="text-align: ' + alignment + '" markdown="1">\n\n' + selected + '\n\n</div>';
  replaceSource(first, last, standaloneBlock(text, first, last, source));
}

function imageAtSelection() {
  if (workspace.dataset.view === 'live') {
    const selected = liveEditor.imageSelection();
    if (selected) return selected;
  }
  const text = $('body').value, [start, end] = writingSelection();
  const [first, last] = selectedLines(text, start, end);
  const images = Array.from(text.matchAll(mediaPattern))
    .filter(match => match.groups.image)
    .map(match => ({source: match[0], start: match.index, end: match.index + match[0].length}));
  const within = images.filter(image => image.start <= end && image.end >= start);
  if (within.length === 1) return within[0];
  const onLine = images.filter(image => image.start < last && image.end > first);
  if (!within.length && onLine.length === 1) return onLine[0];
  if (start === end && !onLine.length) {
    return images.findLast(image => image.end < start && /^\n{1,2}$/.test(text.slice(image.end, start)));
  }
  return null;
}

function selectImageMessage() {
  toast('Click an image in Live Edit or place the caret on its Markdown line.');
}

let formatAction;
function openFormatDialog(title, textLabel, value, action, link = false) {
  formatAction = action;
  $('formatTitle').textContent = title;
  $('formatTextLabel').textContent = textLabel;
  $('formatText').value = value;
  $('formatUrlField').hidden = !link;
  $('formatUrl').value = '';
  $('formatError').hidden = true;
  $('formatDialog').showModal();
  (link && value ? $('formatUrl') : $('formatText')).focus({preventScroll: true});
}

function applyFormatSource(start, end, source, options) {
  $('formatDialog').close();
  replaceSource(start, end, source, options);
}

function linkUrl(value) {
  const url = value.trim();
  if (!url || /[\x00-\x1f\x7f]/.test(url)) throw Error('Enter a URL or a relative link.');
  const protocol = new URL(url, location.href).protocol;
  if (!['http:', 'https:', 'mailto:', 'tel:'].includes(protocol)) throw Error('Use a web address, email, phone number, or relative link.');
  return url.replace(/[<>\s\\]/g, character => encodeURIComponent(character));
}

function captionedImageSource(text, image) {
  const source = parseLiveImage(image.source).outerHTML;
  const before = text.slice(0, image.start), after = text.slice(image.end);
  const htmlLink = before.match(/<a\b(?:[^"'<>]|"[^"]*"|'[^']*')*>[ \t]*$/i);
  const htmlClose = after.match(/^[ \t]*<\/a\s*>/i);
  if (htmlLink && htmlClose) {
    return {start: htmlLink.index, end: image.end + htmlClose[0].length, source: htmlLink[0] + source + htmlClose[0]};
  }
  const markdownLink = after.match(/^\]\(\s*(<[^>\n]+>|(?:[^\s()\\]|\([^()\n]*\))+)(?:[ \t]+(["'])(.*?)\2)?\s*\)/);
  if (before.endsWith('[') && markdownLink) {
    const href = safeHtml(linkUrl(markdownLink[1].replace(/^<|>$/g, '')));
    const title = markdownLink[3] ? ' title="' + safeHtml(markdownLink[3]) + '"' : '';
    return {start: image.start - 1, end: image.end + markdownLink[0].length,
      source: '<a href="' + href + '"' + title + '>' + source + '</a>'};
  }
  const picture = Array.from(text.matchAll(/<picture\b[^>]*>[\s\S]*?<\/picture\s*>/gi))
    .find(match => match.index <= image.start && image.end <= match.index + match[0].length);
  if (picture) return {start: picture.index, end: picture.index + picture[0].length, source: picture[0]};
  return {...image, source};
}

function openImageCaption(image) {
  if (!image) return selectImageMessage();
  const text = $('body').value, draft = active.id;
  const figure = Array.from(text.matchAll(/<figure\b(?:[^"'<>]|"[^"]*"|'[^']*')*>[\s\S]*?<\/figure\s*>/gi))
    .find(match => match.index <= image.start && image.end <= match.index + match[0].length);
  const caption = figure?.[0].match(/(<figcaption\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/figcaption\s*>/i);
  const template = document.createElement('template');
  if (caption) template.innerHTML = caption[2];
  const originalCaption = template.content.textContent;
  openFormatDialog(caption ? 'Edit caption' : 'Add caption', 'Caption text', originalCaption, async value => {
    const action = formatAction;
    if (!value.trim()) throw Error('Enter a caption.');
    if (caption && value === originalCaption) return;
    let start, end, source;
    if (caption) {
      start = figure.index + caption.index + caption[1].length;
      end = start + caption[2].length;
      source = safeHtml(value);
    } else if (figure) {
      start = end = figure.index + figure[0].lastIndexOf('</');
      source = '\n<figcaption align="center">' + safeHtml(value) + '</figcaption>\n';
    } else {
      const media = captionedImageSource(text, image);
      ({start, end} = media);
      const markup = '<figure>\n' + media.source + '\n<figcaption align="center">' + safeHtml(value) + '</figcaption>\n</figure>';
      source = standaloneBlock(text, start, end, markup);
    }
    if (workspace.dataset.view === 'live') {
      const updated = text.slice(0, start) + source + text.slice(end);
      const blocks = await api('live-blocks', {body: updated});
      if (!$('formatDialog').open || formatAction !== action || active?.id !== draft || $('body').value !== text) return;
      liveEditor.setBlocks(updated, blocks);
    }
    applyFormatSource(start, end, source, {followCaret: false});
  });
}

$('quoteText').onclick = () => {
  const text = $('body').value, [start, end] = selectedLines(text, ...writingSelection());
  const quote = text.slice(start, end).split('\n').map(line => '> ' + line).join('\n');
  replaceSource(start, end, quote);
};
$('insertLink').onclick = () => {
  const text = $('body').value, [start, end] = writingSelection();
  openFormatDialog('Insert link', 'Link text', text.slice(start, end).trim().replace(/\s+/g, ' '), (label, url) => {
    const destination = linkUrl(url);
    const escapedLabel = (label.trim() || url.trim()).replace(/[\\[\]]/g, '\\$&');
    const target = /[()]/.test(destination) ? '<' + destination + '>' : destination;
    applyFormatSource(start, end, '[' + escapedLabel + '](' + target + ')');
  }, true);
};
$('captionImage').onclick = () => openImageCaption(imageAtSelection());
$('alignContent').onchange = event => {
  const [type, alignment] = event.target.value.split('-');
  event.target.value = '';
  if (type === 'text') alignText(alignment);
  if (type === 'image') {
    const image = imageAtSelection();
    if (!image) return selectImageMessage();
    replaceSource(image.start, image.end, alignedImageSource(image.source, alignment), {followCaret: false});
  }
};
$('cancelFormat').onclick = () => $('formatDialog').close();
$('formatForm').onsubmit = async event => {
  event.preventDefault();
  const apply = $('formatForm').querySelector('button[type=submit]');
  if (apply.disabled) return;
  const action = formatAction;
  apply.disabled = true;
  $('formatError').hidden = true;
  try {
    await action($('formatText').value, $('formatUrl').value);
    if (formatAction === action) $('formatDialog').close();
  } catch (error) {
    if (formatAction === action) {
      $('formatError').textContent = error.message;
      $('formatError').hidden = false;
    }
  } finally {
    apply.disabled = false;
  }
};
async function uploadImages(files){if(!active||!files.length)return;const id=active.id;try{await saveNow();for(const file of files){if(active?.id!==id)break;let data=await new Promise((resolve,reject)=>{let reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)});let a=await api('image',{id,name:file.name,data});if(active?.id!==id)break;insert(`\n![${file.name.replace(/[\[\]]/g,'')}](/${a.path})\n`,'','')}await saveNow();toast('Image added to the local draft.')}catch(e){fail(e)}}
async function withBusy(button,fn,output){if(busy)return;busy=true;button.disabled=true;try{if(output)output.textContent='Working…';await fn()}catch(e){if(output)output.textContent=e.message;else fail(e)}finally{busy=false;button.disabled=false}}
function showRepo(){ $('repoMessage').textContent='';$('repoPath').value=catalog.repo||$('repoPath').value||catalog.defaultPath;$('repoDialog').showModal() }
$('settings').onclick=showRepo;$('connectWelcome').onclick=showRepo;
$('connect').onclick=()=>withBusy($('connect'),async()=>{await api('connect',{path:$('repoPath').value});await refresh();$('repoDialog').close();toast('Local repository connected.')},$('repoMessage'));
$('clone').onclick=()=>withBusy($('clone'),async()=>{await api('clone',{path:$('repoPath').value});await refresh();$('repoDialog').close();toast('Repository cloned and connected.')},$('repoMessage'));
$('sync').onclick=()=>withBusy($('sync'),async()=>{await api('sync');await refresh();$('repoMessage').textContent='Repository synced.'},$('repoMessage'));
$('push').onclick=()=>{if(confirm('Push all existing local master commits to your GitHub repository?'))withBusy($('push'),async()=>{$('repoMessage').textContent=(await api('push')).message;await refresh()},$('repoMessage'))};
$('new').onclick=$('start').onclick=()=>openItem('new');$('search').oninput=renderLists;
$('import').onclick=()=>$('importFile').click();$('importFile').onchange=async()=>{let f=$('importFile').files[0];if(f)await openItem('import',{text:await f.text(),name:f.name});$('importFile').value=''};
for(const key of strings)$(key).addEventListener('input',change);
for(const key of flags)$(key).addEventListener('change',()=>{change();liveEditor.scheduleRender()});
$('save').onclick=()=>saveNow().catch(fail);$('image').onclick=()=>$('imageFile').click();$('imageFile').onchange=()=>{uploadImages([...$('imageFile').files]);$('imageFile').value=''};
for (const editor of [$('body'), $('liveBody')]) {
  editor.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()});
  editor.addEventListener('drop',e=>{
    if(!e.dataTransfer.files.length)return;
    e.preventDefault();
    if(editor === $('liveBody')){
      const range = document.caretRangeFromPoint(e.clientX,e.clientY);
      if(range && editor.contains(range.startContainer)){
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        liveEditor.saveSelection();
      }
    }
    uploadImages([...e.dataTransfer.files]);
  });
  editor.addEventListener('paste',e=>{
    const files=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));
    if(files.length){e.preventDefault();uploadImages(files)}
  });
}
$('body').addEventListener('keydown', event => {
  const body = $('body');
  editorTab(event, body.value, body.selectionStart, body.selectionEnd, (start, end, text, nextStart, nextEnd) => {
    body.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, text)) {
      body.setRangeText(text, start, end);
      change();
    }
    body.setSelectionRange(nextStart, nextEnd);
  });
});
const snippets={bold:['**','**','bold'],italic:['*','*','italic'],heading:['\n## ','\n','Heading'],code:['\n```cpp\n','\n```\n','// code'],math:['\n\n$$\n','\n$$\n\n','\\pi_1(X,x_0)'],diagram:['\n```mermaid\n','\n```\n','graph TD\n  A --> B']};
document.querySelectorAll('[data-insert]').forEach(button=>button.onclick=()=>insert(...snippets[button.dataset.insert]));
const modeButtons = [...document.querySelectorAll('.view-toggle button')];
previewUpdateMode.onchange = () => {
  side.request++;
  side.updating = false;
  try { sessionStorage.setItem(previewModeKey, previewUpdateMode.value); } catch {}
  schedulePreview();
};
updatePreview.onclick = () => {
  if (visiblePreview() !== side || previewUpdateMode.value !== 'manual' || side.updating) return;
  side.updating = true;
  updatePreviewControls();
  refreshPreview(side, previewInput(), ++side.request);
};
sidePreview.onclick = () => {
  const enabled = workspace.dataset.sidePreview !== 'true';
  workspace.dataset.sidePreview = String(enabled);
  sidePreview.classList.toggle('selected', enabled);
  sidePreview.setAttribute('aria-pressed', String(enabled));
  schedulePreview();
};
for (const button of modeButtons) {
  button.onclick = () => {
    const previous = workspace.dataset.view;
    const next = button.dataset.view;
    if (previous === next) return;
    const raw = $('body');
    if (previous === 'live') raw.setSelectionRange(...liveEditor.selection);
    workspace.dataset.view = next;
    sidePreview.hidden = next === 'preview';
    for (const option of modeButtons) {
      option.classList.toggle('selected', option === button);
      option.setAttribute('aria-pressed', String(option === button));
    }
    for (const tool of $('formatTools').querySelectorAll('button, select')) tool.disabled = next === 'preview';
    if (next === 'live') liveEditor.load(raw.selectionEnd);
    schedulePreview();
  };
}
async function plan(){await saveNow();return api('plan',{id:active.id})}
$('publish').onclick=()=>withBusy($('publish'),async()=>{if(!catalog.repo){showRepo();return}review=await plan();$('reviewPaths').replaceChildren(...review.paths.map(p=>{let li=document.createElement('li');li.textContent=p;return li}));$('reviewContent').textContent=review.content;$('publishMessage').textContent='';$('confirmPublish').disabled=false;$('reviewDialog').showModal()});
$('cancelReview').onclick=()=>$('reviewDialog').close();$('confirmPublish').onclick=()=>withBusy($('confirmPublish'),async()=>{const result=await api('publish',{id:active.id,digest:review.digest});$('publishMessage').textContent=result.message;if(result.draft)show(result.draft);await refresh();toast(result.message);if(result.status==='pushed'||result.status==='unchanged')$('reviewDialog').close()},$('publishMessage'));
$('delete').onclick=()=>{if(confirm('Delete this published post from GitHub? Its image files will be kept.'))withBusy($('delete'),async()=>{await saveNow();let r=await api('delete',{id:active.id});toast(r.message);await refresh();$('editor').hidden=true;$('welcome').hidden=false;active=null})};
function discardDraft(id, button) {
  if (!confirm('Discard this local draft and its local image copies? Published files will be kept.')) return;
  return withBusy(button, async () => {
    const isActive = active?.id === id;
    if (isActive) await saveNow();
    await api('discard', {id});
    if (isActive) {
      active = null;
      $('editor').hidden = true;
      $('welcome').hidden = false;
    }
    await refresh();
    toast('Local draft discarded.');
  });
}
$('discard').onclick=()=>discardDraft(active.id, $('discard'));
$('download').onclick=()=>withBusy($('download'),async()=>{const p=await plan(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([p.content],{type:'text/markdown'}));a.download=p.filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Markdown exported. Attached images are stored in the draft folder.')});
window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='s'&&active){e.preventDefault();saveNow().catch(fail)}});window.addEventListener('beforeunload',e=>{if(active&&$('saveStatus').textContent!=='Saved locally'){e.preventDefault();e.returnValue=''}});
refresh().catch(fail);
