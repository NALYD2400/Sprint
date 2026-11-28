import React, { useEffect, useRef, useState } from 'react';
import SettingRow from '../../components/ui/SettingRow';
import { invoke } from '@tauri-apps/api/core';
import { Check } from 'lucide-react';
import { APP_VERSION, GITHUB_REPO } from '../../lib/updates';
import McpMark from '../../components/ui/McpMark';
import { universalMcpSnippet } from '../../lib/mcpSnippets';
import { triggerToast } from '../../lib/toastBus';

export default function AboutSettings({ onOpenUpdateModal }) {
  const [serverPath, setServerPath] = useState(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(null);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  useEffect(() => {
    let cancelled = false;
    invoke('mcp_server_path_cmd')
      .then((path) => {
        if (!cancelled) setServerPath(typeof path === 'string' ? path : '');
      })
      .catch(() => {
        if (!cancelled) setServerPath('');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const copyMcp = async () => {
    let resolvedPath = serverPath;
    if (resolvedPath === null) {
      try {
        const path = await invoke('mcp_server_path_cmd');
        resolvedPath = typeof path === 'string' ? path : '';
        setServerPath(resolvedPath);
      } catch {
        resolvedPath = '';
        setServerPath('');
      }
    }
    if (!resolvedPath) {
      triggerToast({
        title: 'Serveur MCP introuvable',
        message: 'Le fichier mcp/server.mjs est introuvable.',
        type: 'error',
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(universalMcpSnippet(resolvedPath));
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
      triggerToast({
        title: 'Configuration MCP copiée',
        message: 'Collez-la dans les réglages MCP de votre outil d’IA.',
        type: 'success',
      });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };

  return (
    <>
      <SettingRow title="Sprint" description={'Version ' + APP_VERSION}>
        <button className="btn" onClick={onOpenUpdateModal}>
          Mises à jour
        </button>
      </SettingRow>
      <SettingRow title="Code source" description="Le projet et ses versions, sur GitHub.">
        <button
          className="btn"
          onClick={() =>
            invoke('open_browser', {
              url: `https://github.com/${GITHUB_REPO}`,
            })
          }
        >
          GitHub
        </button>
      </SettingRow>
      <SettingRow
        title="Connecter une IA"
        description="Copie la configuration MCP universelle compatible avec tous vos outils d’IA."
      >
        <button type="button" className="btn" onClick={copyMcp} aria-live="polite">
          {copied ? <Check size={15} /> : <McpMark />}
          {copied ? 'Copié' : 'MCP'}
        </button>
      </SettingRow>
    </>
  );
}
