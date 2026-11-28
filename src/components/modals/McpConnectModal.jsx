import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { X } from 'lucide-react';
import Modal from '../ui/Modal';
import { triggerToast } from '../../lib/toastBus';
import { universalMcpSnippet } from '../../lib/mcpSnippets';
import McpMark from '../ui/McpMark';

export { McpMark };

export default function McpConnectModal({ isOpen, onClose }) {
  const [serverPath, setServerPath] = useState(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(null);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  useEffect(() => {
    if (!isOpen) return undefined;
    setCopied(false);
    setServerPath(null);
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
  }, [isOpen]);

  const snippet = serverPath ? universalMcpSnippet(serverPath) : '';
  const snippetText = serverPath
    ? snippet
    : serverPath === ''
      ? 'Le fichier mcp/server.mjs est introuvable.'
      : 'Recherche du serveur local…';

  const copy = async () => {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} maxWidth="max-w-xl" labelledBy="mcp-connect-title">
      <div className="mcp-connect">
        <div className="mcp-connect-head">
          <McpMark large />
          <h2 id="mcp-connect-title">MCP</h2>
          <button type="button" className="icon-button mcp-connect-close" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>
        <p className="mcp-connect-hint">Configuration MCP universelle à coller dans votre outil d’IA.</p>
        <pre className="mcp-connect-snippet" aria-label="Configuration à copier">{snippetText}</pre>
        <div className="mcp-connect-actions">
          <button type="button" className="btn mcp-connect-copy" onClick={copy} disabled={!snippet} aria-live="polite">
            {copied ? 'Copié' : 'Copier'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
