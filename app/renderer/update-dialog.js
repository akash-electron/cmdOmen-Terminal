// Update popup: the release notes (features, fixes) with the action to install,
// and the same notes as "What's new" on the first launch after an update. Notes are Markdown from the GitHub release, rendered as plain
// text nodes only (headings, bullets, paragraphs, `code`).
import { el, button, icon, showError } from './dom.js';

function inline(text) {
  return String(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/<[^>]+>/g, '')
    .trim();
}

// Markdown → [{ type: 'heading' | 'list' | 'text', text | items }].
export function parseNotes(markdown) {
  const blocks = [];
  for (const raw of String(markdown ?? '').split('\n')) {
    const line = raw.trimEnd();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (heading) { const text = inline(heading[1]); if (text) blocks.push({ type: 'heading', text }); }
    else if (item) {
      const text = inline(item[1]); if (!text) continue;
      const last = blocks.at(-1);
      if (last?.type === 'list') last.items.push(text); else blocks.push({ type: 'list', items: [text] });
    } else if (line.trim() && !/^(-{3,}|\*{3,})$/.test(line.trim())) {
      const text = inline(line);
      if (!text || /^\*?\*?Full Changelog/i.test(text)) continue;
      const last = blocks.at(-1);
      if (last?.type === 'text' && raw.trim()) last.text += ` ${text}`; else blocks.push({ type: 'text', text });
    } else if (blocks.at(-1)?.type === 'text') blocks.push({ type: 'break' });
  }
  return blocks.filter((block) => block.type !== 'break');
}

// Text with `code` spans as <code>.
function rich(text) {
  const node = document.createDocumentFragment();
  String(text).split(/(`[^`]+`)/).forEach((part) => {
    if (/^`[^`]+`$/.test(part)) node.append(el('code', '', part.slice(1, -1)));
    else if (part) node.append(document.createTextNode(part));
  });
  return node;
}

function headingKind(text) {
  if (/fix|bug|sudhar/i.test(text)) return 'fixes';
  if (/feature|new|naya/i.test(text)) return 'features';
  return '';
}

let open = null;

export function showUpdateDialog(initial) {
  if (open) { open.update(initial); return; }
  const previous = document.activeElement;
  const dialog = el('dialog', 'input-dialog update-dialog');
  const head = el('div', 'update-head');
  const badge = el('div', 'update-badge'); badge.append(icon('arrow'));
  const titles = el('div');
  const title = el('h2'); const subtitle = el('p', 'muted update-sub');
  titles.append(title, subtitle); head.append(badge, titles);
  const notes = el('div', 'update-notes');
  const progress = el('div', 'update-progress'); const bar = el('span'); progress.append(bar);
  const actions = el('div', 'dialog-actions');
  const later = button('Later', () => dialog.close());
  const go = button('Update', async () => {
    if (shown === 'installed') { dialog.close(); return; }
    try { if (await window.omen.updates.install()) dialog.close(); } catch (error) { showError(error); }
  }, { className: 'primary' });
  actions.append(later, go);
  dialog.append(head, notes, progress, actions);
  document.body.append(dialog);

  let notesKey = null;
  let shown = '';
  function update(status) {
    if (!status || !['available', 'downloading', 'ready', 'installed'].includes(status.state)) return;
    const installed = status.state === 'installed';
    if (installed) shown = 'installed'; else if (shown === 'installed') return;
    title.textContent = installed ? `What's new in cmdOmen ${status.version}` : `cmdOmen ${status.version} is here`;
    if (badge.classList.toggle('installed', installed)) badge.replaceChildren(icon('check'));
    later.hidden = installed;
    const ready = status.state === 'ready';
    const downloading = status.state === 'downloading';
    subtitle.textContent = installed ? `Updated${status.previous ? ` from ${status.previous}` : ''}. Here is what changed.` : ready ? `Downloaded and ready. You have ${status.current}.`
      : downloading ? `Downloading in the background${status.percent ? ` · ${status.percent}%` : '…'} You can keep working.`
      : `You have ${status.current}. Download the new version and drag it to Applications.`;
    progress.hidden = !downloading; bar.style.width = `${status.percent || 0}%`;
    go.disabled = downloading;
    go.lastChild.textContent = installed ? 'Got it' : ready ? 'Restart to update' : downloading ? 'Downloading…' : 'Download';
    const key = status.notes || '';
    if (key === notesKey) return;
    notesKey = key;
    notes.replaceChildren();
    const blocks = parseNotes(key);
    if (!blocks.length) { notes.append(el('p', 'muted', 'Bug fixes and improvements.')); return; }
    let section = '';
    for (const block of blocks) {
      if (block.type === 'heading') { section = headingKind(block.text); notes.append(el('h3', section, block.text)); }
      else if (block.type === 'list') { const list = el('ul', section); for (const text of block.items) { const li = el('li'); li.append(rich(text)); list.append(li); } notes.append(list); }
      else { const p = el('p'); p.append(rich(block.text)); notes.append(p); }
    }
  }

  const off = window.omen.updates.onStatus((status) => { if (open) update(status); });
  open = { update };
  dialog.addEventListener('close', () => { off?.(); open = null; dialog.remove(); previous?.focus?.(); }, { once: true });
  update(initial);
  dialog.showModal();
  go.focus();
}
