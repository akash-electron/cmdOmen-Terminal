const csi = '\x1b[';
const reset = `${csi}0m`;
const at = (row, col = 1) => `${csi}${row};${col}H`;
const clearLine = `${csi}2K`;
const sgr = (codes) => `${csi}${codes.join(';')}m`;

// Route wheel and button-drag gestures to the workbench, not the host scrollback.
const mouseOn = `${csi}?1006h${csi}?1002h`;
const mouseOff = `${csi}?1002l${csi}?1006l`;
export const enterScreen = `${csi}?1049h${mouseOn}${reset}${csi}?7l${csi}?25l${csi}2J${at(1)}`;
export const leaveScreen = `${mouseOff}${reset}${csi}?7h${csi}?1l${csi}?2004l\x1b>${csi}?25h${csi}?1049l`;

function color(codes, channel, defaultColor, rgb, colorNumber) {
  if (defaultColor) return;
  if (rgb) {
    codes.push(channel, 2, colorNumber >> 16, colorNumber >> 8 & 255, colorNumber & 255);
  } else if (colorNumber < 16) {
    codes.push((channel === 38 ? 30 : 40) + colorNumber % 8 + (colorNumber >= 8 ? 60 : 0));
  } else {
    codes.push(channel, 5, colorNumber);
  }
}

function cellStyle(cell, theme, diagnostic) {
  if (cell.isAttributeDefault()) return diagnostic ? theme.error : '';
  const codes = [0];
  if (cell.isBold()) codes.push(1);
  if (cell.isDim()) codes.push(2);
  if (cell.isItalic()) codes.push(3);
  if (cell.isUnderline()) codes.push(4);
  if (cell.isBlink()) codes.push(5);
  if (cell.isInverse()) codes.push(7);
  if (cell.isInvisible()) codes.push(8);
  if (cell.isStrikethrough()) codes.push(9);
  if (cell.isOverline()) codes.push(53);
  if (theme && cell.isFgDefault()) codes.push(...(diagnostic ? theme.errorInk : theme.ink));
  else color(codes, 38, cell.isFgDefault(), cell.isFgRGB(), cell.getFgColor());
  if (theme && cell.isBgDefault()) codes.push(...theme.paper);
  else color(codes, 48, cell.isBgDefault(), cell.isBgRGB(), cell.getBgColor());
  return sgr(codes);
}

const diagnosticPrefix = /^(?:zsh(?::\d+)?: |fatal: |error(?:\[[\w-]+\])?: )/i;
const commonError = /^[\w./-]+: .*\b(?:no such file or directory|permission denied|not a directory|operation not permitted|illegal option|invalid option)\b/i;

export function terminalLine(line, cols, cell, theme, pad = false, selection, diagnostics = false) {
  const base = theme?.shell ?? '';
  if (!line) return pad || theme ? base + ' '.repeat(cols) : '';
  const prefix = theme && diagnostics && !line.isWrapped ? line.translateToString(false, 0, 96) : '';
  const diagnostic = prefix && (diagnosticPrefix.test(prefix) || commonError.test(prefix));
  let style = '';
  let output = base;
  let end = output.length;
  let edge = 0;
  let edgeStyle = '';
  for (let x = 0; x < Math.min(cols, line.length); x++) {
    if (!line.getCell(x, cell) || cell.getWidth() === 0 || x + cell.getWidth() > cols) continue;
    const selected = selection && x < selection[1] && x + cell.getWidth() > selection[0];
    const next = selected ? theme?.selection ?? sgr([0, 7]) : cellStyle(cell, theme, diagnostic);
    if (next !== style) {
      output += next || theme?.shell || reset;
      style = next;
    }
    // Paint only visible cells. Child terminal control sequences never go to the host.
    const text = cell.getChars().replace(/[\x00-\x1f\x7f-\x9f]/g, '');
    output += text || ' ';
    if (text || style) {
      end = output.length;
      edge = x + cell.getWidth();
      edgeStyle = style;
    }
  }
  const visible = output.slice(0, end);
  // Write explicit background cells: not every host supports background-colored erases.
  if (pad || theme) return visible + (edgeStyle ? base || reset : '') + ' '.repeat(cols - edge);
  return visible;
}

export function createTheme(mode) {
  if (!mode) return undefined;
  const basalt = [0x11171a, 234];
  const slate = [0x1b272b, 236];
  const panel = [0x243238, 237];
  const current = [0x24413e, 23];
  const chalk = [0xe7f0ed, 255];
  const haze = [0xa5b7b9, 251];
  const steel = [0x5c747b, 66];
  const glass = [0x91dcc8, 116];
  const amber = [0xf4c784, 222];
  const coral = [0xff918e, 210];
  const lavender = [0xe4d4ff, 189];
  const iris = [0x40365c, 54];
  const tone = (channel, [rgb, index]) => mode === 'rgb'
    ? [channel, 2, rgb >> 16, rgb >> 8 & 255, rgb & 255] : [channel, 5, index];
  const style = (fg, bg, bold = false) => sgr([0, ...(bold ? [1] : []), ...tone(38, fg), ...tone(48, bg)]);
  return {
    ink: tone(38, chalk), paper: tone(48, basalt), shell: style(chalk, basalt),
    masthead: style(chalk, slate, true), brand: style(basalt, glass, true), profile: style(glass, slate, true),
    chrome: style(haze, slate), shortcut: style(glass, slate),
    rail: style(chalk, slate), railEdge: style(steel, slate), railTitle: style(chalk, slate, true),
    tab: style(chalk, panel), tabCurrent: style(chalk, current, true), tabAdd: style(basalt, glass, true),
    tabMuted: style(haze, panel), tabAccent: style(glass, current),
    quiet: style(haze, slate), attention: style(amber, slate, true),
    selected: style(basalt, glass, true), danger: style(basalt, amber, true),
    selection: style(lavender, iris), clipboard: style(lavender, slate, true),
    errorInk: tone(38, coral), error: style(coral, basalt), errorChrome: style(coral, slate, true),
  };
}

export function paint(previous, lines, cursor, clear = false) {
  let output = `${csi}?25l`;
  if (clear) output += `${reset}${csi}2J`;
  for (const [i, line] of lines.entries()) {
    if (clear || line !== previous[i]) output += `${at(i + 1)}${reset}${clearLine}${line}${reset}`;
  }
  if (cursor) output += `${at(cursor.row, cursor.col)}${csi}?25h`;
  return output;
}
