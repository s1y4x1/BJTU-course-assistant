(function initHomeworkCopy(global) {
  'use strict';

  const tags = new Set('A ABBR B BLOCKQUOTE BR CAPTION CODE DD DEL DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I IMG LI OL P PRE S SMALL SPAN STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR U UL'.split(' '));
  const blockTags = new Set('BLOCKQUOTE DD DIV DL DT H1 H2 H3 H4 H5 H6 HR P PRE TABLE UL OL'.split(' '));
  const mdEscape = text => text.replace(/[\\`*_~\[\]<>]/g, '\\$&');
  const block = text => text.trim() ? `\n\n${text.trim()}\n\n` : '';

  function safeUrl(value, base, image = false) {
    try {
      const url = new URL(value, base);
      if (url.protocol === 'http:' || url.protocol === 'https:'
          || (!image && url.protocol === 'mailto:')
          || (image && /^data:image\/(?:png|gif|jpeg|webp);/i.test(value))) return url.href;
    } catch {}
    return '';
  }

  function collect(card) {
    const detail = card.querySelector(':scope > .homework-card-detail');
    if (detail?.querySelector('.homework-attachment-loading')) throw new Error('作业附件仍在加载，请稍后再复制');
    const base = card.querySelector('.homework-card-title > a:not(.homework-type-badge)')?.href || document.baseURI;
    const doc = document.implementation.createHTMLDocument('');
    const output = doc.createElement('div');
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
    for (const el of output.querySelectorAll('*')) {
      if (!tags.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      for (const attr of [...el.attributes]) {
        if ((el.tagName === 'A' && attr.name === 'href') || (el.tagName === 'IMG' && attr.name === 'src')) {
          const url = safeUrl(attr.value, base, el.tagName === 'IMG');
          if (url) { el.setAttribute(attr.name, url); continue; }
        } else if (['alt', 'start', 'colspan', 'rowspan', 'title'].includes(attr.name)) continue;
        el.removeAttribute(attr.name);
      }
    }
    if (attachments.length) {
      const label = doc.createElement('p'), list = doc.createElement('ul');
      label.textContent = '附件：';
      for (const [name, url] of attachments) {
        const li = doc.createElement('li'), link = doc.createElement('a');
        link.href = url;
        link.textContent = name;
        li.append(link); list.append(li);
      }
      output.append(label, list);
    }
    if (!output.textContent.trim() && !output.querySelector('img[src]')) throw new Error('暂无可复制的作业详情');
    return output;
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
      if (node.nodeType === Node.TEXT_NODE) return markdown ? mdEscape(node.data) : node.data;
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName;
      if (tag === 'BR') return markdown ? '  \n' : '\n';
      if (tag === 'HR') return markdown ? block('---') : '\n';
      if (tag === 'PRE') {
        const text = node.textContent;
        if (!markdown) return `\n\n${text}\n\n`;
        const fence = fenceFor(text, 3);
        return `\n\n${fence}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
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
          return mark + children(item).trim().replace(/\n/g, '\n' + ' '.repeat(mark.length));
        });
        return block(items.join('\n'));
      }
      if (tag === 'TABLE') {
        const rows = Array.from(node.rows, row => Array.from(row.cells, cell => children(cell).trim().replace(/\s*\n\s*/g, ' ')));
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
        if (tag === 'BLOCKQUOTE') return block(text.trim().split('\n').map(line => `> ${line}`).join('\n'));
      }
      return blockTags.has(tag) ? block(text) : text;
    }
    return children(root).trim();
  }

  async function copy(card, format) {
    const content = collect(card);
    if (format === 'html') {
      await navigator.clipboard.writeText(content.innerHTML);
      return format;
    }
    const text = serialize(content, format === 'markdown');
    if (format === 'rich' && typeof ClipboardItem === 'function' && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([content.innerHTML], {type:'text/html'}),
          'text/plain': new Blob([text], {type:'text/plain'})
        })]);
        return format;
      } catch { /* Fall back to text on browsers without HTML clipboard support. */ }
    }
    await navigator.clipboard.writeText(text);
    return format === 'rich' ? 'text-fallback' : format;
  }

  function prepareMenu(trigger) {
    const menu = trigger.nextElementSibling;
    menu.ontoggle = ({newState}) => {
      if (newState !== 'open') return;
      const rect = trigger.parentElement.getBoundingClientRect();
      const {width, height} = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(innerWidth - width - 4, rect.right - width))}px`;
      menu.style.top = `${rect.bottom + height + 4 <= innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - height - 4)}px`;
    };
  }

  global.BjtuHomeworkCopy = Object.freeze({copy, prepareMenu});
})(globalThis);
