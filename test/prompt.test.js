import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const integration = fileURLToPath(new URL('../shell/integration.zsh', import.meta.url));
function prompt(setup, override = '') {
  const result = spawnSync('/bin/zsh', ['-dfc', `
    _cmdomen_tui=1
    ${setup}
    PROMPT='custom> '; RPROMPT='custom-right'
    source "$1"
    print -r -- "RESULT:$PROMPT|$RPROMPT"
  `, 'test', integration], { encoding: 'utf8', env: { ...process.env, CMDOMEN_NATIVE_PROMPT: override } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('RESULT:')[1].trimEnd();
}

test('known prompt themes are detected and explicit native prompt overrides win', () => {
  for (const setup of ['p10k() { :; }', 'prompt_powerlevel9k_setup() { :; }', 'starship_precmd() { :; }',
    'STARSHIP_SHELL=zsh', 'ZSH_THEME=robbyrussell', 'prompt_pure_setup() { :; }']) {
    assert.equal(prompt(setup), 'custom> |custom-right', setup);
    assert.doesNotMatch(prompt(setup, '0'), /custom>/, setup);
  }
  assert.equal(prompt('', '1'), 'custom> |custom-right');
  assert.doesNotMatch(prompt(''), /custom>/);
});
