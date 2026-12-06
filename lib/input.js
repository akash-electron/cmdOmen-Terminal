import { StringDecoder } from 'node:string_decoder';

export const menuKey = '\x1d';
export const pasteStart = '\x1b[200~';
export const pasteEnd = '\x1b[201~';
const partialControl = /\x1b(?:\[(?:2(?:0[01]?)?|[56](?:;2?)?|<[\d;]{0,18}|M[\s\S]{0,2})?)?$/;
const partialPasteEnd = /\x1b(?:\[(?:2(?:01?)?)?)?$/;

export function createInput({ text, toggleMenu, page, wheel, mouse, mouseEvent, normalizePaste = () => false }) {
  const controls = /\x1d|\x1b\[(?:20[01]~|[56];2~|<(\d{1,4});(\d{1,6});(\d{1,6})([Mm])|M([\s\S]{3}))/g;
  const pasteBoundary = /\x1b\[201~/g;
  const decoder = new StringDecoder('utf8');
  let pasting = false;
  let normalize = false;
  let afterCR = false;
  let tail = '';
  let timer;

  function send(bytes) {
    if (!bytes) return;
    let value = decoder.write(Buffer.from(bytes, 'latin1'));
    if (!value) return;
    if (pasting && normalize) {
      // zsh's paste reader treats both CR and LF as newlines. Fold CRLF before it sees the bytes.
      const start = afterCR && value.startsWith('\n') ? 1 : 0;
      afterCR = value.endsWith('\r');
      value = value.slice(start).replace(/\r\n?/g, '\n');
    }
    if (value) text(value, pasting);
  }

  function handle([key, button, col, row, final, legacy]) {
    if (key === pasteStart || key === pasteEnd) {
      pasting = key === pasteStart;
      normalize = pasting && normalizePaste();
      afterCR = false;
      text(key, true);
    } else if (key === menuKey) {
      toggleMenu();
    } else if (key === '\x1b[5;2~' || key === '\x1b[6;2~') {
      page(key[2] === '5' ? -1 : 1);
    } else {
      const code = legacy ? legacy.charCodeAt(0) - 32 : Number(button);
      const event = code & ~28; // Ignore modifier bits, not motion or horizontal wheel events.
      const x = legacy ? legacy.charCodeAt(1) - 32 : Number(col);
      const y = legacy ? legacy.charCodeAt(2) - 32 : Number(row);
      if (x < 1 || y < 1) return;
      const release = final === 'm' || Boolean(legacy && (code & 3) === 3 && !(code & 64));
      if (mouseEvent?.({ button: code, col: x, row: y, release,
        shift: Boolean(code & 4), alt: Boolean(code & 8), ctrl: Boolean(code & 16) })) return;
      if (final !== 'm' && (event === 64 || event === 65)) wheel(event === 64 ? -1 : 1, x, y);
      else if ((final === 'm' && event === 0) || (legacy && event === 3)) mouse('end', x, y);
      else if (final !== 'm' && event === 0) mouse('start', x, y);
      else if (final !== 'm' && event === 32) mouse('drag', x, y);
    }
  }

  return {
    write(bytes) {
      clearTimeout(timer);
      // Match controls as bytes: legacy mouse coordinates can contain non-UTF-8 bytes.
      const data = tail + bytes.toString('latin1');
      let start = 0;
      while (start < data.length) {
        const pattern = pasting ? pasteBoundary : controls;
        pattern.lastIndex = start;
        const match = pattern.exec(data);
        if (!match) break;
        send(data.slice(start, match.index));
        handle(match);
        start = pattern.lastIndex;
      }
      const rest = data.slice(start);
      const partial = (pasting ? partialPasteEnd : partialControl).exec(rest);
      tail = partial?.[0] ?? '';
      send(rest.slice(0, partial?.index ?? rest.length));
      if (tail) {
        timer = setTimeout(() => {
          // A lone Esc is a key; a truncated mouse report isn't shell input.
          if (pasting || !/^\x1b\[[<M]/.test(tail)) send(tail);
          tail = '';
        }, 40);
      }
    },
    dispose() {
      clearTimeout(timer);
      tail = '';
    },
  };
}
