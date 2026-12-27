'use strict';

// Match fences before inline media so code containing image or math syntax stays code.
const mediaPattern = new RegExp([
  /\\[\\!$<]/,
  /^(?<fenceOpen>(?<fenceIndent> {0,3})(?<fenceChar>[\x60~])(?<fenceTail>(?:\k<fenceChar>){2,})(?<fenceInfo>[^\n]*)\n)(?<fenceCode>[\s\S]*?)(?:^ {0,3}\k<fenceChar>\k<fenceTail>(?:\k<fenceChar>)*[ \t]*$|(?![\s\S]))/,
  /(?<ticks>\x60+)[^\n]*?\k<ticks>(?!\x60)/,
  /(?<image>!\[(?:\\.|[^\]\\\n])*\]\(\s*(?:<[^>\n]+>|(?:\\.|[^\s()\\]|\([^()\n]*\))+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)(?:[ \t]*\{:[^\n}]*\})?|<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)/,
  /(?<math>\$\$(?:\\.|[^$]|\$(?!\$))+?\$\$|(?<!\$)\$(?![\s$])(?:\\.|[^$\n])+?(?<!\s)\$(?![\d$]))/,
].map(pattern => pattern.source).join('|'), 'gim');
const imagePattern = /^!\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>]+>|(?:\\.|[^\s()\\]|\([^()]*\))+)(?:[ \t]+(["'])(.*?)\3)?\s*\)(?:[ \t]*(\{:[^\n}]*\}))?$/;
const imageSize = /^(?:\d+(?:\.\d+)?)(?:px|%|rem|em|vw|vh)?$/i;

function editorTab(event, text, start, end, replace) {
  if (event.key === 'Escape') {
    event.currentTarget.dataset.releaseTab = 'true';
    return;
  }
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
    delete event.currentTarget.dataset.releaseTab;
    return;
  }
  if (event.currentTarget.dataset.releaseTab) {
    delete event.currentTarget.dataset.releaseTab;
    return;
  }
  event.preventDefault();
  const line = start ? text.lastIndexOf('\n', start - 1) + 1 : 0;
  if (!event.shiftKey && !text.slice(start, end).includes('\n')) {
    replace(start, end, '\t', start + 1, start + 1);
    return;
  }
  const endLine = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const next = text.indexOf('\n', endLine);
  const last = next < 0 ? text.length : next;
  let startShift = 0;
  let endShift = 0;
  let position = line;
  const block = text.slice(line, last).split('\n').map(value => {
    const removing = event.shiftKey ? (value.match(/^(?:\t| {1,4})/)?.[0].length || 0) : 0;
    const delta = event.shiftKey ? -removing : 1;
    if (position <= start) startShift += event.shiftKey ? -Math.min(removing, start - position) : delta;
    if (position <= end) endShift += event.shiftKey ? -Math.min(removing, end - position) : delta;
    position += value.length + 1;
    return event.shiftKey ? value.slice(removing) : '\t' + value;
  }).join('\n');
  replace(line, last, block, start + startShift, end + endShift);
}

class EquationRenderer {
  constructor(frame) {
    this.frame = frame;
    this.cache = new Map();
    this.jobs = new Map();
    this.nextId = 0;
    window.addEventListener('message', event => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.ready) {
        this.ready = true;
        for (const job of this.jobs.values()) this.send(job);
      }
      const job = this.jobs.get(event.data?.id);
      if (job) {
        this.jobs.delete(job.id);
        job.resolve(event.data.svg || '');
      }
    });
  }

  send(job) {
    this.frame.contentWindow.postMessage({id: job.id, tex: job.tex, display: job.display}, '*');
  }

  render(source) {
    if (!this.frame.srcdoc) {
      this.frame.srcdoc = '<!doctype html><meta charset="utf-8">' +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' https://cdn.jsdelivr.net">' +
        '<script>window.MathJax={startup:{typeset:false},svg:{fontCache:"none"}};' +
        'function ready(){parent.postMessage({ready:true},"*")}' +
        'addEventListener("message",async event=>{if(event.source!==parent)return;' +
        'const {id,tex,display}=event.data;let svg="";try{await MathJax.startup.promise;' +
        'const node=await MathJax.tex2svgPromise(tex,{display});' +
        'if(!node.querySelector("[data-mjx-error]")) svg=new XMLSerializer().serializeToString(node.querySelector("svg"));}catch{}' +
        'parent.postMessage({id,svg},"*")});</script>' +
        '<script src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js" onload="ready()" onerror="ready()"></script>';
    }
    if (!this.cache.has(source)) {
      if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(source, new Promise(resolve => {
        const display = source.startsWith('$$');
        const delimiter = display ? 2 : 1;
        const job = {id: ++this.nextId, tex: source.slice(delimiter, -delimiter), display, resolve};
        this.jobs.set(job.id, job);
        if (this.ready) this.send(job);
      }));
    }
    return this.cache.get(source);
  }
}

