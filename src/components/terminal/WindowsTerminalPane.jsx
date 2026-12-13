import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { RotateCw, Trash2 } from 'lucide-react';
import { isTauriEnv } from '../../lib/tauri';
import { openUrl } from '../../lib/serverActions';
import {
  clearPtyBuffer,
  clearPtySpawned,
  isPtySpawned,
  markPtySpawned,
  readPtyBuffer,
  resizePty,
  spawnPtySession,
  subscribePtyExit,
  subscribePtyOutput,
  writePty,
} from '../../lib/ptyStore';

function resolveTerminalTheme() {
  const isLight = document.documentElement.dataset.theme === 'light';
  if (isLight) {
    return {
      background: 'rgba(0, 0, 0, 0)',
      foreground: '#10211f',
      cursor: '#0c7d74',
      cursorAccent: '#f3f7f6',
      selectionBackground: 'rgba(12, 125, 116, 0.22)',
      black: '#1f2937',
      red: '#be123c',
      green: '#047857',
      yellow: '#b45309',
      blue: '#1d4ed8',
      magenta: '#7e22ce',
      cyan: '#0e7490',
      white: '#e5e7eb',
      brightBlack: '#6b7280',
      brightRed: '#e11d48',
      brightGreen: '#059669',
      brightYellow: '#d97706',
      brightBlue: '#2563eb',
      brightMagenta: '#9333ea',
      brightCyan: '#0891b2',
      brightWhite: '#10211f',
    };
  }
  return {
    background: 'rgba(0, 0, 0, 0)',
    foreground: '#e4ebe9',
    cursor: '#2ee0cc',
    cursorAccent: '#070a0c',
    selectionBackground: 'rgba(46, 224, 204, 0.24)',
    black: '#182124',
    red: '#f43f5e',
    green: '#10b981',
    yellow: '#f59e0b',
    blue: '#38bdf8',
    magenta: '#a78bfa',
    cyan: '#2ee0cc',
    white: '#d1d5db',
    brightBlack: '#6b7280',
    brightRed: '#fb7185',
    brightGreen: '#34d399',
    brightYellow: '#fbbf24',
    brightBlue: '#60a5fa',
    brightMagenta: '#c4b5fd',
    brightCyan: '#67e8f9',
    brightWhite: '#f9fafb',
  };
}

