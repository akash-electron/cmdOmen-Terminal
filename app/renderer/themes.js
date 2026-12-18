export const themes = {
  basalt: { name: 'Basalt', bg: '#11171a', surface: '#1a2328', raised: '#263239', text: '#dce7e9', muted: '#9eafb7', accent: '#a4d9cd', red: '#f49c9c', amber: '#e9c18d', border: '#35434a' },
  midnight: { name: 'Midnight', bg: '#111827', surface: '#182238', raised: '#25324b', text: '#e3ebff', muted: '#a4b4d2', accent: '#92c9ff', red: '#ffa1ad', amber: '#f4d294', border: '#33435d' },
  'solarized-dark': { name: 'Solarized dark', bg: '#002b36', surface: '#073642', raised: '#174653', text: '#c9d8d7', muted: '#a3b7b8', accent: '#82d5ca', red: '#ff9d91', amber: '#e8ca73', border: '#37616a' },
  orchid: { name: 'Orchid', bg: '#211e2d', surface: '#2b273b', raised: '#39334d', text: '#eee8fa', muted: '#bab0ce', accent: '#c4b2ff', red: '#ffabbc', amber: '#f3d29c', border: '#4a425e' },
  paper: { name: 'Paper', bg: '#f7f8fa', surface: '#eceff3', raised: '#dce2e9', text: '#242d38', muted: '#505e6e', accent: '#14675e', red: '#ae293f', amber: '#805619', border: '#c5cdd6' },
  'high-contrast': { name: 'High contrast', bg: '#000000', surface: '#121212', raised: '#272727', text: '#ffffff', muted: '#c7c7c7', accent: '#8fffe1', red: '#ffb1b1', amber: '#ffe49c', border: '#767676' },
};

export const defaultTerminalFont = '"JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, monospace';

export function getTheme(name, dark = true) { return themes[name === 'system' ? dark ? 'basalt' : 'paper' : name] ?? themes.basalt; }

export function contrast(a, b) {
  const luminance = (hex) => {
    const [r, g, b] = hex.match(/[a-f\d]{2}/gi).map((part) => parseInt(part, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function terminalTheme(theme, opacity = 1) {
  const background = opacity < 1 ? `${theme.bg}${Math.round(opacity * 255).toString(16).padStart(2, '0')}` : theme.bg;
  return { background, foreground: theme.text, cursor: theme.accent, cursorAccent: theme.bg, selectionBackground: `${theme.accent}44`, black: theme.bg, red: theme.red, green: theme.accent, yellow: theme.amber, blue: theme.name === 'Paper' ? '#275fa8' : '#94bfff', magenta: theme.name === 'Paper' ? '#824398' : '#c9acf0', cyan: theme.accent, white: theme.text, brightBlack: theme.muted, brightRed: theme.red, brightGreen: theme.accent, brightYellow: theme.amber, brightBlue: theme.name === 'Paper' ? '#275fa8' : '#94bfff', brightMagenta: theme.name === 'Paper' ? '#824398' : '#c9acf0', brightCyan: theme.accent, brightWhite: theme.text };
}

export function applyTheme(theme, opacity = 1) {
  for (const [key, value] of Object.entries(theme)) if (key !== 'name') document.documentElement.style.setProperty(`--${key}`, value);
  document.documentElement.style.setProperty('--opacity', opacity);
  document.documentElement.style.colorScheme = theme.name === 'Paper' ? 'light' : 'dark';
}
