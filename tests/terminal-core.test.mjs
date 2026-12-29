// Zero-dependency Node tests for web/terminal-core.js (UMD pure logic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Core = require(path.join(here, '..', 'web', 'terminal-core.js'));

test('COMMAND_NAMES and helpEntries cover the exact six requested commands', () => {
  assert.deepEqual(Core.COMMAND_NAMES, ['help', 'discord', 'download', 'clear', 'primecode', 'fetchstatus']);
  const entries = Core.helpEntries();
  assert.equal(entries.length, 6);
  for (const name of Core.COMMAND_NAMES) {
    assert.ok(entries.some((e) => e.usage === name || e.usage.startsWith(name + ' ')), `help missing ${name}`);
  }
});

test('resolveCommand handles all six commands, aliases, casing and download arguments', () => {
  assert.deepEqual(Core.resolveCommand('help'), { action: 'help' });
  assert.deepEqual(Core.resolveCommand('  HELP  '), { action: 'help' });
  assert.deepEqual(Core.resolveCommand('discord'), { action: 'discord' });
  assert.deepEqual(Core.resolveCommand('clear'), { action: 'clear' });
  assert.deepEqual(Core.resolveCommand('primecode'), { action: 'primecode' });
  assert.deepEqual(Core.resolveCommand('fetchstatus'), { action: 'fetchstatus' });
  assert.deepEqual(Core.resolveCommand('status'), { action: 'fetchstatus' });

  assert.deepEqual(Core.resolveCommand('download fsh'), { action: 'download', target: 'fsh' });
  assert.deepEqual(Core.resolveCommand('download FSH'), { action: 'download', target: 'fsh' });
  assert.deepEqual(Core.resolveCommand('download fshroot'), { action: 'download', target: 'fsh' });
  assert.deepEqual(Core.resolveCommand('download obnoxia'), { action: 'download', target: 'obnoxia' });
  assert.deepEqual(Core.resolveCommand('  Download   Obnoxia  '), { action: 'download', target: 'obnoxia' });

  assert.deepEqual(Core.resolveCommand('download'), { action: 'download-usage' });
  assert.deepEqual(Core.resolveCommand('download unknown'), { action: 'download-usage', badArg: 'unknown' });
  assert.deepEqual(Core.resolveCommand('notacommand'), { action: 'unknown', input: 'notacommand' });
  assert.deepEqual(Core.resolveCommand(''), { action: 'empty' });
  assert.deepEqual(Core.resolveCommand('   '), { action: 'empty' });
  assert.deepEqual(Core.resolveCommand(null), { action: 'empty' });
});

test('resolveDownloadTarget normalizes accepted names only', () => {
  assert.equal(Core.resolveDownloadTarget('fsh'), 'fsh');
  assert.equal(Core.resolveDownloadTarget('fshRoot'), 'fsh');
  assert.equal(Core.resolveDownloadTarget('obnoxia'), 'obnoxia');
  assert.equal(Core.resolveDownloadTarget('apk'), null);
  assert.equal(Core.resolveDownloadTarget(''), null);
});

test('completeInput completes single matches and lists multiple matches', () => {
  assert.deepEqual(Core.completeInput('hel'), { value: 'help ', matches: ['help'] });
  assert.deepEqual(Core.completeInput('fetch'), { value: 'fetchstatus ', matches: ['fetchstatus'] });
  assert.deepEqual(Core.completeInput('d'), { value: 'd', matches: ['discord', 'download'] });
  assert.deepEqual(Core.completeInput('do'), { value: 'download ', matches: ['download'] });
  assert.deepEqual(Core.completeInput('download ob'), { value: 'download obnoxia ', matches: ['obnoxia'] });
  assert.deepEqual(Core.completeInput('download f'), { value: 'download fsh ', matches: ['fsh'] });

  const blank = Core.completeInput('');
  assert.deepEqual(blank.matches, Core.COMMAND_NAMES);
  assert.deepEqual(Core.completeInput('download ').matches, ['download fsh', 'download obnoxia']);
});

test('normalizeConfig merges Blood terminal config (array downloads) and keeps defaults as fallback', () => {
  const bloodCfg = {
    discord_url: 'https://discord.gg/Ed6syctmqG',
    primecode_url: 'https://getprimecode.pages.dev',
    downloads: [
      { key: 'fsh', label: 'fsh Root source', repo: 'projectvantaz/fshRoot', zip_url: 'https://github.com/projectvantaz/fshRoot/archive/refs/heads/main.zip' },
      { key: 'obnoxia', label: 'Obnoxia source', repo: 'projectvantaz/obnoxia', zip_url: 'https://github.com/projectvantaz/obnoxia/archive/refs/heads/main.zip' },
    ],
  };
  const norm = Core.normalizeConfig(bloodCfg);
  assert.equal(norm.discordUrl, 'https://discord.gg/Ed6syctmqG');
  assert.equal(norm.primecodeUrl, 'https://getprimecode.pages.dev');
  assert.equal(norm.downloads.fsh.zip_url, 'https://github.com/projectvantaz/fshRoot/archive/refs/heads/main.zip');
  assert.equal(norm.downloads.obnoxia.zip_url, 'https://github.com/projectvantaz/obnoxia/archive/refs/heads/main.zip');
  assert.equal(norm.downloads.fsh.repo, 'projectvantaz/fshRoot');
  assert.equal(norm.downloads.obnoxia.repo, 'projectvantaz/obnoxia');

  const fallback = Core.normalizeConfig(null);
  assert.equal(fallback.discordUrl, 'https://discord.gg/Ed6syctmqG');
  assert.equal(fallback.primecodeUrl, 'https://getprimecode.pages.dev');
  assert.equal(fallback.downloads.fsh.zip_url, 'https://github.com/projectvantaz/fshRoot/archive/refs/heads/main.zip');
  assert.equal(fallback.downloads.obnoxia.zip_url, 'https://github.com/projectvantaz/obnoxia/archive/refs/heads/main.zip');
});