/** Vrai terminal interactif Windows (ConPTY + xterm.js) avec support complet clavier, couleurs ANSI, resize et copier-coller. */
export default function WindowsTerminalPane({
  session,
  isFocused = true,
  onStatusChange,
  onRestart,
  showTools = true,
}) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const [spawnError, setSpawnError] = useState(null);
  const [exitedCode, setExitedCode] = useState(null);
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const sessionId = session?.id;
  const sessionSeq = session?.seq;

  useEffect(() => {
    const container = hostRef.current;
    const currentSession = sessionRef.current;
    if (!container || !sessionId || !currentSession) return undefined;

    setSpawnError(null);
    setExitedCode(null);

    const term = new Terminal({
      allowTransparency: true,
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: "'Cascadia Code', 'Geist Mono', 'Consolas', 'Courier New', monospace",
      fontSize: 13,
      lineHeight: 1.35,
      scrollback: 10000,
      allowProposedApi: true,
      windowsMode: true,
      theme: resolveTerminalTheme(),
    });
    const fitAddon = new FitAddon();
    const linksAddon = new WebLinksAddon((_event, uri) => {
      openUrl(uri);
    });

    term.loadAddon(fitAddon);
    term.loadAddon(linksAddon);
    term.open(container);
    termRef.current = term;
    fitRef.current = fitAddon;

    const safeFit = () => {
      try {
        fitAddon.fit();
      } catch {
        /* Container might be zero-sized transiently. */
      }
    };
    safeFit();

    // Raccourcis clavier identiques à Windows Terminal (Ctrl+C intelligent, Ctrl+V, Ctrl+L)
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      if (ctrlOrMeta && event.shiftKey && event.key.toLowerCase() === 'c') {
        const selected = term.getSelection();
        if (selected) navigator.clipboard?.writeText?.(selected).catch(() => {});
        return false;
      }
      if (ctrlOrMeta && !event.shiftKey && event.key.toLowerCase() === 'c' && term.hasSelection()) {
        const selected = term.getSelection();
        if (selected) navigator.clipboard?.writeText?.(selected).catch(() => {});
        term.clearSelection();
        return false;
      }
      if (ctrlOrMeta && event.key.toLowerCase() === 'v') {
        navigator.clipboard
          ?.readText?.()
          .then((text) => {
            if (text) term.paste(text);
          })
          .catch(() => {});
        return false;
      }
      return true;
    });

    const buffered = readPtyBuffer(sessionId);
    if (buffered) {
      term.write(buffered);
    }

    const unsubOutput = subscribePtyOutput(sessionId, (data) => {
      term.write(data);
    });
    const unsubExit = subscribePtyExit(sessionId, (code) => {
      setExitedCode(code);
      const exitLabel = code == null ? '' : ` (code ${code})`;
      term.writeln(`\r\n\x1b[90m[Processus terminé${exitLabel}]\x1b[0m`);
      onStatusRef.current?.(sessionId, code && code !== 0 ? 'error' : 'stopped', code);
    });

    const inputDisposable = term.onData((data) => {
      writePty(sessionId, data).catch(() => {});
    });
    const resizeDisposable = term.onResize(({ cols, rows }) => {
      resizePty(sessionId, cols, rows).catch(() => {});
    });

    let resizeFrame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        safeFit();
      });
    });
    observer.observe(container);

    const themeObserver = new MutationObserver(() => {
      term.options.theme = resolveTerminalTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    let cancelled = false;
    if (!isPtySpawned(sessionId)) {
      const startPty = async () => {
        if (!isTauriEnv()) {
          term.writeln('\x1b[36mSprint · Aperçu navigateur\x1b[0m');
          term.writeln(
            'Le vrai terminal Windows (PowerShell / CMD via ConPTY) fonctionne dans l’application desktop Sprint.',
          );
          if (currentSession.cwd) {
            term.writeln(`\x1b[90mDossier cible : ${currentSession.cwd}\x1b[0m`);
          }
          return;
        }
        try {
          markPtySpawned(sessionId);
          await spawnPtySession({
            sessionId,
            shellId: currentSession.shellId,
            cwd: currentSession.cwd,
            cols: term.cols,
            rows: term.rows,
          });
          if (!cancelled) {
            onStatusRef.current?.(sessionId, 'running', null);
          }
        } catch (err) {
          clearPtySpawned(sessionId);
          if (!cancelled) {
            const msg = String(err?.message || err || 'Erreur inconnue');
            setSpawnError(msg);
            onStatusRef.current?.(sessionId, 'error', 1);
          }
        }
      };
      startPty();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(resizeFrame);
      observer.disconnect();
      themeObserver.disconnect();
      inputDisposable.dispose();
      resizeDisposable.dispose();
      unsubOutput();
      unsubExit();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [sessionId, sessionSeq]);

  useEffect(() => {
    if (isFocused) {
      termRef.current?.focus();
    }
  }, [isFocused]);

  const handleContextMenu = (event) => {
    event.preventDefault();
    const term = termRef.current;
    if (!term) return;
    if (term.hasSelection()) {
      const selected = term.getSelection();
      if (selected) navigator.clipboard?.writeText?.(selected).catch(() => {});
      term.clearSelection();
      return;
    }
    navigator.clipboard
      ?.readText?.()
      .then((text) => {
        if (text) term.paste(text);
      })
      .catch(() => {});
  };

  const handleClear = () => {
    clearPtyBuffer(session.id);
    termRef.current?.clear();
    termRef.current?.focus();
  };

  return (
    <div className="win-terminal-pane">
      {showTools && (
        <div className="win-terminal-bar">
          <span className="win-terminal-meta" title={session.cwd || ''}>
            <strong>{session.shellLabel || session.name}</strong>
            {session.cwd && <span className="win-terminal-cwd">{session.cwd}</span>}
          </span>
          <div className="win-terminal-bar-actions">
            {(exitedCode !== null || session.state !== 'running') && (
              <button
                type="button"
                className="quiet-button"
                onClick={() => onRestart?.(session.id)}
                title="Relancer ce terminal"
              >
                <RotateCw size={12} />
                <span>Relancer</span>
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={handleClear}
              title="Effacer l'écran du terminal"
              aria-label="Effacer le terminal"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      )}

      {spawnError && (
        <div className="win-terminal-error" role="alert">
          {spawnError}
        </div>
      )}

      <div
        ref={hostRef}
        className="win-terminal-host"
        onContextMenu={handleContextMenu}
        onClick={() => termRef.current?.focus()}
      />
    </div>
  );
}
