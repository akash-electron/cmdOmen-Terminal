export function destructiveCommand(command) {
  if (typeof command !== 'string' || /[\x00-\x1f\x7f]/.test(command)) return 'Command contains control characters';
  const normalized = command.replaceAll('\\', '').replace(/["']/g, '');
  if (/(?:^|[\s;&|(/])(?:\w+\/)*(?:rm|sudo|doas|dd|mkfs(?:\.[\w-]+)?|diskutil|shutdown|reboot)(?=$|[\s;&|)])/i.test(normalized)) return 'This command can remove data, change disks, or use administrator access';
  if (/\bgit\b[^;&|]*\bpush\b[^;&|]*(?:--force(?:-with-lease|-if-includes)?\b|(?:^|\s)-[a-z]*f[a-z]*\b)/i.test(normalized)) return 'This command can overwrite remote Git history';
  if (/\bchmod\b[^;&|]*(?:-\w*R|--recursive)/.test(normalized)) return 'This command recursively changes permissions';
  if (/\bgit\b[^;&|]*\b(?:reset\b[^;&|]*--hard|clean\b[^;&|]*-[a-z]*f)/i.test(normalized)) return 'This command can discard working files';
  if (/(?:>|\bof\s*=)\s*\/dev\//i.test(normalized)) return 'This command writes to a device';
  if (/\b(?:curl|wget)\b[^;]*\|\s*(?:sh|bash|zsh)\b/i.test(normalized)) return 'This command executes a downloaded script';
  return '';
}

export function parsePlan(value) {
  const plain = value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let result;
  try { result = JSON.parse(plain); } catch { throw new Error('AI did not return a valid plan. Ask again with a smaller request.'); }
  if (!Array.isArray(result.steps) || !result.steps.length || result.steps.length > 12) throw new Error('A plan needs 1–12 commands');
  return result.steps.map((step) => {
    if (typeof step.command !== 'string' || !step.command.trim() || step.command.length > 12000 || /[\x00-\x1f\x7f]/.test(step.command)) throw new Error('Every plan step must be a single command line');
    return { command: step.command.trim(), explanation: typeof step.explanation === 'string' ? step.explanation.slice(0, 1200) : '', status: 'pending' };
  });
}
