/* Vanta's Profile — interactive Vanta Terminal (help, discord, download, clear, primecode, fetchstatus). */
(function () {
  'use strict';

  var BANNER = '$ Vanta Terminal (Run help)';
  var MAX_LINES = 200;

  function boot() {
    var Core = window.VantaTerminalCore;
    if (!Core) return;

    var section = document.getElementById('terminalSection');
    var output = document.getElementById('terminalOutput');
    var input = document.getElementById('terminalInput');
    var form = document.getElementById('terminalForm');
    var badgeEl = document.getElementById('terminalStatus');
    if (!section || !output || !input || !form) return;

    var site = window.__VANTA_SITE__ || {};
    var cfg = Core.normalizeConfig(site.terminal);

    var commandHistory = [];
    var historyIndex = -1;
    var draftValue = '';
    var lastAction = { type: 'init' };
    var statusRunning = false;
    var badgeTimer = null;
    var lastTabValue = null;

    function setBadge(text, revertMs) {
      if (!badgeEl) return;
      badgeEl.textContent = text;
      if (badgeTimer !== null) {
        window.clearTimeout(badgeTimer);
        badgeTimer = null;
      }
      if (revertMs && revertMs > 0) {
        badgeTimer = window.setTimeout(function () {
          badgeEl.textContent = statusRunning ? 'checking' : 'ready';
        }, revertMs);
      }
    }

    function scrollBottom() {
      output.scrollTop = output.scrollHeight;
    }

    function appendLine(text, kind) {
      var line = document.createElement('div');
      line.className = 'term-line term-' + (kind || 'out');
      line.textContent = String(text);
      output.appendChild(line);
      while (output.children.length > MAX_LINES) {
        output.removeChild(output.firstChild);
      }
      scrollBottom();
      return line;
    }

    function appendHelpRow(usage, desc) {
      var line = document.createElement('div');
      line.className = 'term-line term-help-row';
      var u = document.createElement('span');
      u.className = 'term-strong';
      u.textContent = usage;
      var d = document.createElement('span');
      d.className = 'term-help-desc';
      d.textContent = desc;
      line.appendChild(u);
      line.appendChild(d);
      output.appendChild(line);
    }

    function appendLinkLine(prefix, url) {
      var line = document.createElement('div');
      line.className = 'term-line term-out';
      if (prefix) line.appendChild(document.createTextNode(prefix));
      var a = document.createElement('a');
      a.className = 'term-link';
      a.href = url;
      a.textContent = url;
      a.rel = 'noopener noreferrer';
      line.appendChild(a);
      output.appendChild(line);
      scrollBottom();
      return line;
    }

    function navigateTo(url) {
      window.location.assign(url);
    }

    function triggerDownload(url, filename) {
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(function () {
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 150);
    }

    function runHelp() {
      appendLine('available commands:', 'muted');
      var entries = Core.helpEntries();
      for (var i = 0; i < entries.length; i++) {
        appendHelpRow(entries[i].usage, '  —  ' + entries[i].desc);
      }
      appendLine('tip: tab completes commands · arrow keys browse history', 'muted');
    }

    function runDownloadUsage(badArg) {
      if (badArg) {
        appendLine('unknown download target: ' + badArg, 'warn');
      }
      appendLine('usage: download <fsh|obnoxia>', 'out');
      appendLine('  download fsh      downloads source zip of ' + cfg.downloads.fsh.repo, 'muted');
      appendLine('  download obnoxia  downloads source zip of ' + cfg.downloads.obnoxia.repo, 'muted');
      lastAction = { type: 'download-usage', badArg: badArg || null };
    }

    function runDownload(target) {
      var info = cfg.downloads[target];
      if (!info || !info.zip_url) {
        runDownloadUsage(target);
        return;
      }
      var repoName = (info.repo || 'repo').split('/').pop() || 'repo';
      var fileLabel = repoName + '-main.zip';
      lastAction = { type: 'download', target: target, url: info.zip_url, repo: info.repo, file: fileLabel };
      appendLine('downloading source: ' + info.repo + ' (' + fileLabel + ')', 'out');
      appendLinkLine('source zip -> ', info.zip_url);
      setBadge('download', 1600);
      triggerDownload(info.zip_url, fileLabel);
    }

    function runClear() {
      output.textContent = '';
      lastAction = { type: 'clear' };
      setBadge('cleared', 1200);
      scrollBottom();
    }

    function runFetchStatus() {
      if (statusRunning) {
        appendLine('status check already in progress...', 'muted');
        return Promise.resolve(lastAction);
      }
      statusRunning = true;
      setBadge('checking');
      var origin = window.location.origin;
      appendLine('fetching website status from ' + origin + '/ ...', 'muted');

      var t0 = performance.now();
      var isLocal = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';

      return fetch(origin + '/', { method: 'GET', cache: 'no-store' })
        .then(function (res) {
          return res.text().then(function (body) {
            var latencyMs = Math.round(performance.now() - t0);
            var brandOk = body.indexOf("Vanta's Profile") !== -1;
            var ok = res.ok && brandOk;
            var statusText = res.status + (res.statusText ? ' ' + res.statusText : '');
            appendLine('website: ' + (ok ? 'ONLINE' : 'DEGRADED') + ' · HTTP ' + statusText + ' · ' + latencyMs + ' ms', ok ? 'ok' : 'warn');
            appendLine('content check: ' + (brandOk ? "Vanta's Profile verified" : 'unexpected markup') + ' · network ' + (navigator.onLine ? 'online' : 'offline'), 'muted');

            var subUrl = isLocal ? '/api/health' : '/assets/site-data.json';
            return fetch(subUrl, { method: 'GET', cache: 'no-store' })
              .then(function (subRes) {
                if (isLocal && subRes.ok) {
                  return subRes.json().then(function (j) {
                    var apiOk = j && j.status === 'ok';
                    appendLine('api health: ' + (apiOk ? 'OK' : 'unexpected') + ' · service=' + ((j && j.service) || 'vanta') + ' (HTTP ' + subRes.status + ')', apiOk ? 'ok' : 'warn');
                    lastAction = { type: 'fetchstatus', ok: ok && apiOk, httpStatus: res.status, latencyMs: latencyMs, apiStatus: subRes.status, apiMode: 'blood-api' };
                  });
                }
                appendLine('site manifest: HTTP ' + subRes.status + ' (static hosting)', subRes.ok ? 'muted' : 'warn');
                lastAction = { type: 'fetchstatus', ok: ok && subRes.ok, httpStatus: res.status, latencyMs: latencyMs, apiStatus: subRes.status, apiMode: 'static' };
                return null;
              })
              .catch(function () {
                appendLine('api health: not reachable (site itself is still responding)', 'muted');
                lastAction = { type: 'fetchstatus', ok: ok, httpStatus: res.status, latencyMs: latencyMs, apiStatus: null, apiMode: 'unavailable' };
                return null;
              });
          });
        })
        .catch(function (err) {
          var msg = err && err.message ? err.message : 'request failed';
          appendLine('website: UNREACHABLE · ' + msg, 'warn');
          lastAction = { type: 'fetchstatus', ok: false, httpStatus: 0, latencyMs: Math.round(performance.now() - t0), error: msg };
        })
        .then(function () {
          statusRunning = false;
          setBadge('ready');
          return lastAction;
        });
    }

    function runCommand(rawInput, opts) {
      var raw = String(rawInput == null ? '' : rawInput).trim();
      var echo = !opts || opts.echo !== false;

      if (!raw) {
        if (echo) appendLine('$', 'cmd');
        lastAction = { type: 'empty' };
        return lastAction;
      }

      commandHistory.push(raw);
      if (commandHistory.length > 100) commandHistory.shift();
      historyIndex = commandHistory.length;
      draftValue = '';

      if (echo) appendLine('$ ' + raw, 'cmd');

      var cmd = Core.resolveCommand(raw);
      switch (cmd.action) {
        case 'help':
          lastAction = { type: 'help' };
          setBadge('ready');
          runHelp();
          break;
        case 'clear':
          runClear();
          break;
        case 'discord':
          lastAction = { type: 'redirect', target: 'discord', url: cfg.discordUrl };
          appendLinkLine('redirecting to ', cfg.discordUrl);
          setBadge('redirecting');
          navigateTo(cfg.discordUrl);
          break;
        case 'primecode':
          lastAction = { type: 'redirect', target: 'primecode', url: cfg.primecodeUrl };
          appendLinkLine('redirecting to ', cfg.primecodeUrl);
          setBadge('redirecting');
          navigateTo(cfg.primecodeUrl);
          break;
        case 'download-usage':
          runDownloadUsage(cmd.badArg);
          setBadge('usage', 1400);
          break;
        case 'download':
          runDownload(cmd.target);
          break;
        case 'fetchstatus':
          runFetchStatus();
          break;
        default:
          lastAction = { type: 'unknown', input: cmd.input };
          appendLine('command not found: ' + cmd.input + " (run 'help')", 'warn');
          setBadge('unknown cmd', 1400);
          break;
      }
      return lastAction;
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var value = input.value;
      input.value = '';
      lastTabValue = null;
      runCommand(value, { echo: true });
    });

    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (!commandHistory.length) return;
        if (historyIndex === commandHistory.length) draftValue = input.value;
        if (historyIndex > 0) historyIndex -= 1;
        input.value = commandHistory[historyIndex];
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (!commandHistory.length) return;
        if (historyIndex < commandHistory.length - 1) {
          historyIndex += 1;
          input.value = commandHistory[historyIndex];
        } else {
          historyIndex = commandHistory.length;
          input.value = draftValue;
        }
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        var res = Core.completeInput(input.value);
        if (res.value !== input.value) {
          input.value = res.value;
          lastTabValue = null;
        } else {
          if (lastTabValue === input.value && res.matches.length > 1) {
            appendLine('matches: ' + res.matches.join('  '), 'muted');
          }
          lastTabValue = input.value;
        }
      } else if (ev.key.length === 1 || ev.key === 'Backspace') {
        lastTabValue = null;
      }
    });

    // Clicking inside terminal focuses input, without hijacking link clicks or text selections.
    section.addEventListener('click', function (ev) {
      if (ev.target.closest('a, button')) return;
      var sel = window.getSelection && window.getSelection();
      if (sel && String(sel).length > 0) return;
      try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
    });

    var coarsePointer = false;
    try { coarsePointer = window.matchMedia('(pointer: coarse)').matches; } catch (_) {}

    var chipButtons = section.querySelectorAll('[data-term-run]');
    for (var i = 0; i < chipButtons.length; i++) {
      chipButtons[i].addEventListener('click', function (ev) {
        var btn = ev.currentTarget;
        var cmd = btn.getAttribute('data-term-run') || '';
        runCommand(cmd, { echo: true });
        if (!coarsePointer && document.activeElement !== input) {
          try { input.focus({ preventScroll: true }); } catch (_) {}
        }
      });
    }

    // Initial banner lines (also present server-rendered; avoid duplicating if Blood already rendered them).
    if (!output.children.length) {
      appendLine(BANNER, 'banner');
      appendLine('type help to list commands', 'muted');
    }
    input.value = '';
    historyIndex = commandHistory.length;

    window.VantaTerminal = {
      banner: BANNER,
      commands: Core.COMMAND_NAMES.slice(),
      run: function (cmd) { return runCommand(cmd, { echo: true }); },
      clear: runClear,
      getState: function () {
        var texts = [];
        for (var k = 0; k < output.children.length; k++) {
          texts.push(output.children[k].textContent || '');
        }
        var rect = section.getBoundingClientRect();
        return {
          lines: texts,
          lineCount: texts.length,
          commandHistory: commandHistory.slice(),
          historyIndex: historyIndex,
          lastAction: lastAction,
          statusRunning: statusRunning,
          inputValue: input.value,
          focused: document.activeElement === input,
          badge: badgeEl ? badgeEl.textContent : '',
          width: rect.width,
          height: rect.height
        };
      }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
