/* Vanta's Profile — pure terminal command parsing, completion & help metadata (browser + Node tests). */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VantaTerminalCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var COMMAND_NAMES = ['help', 'discord', 'download', 'clear', 'primecode', 'fetchstatus'];
  var DOWNLOAD_TARGETS = ['fsh', 'obnoxia'];

  var DEFAULT_CONFIG = {
    discord_url: 'https://discord.gg/Ed6syctmqG',
    primecode_url: 'https://getprimecode.pages.dev',
    downloads: {
      fsh: {
        label: 'fsh Root',
        repo: 'projectvantaz/fshRoot',
        zip_url: 'https://github.com/projectvantaz/fshRoot/archive/refs/heads/main.zip'
      },
      obnoxia: {
        label: 'Obnoxia',
        repo: 'projectvantaz/obnoxia',
        zip_url: 'https://github.com/projectvantaz/obnoxia/archive/refs/heads/main.zip'
      }
    }
  };

  function helpEntries() {
    return [
      { usage: 'help', desc: 'list available commands' },
      { usage: 'discord', desc: 'redirect to discord.gg/Ed6syctmqG' },
      { usage: 'download <fsh|obnoxia>', desc: 'download project source zip from github' },
      { usage: 'clear', desc: 'clear terminal output' },
      { usage: 'primecode', desc: 'redirect to getprimecode.pages.dev' },
      { usage: 'fetchstatus', desc: 'fetch live website status' }
    ];
  }

  function normalizeDownloads(rawDownloads) {
    var out = {
      fsh: Object.assign({}, DEFAULT_CONFIG.downloads.fsh),
      obnoxia: Object.assign({}, DEFAULT_CONFIG.downloads.obnoxia)
    };
    if (Array.isArray(rawDownloads)) {
      for (var i = 0; i < rawDownloads.length; i++) {
        var d = rawDownloads[i];
        if (!d || typeof d !== 'object') continue;
        var key = String(d.key || '').toLowerCase();
        var target = key === 'fsh' || key === 'fshroot' ? 'fsh' : (key === 'obnoxia' ? 'obnoxia' : null);
        if (target && typeof d.zip_url === 'string' && d.zip_url) {
          out[target] = {
            label: typeof d.label === 'string' && d.label ? d.label : out[target].label,
            repo: typeof d.repo === 'string' && d.repo ? d.repo : out[target].repo,
            zip_url: d.zip_url
          };
        }
      }
    } else if (rawDownloads && typeof rawDownloads === 'object') {
      for (var t = 0; t < DOWNLOAD_TARGETS.length; t++) {
        var k = DOWNLOAD_TARGETS[t];
        var item = rawDownloads[k];
        if (item && typeof item.zip_url === 'string' && item.zip_url) {
          out[k] = {
            label: item.label || out[k].label,
            repo: item.repo || out[k].repo,
            zip_url: item.zip_url
          };
        }
      }
    }
    return out;
  }

  function normalizeConfig(siteTerminal) {
    var src = siteTerminal && typeof siteTerminal === 'object' ? siteTerminal : {};
    return {
      discordUrl: typeof src.discord_url === 'string' && src.discord_url ? src.discord_url : DEFAULT_CONFIG.discord_url,
      primecodeUrl: typeof src.primecode_url === 'string' && src.primecode_url ? src.primecode_url : DEFAULT_CONFIG.primecode_url,
      downloads: normalizeDownloads(src.downloads)
    };
  }

  function resolveDownloadTarget(arg) {
    var a = String(arg || '').trim().toLowerCase();
    if (a === 'fsh' || a === 'fshroot' || a === 'fsh-root') return 'fsh';
    if (a === 'obnoxia') return 'obnoxia';
    return null;
  }

  function resolveCommand(rawInput) {
    var raw = String(rawInput == null ? '' : rawInput).trim();
    if (!raw) return { action: 'empty' };
    var parts = raw.split(/\s+/);
    var name = parts[0].toLowerCase();
    var rest = parts.slice(1);

    switch (name) {
      case 'help':
      case '?':
        return { action: 'help' };
      case 'clear':
      case 'cls':
        return { action: 'clear' };
      case 'discord':
        return { action: 'discord' };
      case 'primecode':
        return { action: 'primecode' };
      case 'fetchstatus':
      case 'status':
        return { action: 'fetchstatus' };
      case 'download': {
        if (rest.length === 0) return { action: 'download-usage' };
        var target = resolveDownloadTarget(rest[0]);
        if (!target) return { action: 'download-usage', badArg: rest[0] };
        return { action: 'download', target: target };
      }
      default:
        return { action: 'unknown', input: name };
    }
  }

  function completeInput(value) {
    var raw = String(value || '');
    var trimmedLeft = raw.replace(/^\s+/, '');
    if (!trimmedLeft) return { value: raw, matches: COMMAND_NAMES.slice() };

    var tokens = trimmedLeft.split(/\s+/);
    var endsWithSpace = /\s$/.test(trimmedLeft);

    if (tokens.length === 1 && !endsWithSpace) {
      var prefix = tokens[0].toLowerCase();
      var matches = COMMAND_NAMES.filter(function (c) { return c.indexOf(prefix) === 0; });
      if (matches.length === 1) {
        return { value: matches[0] + ' ', matches: matches };
      }
      return { value: raw, matches: matches };
    }

    if (tokens[0].toLowerCase() === 'download' && (tokens.length === 1 || tokens.length === 2)) {
      var partial = tokens.length === 2 && !endsWithSpace ? tokens[1].toLowerCase() : '';
      var targetMatches = DOWNLOAD_TARGETS.filter(function (t) { return t.indexOf(partial) === 0; });
      if (targetMatches.length === 1) {
        return { value: 'download ' + targetMatches[0] + ' ', matches: targetMatches };
      }
      return { value: raw, matches: targetMatches.map(function (t) { return 'download ' + t; }) };
    }

    return { value: raw, matches: [] };
  }

  return {
    COMMAND_NAMES: COMMAND_NAMES,
    DOWNLOAD_TARGETS: DOWNLOAD_TARGETS,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    helpEntries: helpEntries,
    normalizeConfig: normalizeConfig,
    resolveDownloadTarget: resolveDownloadTarget,
    resolveCommand: resolveCommand,
    completeInput: completeInput
  };
});