function parseLiveImage(source) {
  const template = document.createElement('template');
  if (source.startsWith('<')) {
    template.innerHTML = source;
    return template.content.firstElementChild;
  }
  const match = source.match(imagePattern);
  if (!match) return null;
  const image = document.createElement('img');
  image.setAttribute('alt', match[1].replace(/\\(.)/g, '$1'));
  image.setAttribute('src', match[2].replace(/^<|>$/g, '').replace(/\\(.)/g, '$1'));
  if (match[4]) image.setAttribute('title', match[4]);
  const width = match[5]?.match(/\bwidth\s*=\s*["']?([\d.]+(?:px|%)?)/i)?.[1];
  if (width) image.style.width = /^\d+$/.test(width) ? width + 'px' : width;
  const shorthandClasses = [...(match[5] || '').matchAll(/\s\.([\w-]+)/g)].map(item => item[1]);
  const classAttribute = match[5]?.match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1];
  if (classAttribute || shorthandClasses.length) {
    image.className = [classAttribute, ...shorthandClasses].filter(Boolean).join(' ');
  }
  return image;
}

function alignedImageSource(source, alignment) {
  const image = parseLiveImage(source);
  if (!image) return source;
  image.style.display = 'block';
  image.style.marginLeft = alignment === 'left' ? '0' : 'auto';
  image.style.marginRight = alignment === 'right' ? '0' : 'auto';
  return image.outerHTML;
}

class LiveEditor {
  constructor(element, body, mathFrame, onChange, highlightCode, renderMarkdown, onCaption) {
    this.element = element;
    this.body = body;
    this.onChange = onChange;
    this.highlightCode = highlightCode;
    this.renderMarkdown = renderMarkdown;
    this.onCaption = onCaption;
    this.highlights = new Map();
    this.nestedMedia = new WeakMap();
    this.blocks = [];
    this.parsedText = '';
    this.equations = new EquationRenderer(mathFrame);
    this.selection = [0, 0];
    this.undo = [];
    this.redo = [];
    element.addEventListener('input', event => {
      const placeholder = element.childNodes.length === 1 && element.firstChild.nodeName === 'BR';
      const text = placeholder ? '' : this.read(element);
      if (body.value !== text) {
        const group = event.inputType === 'insertText' && !event.isComposing;
        this.record(group);
        body.value = text;
        this.onChange();
      }
      this.saveSelection();
      if (!event.isComposing) this.scheduleRender();
    });
    element.addEventListener('compositionstart', () => { this.composing = true; });
    element.addEventListener('compositionend', () => {
      this.composing = false;
      this.scheduleRender();
    });
    document.addEventListener('selectionchange', () => {
      if (document.activeElement === element) this.requestSelectionRender();
    });
    element.addEventListener('focusout', () => this.requestSelectionRender());
    element.addEventListener('pointerdown', event => {
      if (event.isPrimary && event.button === 0) this.selectionPointer = event.pointerId;
      const image = event.target.closest('.live-image');
      this.selectedImage?.classList.remove('selected');
      this.selectedImage = image;
      image?.classList.add('selected');
    });
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, event => {
        if (event.pointerId !== this.selectionPointer) return;
        this.selectionPointer = undefined;
        this.requestSelectionRender();
      }, true);
    }
    window.addEventListener('blur', () => {
      this.selectionPointer = undefined;
      this.requestSelectionRender();
    });
    element.addEventListener('beforeinput', event => {
      this.saveSelection();
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        this.restoreHistory(event.inputType === 'historyRedo');
      } else if (['insertParagraph', 'insertLineBreak'].includes(event.inputType)) {
        event.preventDefault();
        this.replace(...this.selection, '\n');
      }
    });
    element.addEventListener('keydown', event => {
      this.saveSelection();
      if (event.isComposing || event.target !== element) return;
      this.selectedImage?.classList.remove('selected');
      this.selectedImage = null;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(key)) {
        event.preventDefault();
        this.restoreHistory(key === 'y' || event.shiftKey);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        this.replace(...this.selection, '\n');
        return;
      }
      editorTab(event, body.value, ...this.selection, (...args) => this.replace(...args));
    });
    element.addEventListener('paste', event => {
      if (event.clipboardData.files.length) return;
      event.preventDefault();
      this.saveSelection();
      const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      if (text) this.replace(...this.selection, text);
    });
    for (const action of ['copy', 'cut']) {
      element.addEventListener(action, event => {
        this.saveSelection();
        const [start, end] = this.selection;
        if (start === end) return;
        event.preventDefault();
        event.clipboardData.setData('text/plain', body.value.slice(start, end));
        if (action === 'cut') this.replace(start, end, '');
      });
    }
    const sourceForm = document.getElementById('sourceForm');
    const sourceDialog = document.getElementById('sourceDialog');
    const applySource = sourceForm.querySelector('button[type=submit]');
    sourceForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (applySource.disabled || !this.sourceEdit) return;
      const edit = this.sourceEdit;
      const {widget, range} = edit;
      if (!widget.isConnected) return;
      let source = document.getElementById('widgetSource').value;
      if (range) {
        const [start, end] = range;
        source = widget.dataset.source.slice(0, start) + source + widget.dataset.source.slice(end);
      }
      if (widget.closest('.live-figure')) {
        // Render the updated figure before swapping it into the editor.
        const oldText = this.body.value;
        const start = this.widgetOffset(widget);
        const nextText = oldText.slice(0, start) + source + oldText.slice(start + widget.dataset.source.length);
        let blocks;
        applySource.disabled = true;
        try {
          blocks = await this.renderMarkdown(nextText);
        } catch {
          // The draft can still be edited while the preview recovers.
        } finally {
          applySource.disabled = false;
        }
        if (!sourceDialog.open || this.sourceEdit !== edit || this.body.value !== oldText || !widget.isConnected) return;
        if (blocks) this.setBlocks(nextText, blocks);
      }
      const scrollTop = this.element.scrollTop;
      sourceDialog.close();
      this.replaceWidget(widget, source);
      this.element.scrollTop = scrollTop;
    });
    document.getElementById('cancelSource').onclick = () => sourceDialog.close();
  }

  read(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.dataset?.source !== undefined) return node.dataset.source;
    if (node.nodeName === 'BR') return node.dataset.editorTail ? '' : '\n';
    return Array.from(node.childNodes, child => this.read(child)).join('');
  }

  saveSelection() {
    const selection = window.getSelection();
    if (!selection.rangeCount || !this.element.contains(selection.anchorNode) ||
        !this.element.contains(selection.focusNode)) return;
    const range = selection.getRangeAt(0);
    const before = document.createRange();
    before.setStart(this.element, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const start = this.read(before.cloneContents()).length;
    this.selection = [start, start + this.read(range.cloneContents()).length];
  }

  setSelection(start, end = start) {
    const locate = offset => {
      for (const [i, node] of Array.from(this.element.childNodes).entries()) {
        const length = this.read(node).length;
        if (offset <= length) {
          if (node.nodeType === Node.TEXT_NODE) return [node, offset];
          return [this.element, i + Number(offset > 0)];
        }
        offset -= length;
      }
      return [this.element, this.element.childNodes.length];
    };
    const range = document.createRange();
    range.setStart(...locate(start));
    range.setEnd(...locate(end));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  caretRect() {
    const selection = window.getSelection();
    if (document.activeElement !== this.element || !selection.rangeCount ||
        !selection.isCollapsed || !this.element.contains(selection.focusNode)) return null;
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.height) return rect;
    const tail = this.element.lastChild;
    if (tail?.dataset?.editorTail && this.selection[0] === this.body.value.length) {
      return tail.getBoundingClientRect();
    }
    const node = selection.focusNode, offset = selection.focusOffset;
    if (node.nodeType === Node.TEXT_NODE && offset < node.length) {
      const next = range.cloneRange();
      next.setEnd(node, offset + 1);
      return next.getBoundingClientRect();
    }
    return null;
  }

  keepCaretVisible() {
    const caret = this.caretRect();
    if (!caret?.height) return;
    const viewport = this.element.getBoundingClientRect();
    const top = viewport.top + this.element.clientTop;
    const bottom = top + this.element.clientHeight;
    if (caret.bottom > bottom - 4) this.element.scrollTop += caret.bottom - bottom + 4;
    else if (caret.top < top + 4) this.element.scrollTop += caret.top - top - 4;
  }

  requestSelectionRender() {
    if (this.selectionFrame !== undefined) return;
    this.selectionFrame = requestAnimationFrame(() => {
      this.selectionFrame = undefined;
      if (this.composing || this.selectionPointer !== undefined || !this.element.getClientRects().length) return;
      const focused = document.activeElement === this.element;
      if (focused) {
        this.saveSelection();
        if (this.selection[0] !== this.selection[1]) return;
      }
      this.render(focused);
    });
  }

  scheduleRender() {
    this.requestSelectionRender();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.composing && this.element.getClientRects().length) this.updateBlocks();
    }, 180);
  }

  load(position = 0) {
    this.selection = [position, position];
    this.undo.length = this.redo.length = 0;
    this.lastInput = 0;
    this.render(false, true);
    this.updateBlocks();
  }

  async updateBlocks() {
    const text = this.body.value;
    if (text === this.pendingText || text === this.parsedText) return;
    this.pendingText = text;
    try {
      const blocks = await this.renderMarkdown(text);
      if (this.body.value !== text || this.pendingText !== text) return;
      this.setBlocks(text, blocks);
      this.requestSelectionRender();
    } catch {
      // Keep editing available if the local Markdown renderer cannot respond.
    } finally {
      if (this.pendingText === text) this.pendingText = undefined;
    }
  }

  setBlocks(text, blocks) {
    const offsets = [0];
    for (const match of text.matchAll(/\n/g)) offsets.push(match.index + 1);
    this.blocks = blocks.map(({lines, html, figure}) => {
      const start = offsets[lines[0]];
      const source = text.slice(start, offsets[lines[1]] ?? text.length).replace(/\n+$/, '');
      return {type: 'markdown', start, source, html, figure};
    }).filter(block => block.source);
    this.parsedText = text;
  }

  currentBlocks(text) {
    if (text === this.parsedText) return this.blocks;
    // Retain untouched widgets while the parser works on the edited region.
    let prefix = 0;
    const limit = Math.min(text.length, this.parsedText.length);
    while (prefix < limit && text[prefix] === this.parsedText[prefix]) prefix++;
    let suffix = 0;
    while (suffix < limit - prefix && text.at(-suffix - 1) === this.parsedText.at(-suffix - 1)) suffix++;
    const shift = text.length - this.parsedText.length;
    return this.blocks.flatMap(block => {
      const end = block.start + block.source.length;
      if (end < prefix) return [block];
      if (block.start > this.parsedText.length - suffix) return [{...block, start: block.start + shift}];
      return [];
    });
  }

  snapshot() {
    return {text: this.body.value, selection: [...this.selection]};
  }

  record(group = false) {
    const now = Date.now();
    if (!group || now - this.lastInput > 650) {
      this.undo.push(this.snapshot());
      if (this.undo.length > 50) this.undo.shift();
    }
    this.lastInput = group ? now : 0;
    this.redo.length = 0;
  }

  restoreHistory(redo) {
    const from = redo ? this.redo : this.undo;
    const to = redo ? this.undo : this.redo;
    if (!from.length) return;
    to.push(this.snapshot());
    const state = from.pop();
    this.body.value = state.text;
    this.selection = state.selection;
    this.lastInput = 0;
    this.render(true, true);
    this.keepCaretVisible();
    this.scheduleRender();
    this.onChange();
  }

  render(focused, force = false) {
    const text = this.body.value;
    const needsTail = text.endsWith('\n');
    const mathEnabled = document.getElementById('math').checked;
    const markdown = this.currentBlocks(text).filter(block => block.figure || !focused || !this.selection.some(
      point => point >= block.start && point <= block.start + block.source.length));
    const widgets = [...markdown];
    let blockIndex = 0;
    for (const match of text.matchAll(mediaPattern)) {
      const source = match[0];
      const groups = match.groups;
      const type = groups.fenceOpen ? 'code' : groups.image ? 'image' : groups.math && mathEnabled ? 'math' : null;
      const editing = focused && this.selection.some(point => point > match.index && point < match.index + source.length);
      if (!type || editing) continue;
      while (blockIndex < markdown.length && markdown[blockIndex].start + markdown[blockIndex].source.length <= match.index) {
        blockIndex++;
      }
      if (blockIndex < markdown.length && markdown[blockIndex].start < match.index + source.length) continue;
      widgets.push({type, source, groups, start: match.index});
    }
    widgets.sort((a, b) => a.start - b.start);
    const parts = [];
    let start = 0;
    for (const widget of widgets) {
      if (widget.start > start) parts.push(text.slice(start, widget.start));
      widget.key = JSON.stringify([widget.type, widget.source, widget.html, widget.figure, widget.type === 'markdown' && mathEnabled]);
      parts.push(widget);
      start = widget.start + widget.source.length;
    }
    if (start < text.length) parts.push(text.slice(start));
    let offset = 0;
    const widgetSources = parts.flatMap(part => {
      const position = offset;
      offset += (typeof part === 'string' ? part : part.source).length;
      return typeof part === 'string' ? [] : [[position, part.key]];
    });
    offset = 0;
    const currentSources = Array.from(this.element.childNodes).flatMap(node => {
      const position = offset;
      offset += this.read(node).length;
      return node.renderKey === undefined ? [] : [[position, node.renderKey]];
    });
    const hasTail = !!this.element.lastChild?.dataset?.editorTail;
    if (!force && hasTail === needsTail && this.read(this.element) === text &&
        JSON.stringify(widgetSources) === JSON.stringify(currentSources)) return;
    const reusable = new Map();
    for (const widget of this.element.children) {
      if (!widget.renderKey) continue;
      const items = reusable.get(widget.renderKey) || [];
      items.push(widget);
      reusable.set(widget.renderKey, items);
    }
    const scrollTop = this.element.scrollTop;
    const caret = focused && !force ? this.caretRect() : null;
    const viewport = this.element.getBoundingClientRect();
    const caretWasVisible = caret?.height && caret.top >= viewport.top && caret.bottom <= viewport.bottom;
    const nodes = parts.map(part => typeof part === 'string' ? document.createTextNode(part) :
      (reusable.get(part.key)?.shift() || this.widget(part)));
    if (needsTail) {
      // Give the blank last line a layout box without adding to the saved Markdown.
      const tail = document.createElement('br');
      tail.dataset.editorTail = 'true';
      nodes.push(tail);
    }
    this.element.replaceChildren(...nodes);
    if (focused) this.setSelection(...this.selection);
    this.element.scrollTop = scrollTop;
    if (caretWasVisible) this.keepCaretVisible();
  }

  replace(start, end, text, nextStart = start + text.length, nextEnd = nextStart, {followCaret = true} = {}) {
    this.record();
    this.body.setRangeText(text, start, end, 'end');
    this.selection = [nextStart, nextEnd];
    this.element.focus({preventScroll: true});
    this.render(true, true);
    if (followCaret) this.keepCaretVisible();
    this.scheduleRender();
    this.onChange();
  }

  insert(before, after, fallback) {
    const [start, end] = this.selection;
    this.replace(start, end, before + (this.body.value.slice(start, end) || fallback) + after);
  }

  widgetOffset(widget) {
    const nested = this.nestedMedia.get(widget);
    if (nested) return this.widgetOffset(nested.block) + nested.offset;
    const range = document.createRange();
    range.setStart(this.element, 0);
    range.setEndBefore(widget);
    return this.read(range.cloneContents()).length;
  }

  imageSelection(widget = this.selectedImage) {
    if (!widget?.isConnected) return null;
    const start = this.widgetOffset(widget);
    return {start, end: start + widget.dataset.source.length, source: widget.dataset.source};
  }

  replaceWidget(widget, source) {
    if (!widget?.isConnected) return;
    const start = this.widgetOffset(widget);
    this.replace(start, start + widget.dataset.source.length, source, undefined, undefined, {followCaret: false});
    if (widget.classList.contains('live-figure') || this.nestedMedia.get(widget)?.block.classList.contains('live-figure')) {
      this.updateBlocks();
    }
  }

  editSource(widget, type, range = null) {
    this.sourceEdit = {widget, range};
    document.getElementById('sourceTitle').textContent = 'Edit ' + type;
    document.getElementById('sourceLabel').textContent = range ? 'Caption text or HTML' : 'Markdown or HTML source';
    document.getElementById('widgetSource').value = range ? widget.dataset.source.slice(...range) : widget.dataset.source;
    document.getElementById('sourceDialog').showModal();
  }

  codeBlock(widget, groups) {
    const language = groups.fenceInfo.trim().split(/\s+/, 1)[0];
    const indent = new RegExp('^ {0,' + groups.fenceIndent.length + '}', 'gm');
    const code = groups.fenceCode.replace(indent, '');
    const header = document.createElement('div');
    header.className = 'live-code-header';
    const label = document.createElement('span');
    label.textContent = language || 'Code';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Edit code';
    edit.onclick = () => {
      const inside = Math.min(groups.fenceOpen.length, widget.dataset.source.length - 1);
      const start = this.widgetOffset(widget) + inside;
      this.element.focus({preventScroll: true});
      this.selection = [start, start];
      this.render(true, true);
    };
    header.append(label, edit);
    const pre = document.createElement('pre');
    const output = document.createElement('code');
    output.textContent = code;
    pre.append(output);
    widget.append(header, pre);
    if (!language || !code || language.toLowerCase() === 'mermaid') return;
    const key = widget.dataset.source;
    if (!this.highlights.has(key)) {
      if (this.highlights.size >= 100) this.highlights.delete(this.highlights.keys().next().value);
      this.highlights.set(key, this.highlightCode(code, language).catch(() => ''));
    }
    // The highlighter emits escaped code and styled spans. Markdown HTML is rendered elsewhere.
    this.highlights.get(key).then(highlighted => {
      if (highlighted) output.innerHTML = highlighted;
    });
  }

  markdownBlock(widget, source, html, figure) {
    // Only the local, restricted Markdown renderer supplies this HTML.
    widget.innerHTML = html;
    const media = [...source.matchAll(mediaPattern)].filter(match => match.groups.image || match.groups.math);
    for (const target of widget.querySelectorAll('img, .math')) {
      if (target.closest('picture')) continue;
      const isImage = target.tagName === 'IMG';
      const mathEnabled = document.getElementById('math').checked;
      const index = media.findIndex(match => {
        if (isImage && match.groups.image) {
          const path = parseLiveImage(match[0])?.getAttribute('src');
          try {
            return path && new URL(path, location.href).href === target.src;
          } catch {
            return false;
          }
        }
        if (!isImage && match.groups.math) {
          const delimiter = match[0].startsWith('$$') ? 2 : 1;
          return match[0].slice(delimiter, -delimiter).trim() === target.textContent.trim();
        }
        return false;
      });
      if (index < 0 || (!isImage && !mathEnabled)) continue;
      const [match] = media.splice(index, 1);
      const replacement = this.widget({type: isImage ? 'image' : 'math', source: match[0]});
      this.nestedMedia.set(replacement, {block: widget, offset: match.index});
      target.replaceWith(replacement);
    }
    widget.querySelectorAll('a').forEach(link => link.addEventListener('click', event => event.preventDefault()));
    if (figure) {
      this.figureControls(widget, source);
      return;
    }
    widget.tabIndex = 0;
    widget.title = 'Click or press Enter to edit Markdown';
    const edit = event => {
      if (event.target.closest('.equation, .live-image')) return;
      event.preventDefault();
      const offset = this.widgetOffset(widget);
      this.element.focus({preventScroll: true});
      this.selection = [offset, offset];
      this.render(true, true);
    };
    widget.onclick = edit;
    widget.onkeydown = event => {
      if (event.key === 'Enter' && event.target === widget) edit(event);
    };
  }

  figureControls(widget, source) {
    widget.classList.add('live-figure');
    const markup = [...source.matchAll(/(<figcaption\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/figcaption\s*>/gi)];
    widget.querySelectorAll('figcaption').forEach((caption, index) => {
      const match = markup[index];
      if (!match) return;
      const start = match.index + match[1].length;
      const range = [start, start + match[2].length];
      caption.tabIndex = 0;
      caption.title = 'Click or press Enter to edit the caption';
      caption.onclick = () => this.editSource(widget, 'caption', range);
      caption.onkeydown = event => {
        if (event.target !== caption || event.key !== 'Enter') return;
        event.preventDefault();
        this.editSource(widget, 'caption', range);
      };
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'live-figure-edit';
    edit.textContent = 'Edit figure HTML';
    edit.onclick = () => this.editSource(widget, 'figure HTML');
    widget.append(edit);
  }

  widget({type, source, groups, key, html, figure}) {
    const widget = document.createElement(type === 'code' || type === 'markdown' ? 'div' : 'span');
    widget.className = 'live-widget live-' + type;
    widget.contentEditable = 'false';
    widget.dataset.source = source;
    widget.renderKey = key;
    if (type === 'markdown') {
      this.markdownBlock(widget, source, html, figure);
      return widget;
    }
    if (type === 'code') {
      this.codeBlock(widget, groups);
      return widget;
    }
    if (type === 'math') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'equation';
      button.title = 'Edit equation';
      button.setAttribute('aria-label', 'Edit equation');
      button.textContent = source;
      button.onclick = () => this.editSource(widget, 'equation');
      if (source.startsWith('$$')) widget.classList.add('display-equation');
      widget.append(button);
      this.equations.render(source).then(svg => {
        if (!svg) return;
        const image = document.createElement('img');
        image.alt = source;
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        const width = svg.match(/<svg\b[^>]*\bwidth="([\d.]+ex)"/)?.[1];
        if (width) image.style.width = width;
        button.replaceChildren(image);
      });
      return widget;
    }
    const original = parseLiveImage(source);
    const image = document.createElement('img');
    const path = original?.getAttribute('src') || '';
    image.alt = original?.alt || 'Image';
    if (path) {
      try {
        const url = new URL(path, location.href);
        if (url.protocol === 'http:' || url.protocol === 'https:') image.src = url.href;
      } catch { /* Leave invalid image sources available for editing. */ }
    }
    const width = original?.style.width || original?.getAttribute('width') || '';
    if (imageSize.test(width)) widget.style.width = /^\d+$/.test(width) ? width + 'px' : width;
    if (original?.style.display === 'block' && original.style.marginLeft && original.style.marginRight) {
      widget.dataset.aligned = original.style.marginLeft !== 'auto' ? 'left' :
        original.style.marginRight !== 'auto' ? 'right' : 'center';
      widget.style.marginLeft = original.style.marginLeft;
      widget.style.marginRight = original.style.marginRight;
    }
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Edit image';
    edit.className = 'live-image-edit';
    edit.onclick = () => this.editSource(widget, 'image');
    const caption = document.createElement('button');
    caption.type = 'button';
    caption.textContent = 'Caption';
    caption.onclick = () => this.onCaption(this.imageSelection(widget));
    const align = document.createElement('select');
    align.setAttribute('aria-label', 'Align image');
    for (const [value, label] of [['', 'Align'], ['left', 'Left'], ['center', 'Center'], ['right', 'Right']]) {
      align.add(new Option(label, value));
    }
    align.onchange = () => {
      if (align.value) this.replaceWidget(widget, alignedImageSource(source, align.value));
    };
    const tools = document.createElement('span');
    tools.className = 'live-image-tools';
    tools.append(edit, caption, align);
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'image-resize';
    handle.title = 'Drag to resize or use the arrow keys';
    handle.setAttribute('aria-label', 'Resize image');
    handle.onpointerdown = event => this.startResize(event, widget, handle);
    handle.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const width = widget.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? -16 : 16);
      this.finishResize(widget, Math.max(24, width), true);
    };
    widget.append(image, tools, handle);
    return widget;
  }

  startResize(event, widget, handle) {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const start = widget.getBoundingClientRect().width;
    const initial = widget.style.width;
    let width = start;
    handle.onpointermove = move => {
      width = Math.max(24, Math.round(start + move.clientX - event.clientX));
      widget.style.width = width + 'px';
    };
    handle.onpointerup = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      if (width !== start) this.finishResize(widget, width);
    };
    handle.onpointercancel = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      widget.style.width = initial;
    };
  }

  finishResize(widget, width, keepFocus = false) {
    const image = parseLiveImage(widget.dataset.source);
    if (!image) return;
    const index = Array.from(this.element.querySelectorAll('.live-image')).indexOf(widget);
    image.setAttribute('width', String(Math.round(width)));
    image.removeAttribute('height');
    image.style.removeProperty('width');
    image.style.removeProperty('height');
    if (!image.getAttribute('style')) image.removeAttribute('style');
    this.replaceWidget(widget, image.outerHTML);
    if (keepFocus) this.element.querySelectorAll('.live-image')[index]?.querySelector('.image-resize').focus({preventScroll: true});
  }
}
