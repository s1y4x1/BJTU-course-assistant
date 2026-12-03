(function initHomeworkCopy(global) {
  'use strict';

  const tags = new Set('A ABBR B BLOCKQUOTE BR CAPTION CODE DD DEL DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I IMG LI OL P PRE S SMALL SPAN STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR U UL'.split(' '));
  const blockTags = new Set('BLOCKQUOTE DD DIV DL DT H1 H2 H3 H4 H5 H6 HR P PRE TABLE UL OL'.split(' '));
  const mdEscape = text => text.replace(/[\\`*_~\[\]<>]/g, '\\$&');
  // Collapse adjacent block boundaries, not the actual content of code blocks.
  const boundary = '\u0000';
  const block = text => text.trim() ? boundary + text.trim() + boundary : '';
  const joinBlocks = text => text.replace(/[ \t\n]*\u0000[ \t\n\u0000]*/g, '\n\n').trim();
  const labels = Object.freeze({
    rendered: '复制 HTML',
    html: '复制 HTML 源码',
    rich: '复制富文本',
    markdown: '复制为 Markdown',
    text: '复制纯文本'
  });
  const preferenceKey = 'bjtuHomeworkCopyFormat';
  let selectedFormat = localStorage.getItem(preferenceKey);
  if (!Object.hasOwn(labels, selectedFormat)) selectedFormat = 'rendered';

  function mainButtonHtml() {
    return `<button type="button" class="btn homework-copy-btn" data-action="copy-homework-details" data-format="${selectedFormat}">${labels[selectedFormat]}</button>`;
  }

  function menuButtonsHtml() {
    return Object.entries(labels).map(([format, label]) =>
      `<button type="button" data-action="copy-homework-details" data-format="${format}"${format === selectedFormat ? ' hidden' : ''}>${label}</button>`
    ).join('');
  }

  function updateFormat(format) {
    selectedFormat = format;
    for (const control of document.querySelectorAll('.homework-copy-control')) {
      const button = control.firstElementChild;
      button.dataset.format = format;
      button.textContent = labels[format];
      for (const option of control.querySelectorAll('.homework-copy-menu > button')) {
        option.hidden = option.dataset.format === format;
      }
    }
  }

  function chooseFormat(format) {
    if (!Object.hasOwn(labels, format)) return;
    localStorage.setItem(preferenceKey, format);
    updateFormat(format);
  }

  global.addEventListener('storage', event => {
    if (event.key === preferenceKey) updateFormat(Object.hasOwn(labels, event.newValue) ? event.newValue : 'rendered');
  });

  function safeUrl(value, base, image = false) {
    try {
      const url = new URL(value, base);
      if (url.protocol === 'http:' || url.protocol === 'https:'
          || (!image && url.protocol === 'mailto:')
          || (image && /^data:image\/(?:png|gif|jpeg|webp);/i.test(value))) return url.href;
    } catch {}
    return '';
  }

  function collect(card, rendered) {
    const detail = card.querySelector(':scope > .homework-card-detail');
    if (detail?.querySelector('.homework-attachment-loading')) throw new Error('作业附件仍在加载，请稍后再复制');
    const base = card.querySelector('.homework-card-title > a:not(.homework-type-badge)')?.href || document.baseURI;
    const doc = document.implementation.createHTMLDocument('');
    const output = doc.createElement('div');
    const title = doc.createElement('h1');
    title.textContent = card.querySelector('[data-homework-title]')?.dataset.homeworkTitle || '';
    if (title.textContent) output.append(title);
    const description = card.querySelector('[data-homework-copy-description]');
    if (description) output.append(doc.importNode(description, true));
    const attachments = [];
    if (detail) {
      const copy = doc.importNode(detail, true);
      for (const item of copy.querySelectorAll('.homework-attachment-file')) {
        const link = item.querySelector('a[href]');
        const url = link && safeUrl(link.getAttribute('href'), base);
        if (url) attachments.push([item.dataset.homeworkAttachmentName || link.textContent.trim() || '附件', url]);
        item.remove();
      }
      output.append(...copy.childNodes);
    }
    output.querySelectorAll('.expandable-toggle,.expandable-fade,.spinner,.citel-error,script,style,iframe,object,embed,form,button,input,textarea,select,template').forEach(node => node.remove());
    const formulas = [];
    for (const formula of output.querySelectorAll('.katex-display, .katex')) {
      const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      if (!output.contains(formula) || !tex) continue;
      const marker = doc.createElement('span');
      const delimiter = formula.classList.contains('katex-display') ? '$$' : '$';
      marker.textContent = delimiter + tex + delimiter;
      formula.replaceWith(marker);
      formulas.push(marker);
    }
    for (const el of output.querySelectorAll('*')) {
      if (!tags.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      for (const attr of [...el.attributes]) {
        if ((el.tagName === 'A' && attr.name === 'href') || (el.tagName === 'IMG' && attr.name === 'src')) {
          const url = safeUrl(attr.value, base, el.tagName === 'IMG');
          if (url) { el.setAttribute(attr.name, url); continue; }
        } else if (['alt', 'start', 'colspan', 'rowspan', 'title'].includes(attr.name)) continue;
        else if (rendered && attr.name === 'style') {
          const styles = ['color', 'background-color', 'font-family', 'font-size', 'font-style', 'font-weight', 'text-align', 'text-decoration', 'white-space'];
          el.setAttribute('style', styles.map(name => {
            const value = el.style.getPropertyValue(name);
            return value ? `${name}:${value}` : '';
          }).filter(Boolean).join(';'));
          continue;
        }
        el.removeAttribute(attr.name);
      }
    }
    let attachmentsHtml = '';
    if (attachments.length) {
      const label = doc.createElement('p'), list = doc.createElement('ul');
      label.textContent = '附件：';
      for (const [name, url] of attachments) {
        const li = doc.createElement('li'), link = doc.createElement('a');
        link.href = url;
        link.textContent = name;
        li.append(link); list.append(li);
      }
      attachmentsHtml = label.outerHTML + list.outerHTML;
      output.append(label, list);
    }
    if (!output.textContent.trim() && !output.querySelector('img[src]')) throw new Error('暂无可复制的作业详情');
    return { output, titleHtml: title.textContent ? title.outerHTML : '', attachmentsHtml, formulas };
  }

  function serialize(root, markdown) {
    const fenceFor = (text, min) => '`'.repeat((text.match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length + 1), min));
    const inlineCode = text => {
      const fence = fenceFor(text, 1);
      return fence + (/^`|`$|^ | $/.test(text) ? ` ${text} ` : text) + fence;
    };
    const linkTarget = url => `<${url.replace(/>/g, '%3E')}>`;
    const children = node => Array.from(node.childNodes, render).join('');
    function render(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.data.replace(/[\t\n\f\r ]+/g, ' ');
        return markdown ? mdEscape(text) : text;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName;
      if (tag === 'BR') return markdown ? '  \n' : '\n';
      if (tag === 'HR') return markdown ? block('---') : '\n';
      if (tag === 'PRE') {
        const text = node.textContent;
        if (!markdown) return boundary + text + boundary;
        const fence = fenceFor(text, 3);
        return block(`${fence}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`);
      }
      if (tag === 'IMG') {
        const alt = node.getAttribute('alt') || '图片', url = node.getAttribute('src');
        if (!url) return markdown ? mdEscape(alt) : alt;
        return markdown ? `![${mdEscape(alt)}](${linkTarget(url)})` : `${alt}：${url}`;
      }
      if (tag === 'UL' || tag === 'OL') {
        let number = Number(node.getAttribute('start')) || 1;
        const items = Array.from(node.children).filter(el => el.tagName === 'LI').map(item => {
          const mark = tag === 'OL' ? `${number++}. ` : '- ';
          return mark + joinBlocks(children(item)).replace(/\n(?=.)/g, '\n' + ' '.repeat(mark.length));
        });
        return block(items.join('\n'));
      }
      if (tag === 'TABLE') {
        const rows = Array.from(node.rows, row => Array.from(row.cells, cell => joinBlocks(children(cell)).replace(/\s*\n\s*/g, ' ')));
        if (!rows.length) return '';
        if (!markdown) return block(rows.map(row => row.join('\t')).join('\n'));
        const width = Math.max(...rows.map(row => row.length));
        const line = row => `| ${Array.from({length:width}, (_, index) => (row[index] || '').replace(/\|/g, '\\|')).join(' | ')} |`;
        return block([line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n'));
      }
      const text = children(node);
      if (tag === 'A' && node.hasAttribute('href')) {
        const url = node.getAttribute('href'), label = text.trim() || (markdown ? mdEscape(url) : url);
        return markdown ? `[${label}](${linkTarget(url)})` : label === url ? url : `${label}：${url}`;
      }
      if (markdown && text.trim()) {
        if (tag === 'CODE') return inlineCode(node.textContent);
        if (tag === 'B' || tag === 'STRONG') return `**${text.trim()}**`;
        if (tag === 'EM' || tag === 'I') return `*${text.trim()}*`;
        if (tag === 'DEL' || tag === 'S') return `~~${text.trim()}~~`;
        if (/^H[1-6]$/.test(tag)) return block('#'.repeat(Number(tag[1])) + ' ' + text);
        if (tag === 'BLOCKQUOTE') return block(joinBlocks(text).split('\n').map(line => line ? `> ${line}` : '>').join('\n'));
      }
      return blockTags.has(tag) ? block(text) : text;
    }
    return joinBlocks(children(root));
  }

  async function copy(card, format, originalHtml) {
    const rendered = format === 'rendered';
    const { output: content, titleHtml, attachmentsHtml, formulas } = collect(card, rendered);
    if (format === 'html') {
      const source = originalHtml === undefined ? content.innerHTML : [titleHtml, originalHtml, attachmentsHtml].filter(Boolean).join('\n');
      await navigator.clipboard.writeText(source);
      return format;
    }
    const formatted = rendered || format === 'rich';
    const text = serialize(content, format === 'markdown');
    if (formatted && typeof ClipboardItem === 'function' && navigator.clipboard.write) {
      if (rendered) {
        // Write only the fragment, not a browser selection that may carry the
        // extension page's background. MathML works without the KaTeX stylesheet.
        for (const formula of formulas) {
          global.BjtuMarkdown?.renderHtmlMath(formula);
          const math = formula.querySelector('math');
          if (math) formula.replaceWith(math);
        }
      }
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([content.innerHTML], {type:'text/html'}),
          'text/plain': new Blob([text], {type:'text/plain'})
        })]);
        return format;
      } catch { /* Fall back to text on browsers without HTML clipboard support. */ }
    }
    await navigator.clipboard.writeText(text);
    return formatted ? 'text-fallback' : format;
  }

  let stopFollowingMenu;

  function prepareMenu(trigger) {
    const menu = trigger.nextElementSibling;
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    stopFollowingMenu?.();
    const controller = new AbortController();
    const stop = () => {
      controller.abort();
      if (stopFollowingMenu === stop) stopFollowingMenu = undefined;
    };
    const position = () => {
      if (!trigger.isConnected || !menu.matches(':popover-open')) {
        if (menu.matches(':popover-open')) menu.hidePopover();
        stop();
        return;
      }
      const rect = trigger.parentElement.getBoundingClientRect();
      const {width, height} = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(innerWidth - width - 4, rect.right - width))}px`;
      menu.style.top = `${rect.bottom + height + 4 <= innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - height - 4)}px`;
    };
    // toggle events are asynchronous and may arrive after the first paint.
    // Measure in the top layer while hidden, then reveal at the final position.
    menu.style.visibility = 'hidden';
    try {
      menu.showPopover({source:trigger});
      position();
      stopFollowingMenu = stop;
      // Capture scrolling in either column and in nested homework containers.
      document.addEventListener('scroll', position, {capture:true, passive:true, signal:controller.signal});
      global.addEventListener('resize', position, {signal:controller.signal});
      menu.addEventListener('beforetoggle', event => {
        if (event.newState === 'closed') stop();
      }, {signal:controller.signal});
    } catch (error) {
      stop();
      throw error;
    } finally { menu.style.removeProperty('visibility'); }
  }

  global.BjtuHomeworkCopy = Object.freeze({copy, prepareMenu, mainButtonHtml, menuButtonsHtml, chooseFormat});
})(globalThis);
