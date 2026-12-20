import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, Clipboard, Loader2, Play, RotateCcw } from 'lucide-react';
import SettingRow from '../../components/ui/SettingRow';
import McpMark from '../../components/ui/McpMark';
import { MCP_CLIENT_PRESETS } from '../../lib/mcpSnippets';
import { triggerToast } from '../../lib/toastBus';
import { APP_VERSION } from '../../lib/updates';
import { isTauriEnv } from '../../lib/tauri';

export default function IntegrationsSettings({
  projects = [],
  settings,
  toggleSetting,
  configDirPath,
  handleOpenConfigDir,
  handleExportConfig,
  handleImportConfig,
  onRequestReset,
}) {
  const [serverPath, setServerPath] = useState(null);
  const [mcpStatus, setMcpStatus] = useState(null);
  const [testingMcp, setTestingMcp] = useState(false);
  const [lastTest, setLastTest] = useState(null);
  const [copiedPreset, setCopiedPreset] = useState(null);
  const [diagCopied, setDiagCopied] = useState(false);
  const copyTimer = useRef(null);
  const diagTimer = useRef(null);

  useEffect(
    () => () => {
      clearTimeout(copyTimer.current);
      clearTimeout(diagTimer.current);
    },
    [],
  );

  const loadMcpStatus = async () => {
    try {
      const path = await invoke('mcp_server_path_cmd');
      setServerPath(typeof path === 'string' ? path : '');
    } catch {
      setServerPath('');
    }
    if (!isTauriEnv()) return;
    try {
      const status = await invoke('get_mcp_status_cmd');
      if (status && typeof status === 'object') {
        setMcpStatus(status);
        if (status.serverPath) setServerPath(status.serverPath);
      }
    } catch {
      /* Older mock without get_mcp_status_cmd */
    }
  };

  useEffect(() => {
    loadMcpStatus();
  }, [settings?.mcp_bridge_enabled, settings?.mcp_allow_control]);

  const copyPreset = async (preset) => {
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
      await navigator.clipboard.writeText(preset.build(resolvedPath));
      setCopiedPreset(preset.id);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedPreset(null), 1800);
      triggerToast({
        title: 'Configuration MCP copiée',
        message: preset.hint,
        type: 'success',
      });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };

  const runMcpTest = async () => {
    if (!isTauriEnv()) {
      triggerToast({
        title: 'Test MCP indisponible',
        message: 'Le test du serveur MCP nécessite l’application desktop Sprint.',
        type: 'info',
      });
      return;
    }
    setTestingMcp(true);
    try {
      const result = await invoke('test_mcp_server_cmd');
      setLastTest(result || null);
      if (result?.ok) {
        const modeLabel = result.mode === 'live' ? 'pont en direct' : 'mode hors ligne';
        triggerToast({
          title: 'Serveur MCP opérationnel',
          message: `${result.toolsCount} outils prêts · ${modeLabel} · ${result.latencyMs} ms.`,
          type: 'success',
        });
      } else {
        triggerToast({
          title: 'Échec du test MCP',
          message: result?.error || 'Le serveur MCP n’a pas répondu.',
          type: 'error',
        });
      }
      await loadMcpStatus();
    } catch (error) {
      setLastTest({ ok: false, error: String(error) });
      triggerToast({ title: 'Échec du test MCP', message: String(error), type: 'error' });
    } finally {
      setTestingMcp(false);
    }
  };

  const copyDiagnostic = async () => {
    try {
      const report = isTauriEnv()
        ? await invoke('get_diagnostic_report_cmd')
        : `Sprint v${APP_VERSION}\nMode : aperçu navigateur`;
      await navigator.clipboard.writeText(String(report));
      setDiagCopied(true);
      clearTimeout(diagTimer.current);
      diagTimer.current = setTimeout(() => setDiagCopied(false), 1800);
      triggerToast({
        title: 'Rapport de diagnostic copié',
        message: 'Aucune variable secrète ni chemin privé n’est inclus.',
        type: 'success',
      });
    } catch (error) {
      triggerToast({ title: 'Copie impossible', message: String(error), type: 'error' });
    }
  };

  const totalServers = projects.reduce((count, project) => count + (project.servers || []).length, 0);
  const bridgeActive = Boolean(mcpStatus?.bridgeRunning);
  const mcpStatusText = mcpStatus
    ? bridgeActive
      ? `Pont local actif · 127.0.0.1:${mcpStatus.bridgePort}${mcpStatus.nodeVersion ? ` · Node ${mcpStatus.nodeVersion}` : ''}${mcpStatus.requestCount ? ` · ${mcpStatus.requestCount} req.` : ''}`
      : 'Mode hors ligne uniquement (catalogue projects.json)'
    : 'Serveur MCP local prêt à être connecté à vos assistants IA.';

  return (
    <>
      <section className="settings-group first-group">
        <h3>Connecter une IA (MCP)</h3>
        <p className="settings-help">
          Permet à Claude, Cursor, Antigravity ou VS Code d’inspecter vos projets, lire les erreurs et piloter vos serveurs sans jamais lire vos secrets .env.
        </p>

        <SettingRow
          title={
            <span className="inline-flex items-center gap-2">
              <McpMark
                size={28}
                state={lastTest?.ok === false ? 'error' : testingMcp || bridgeActive ? 'working' : 'idle'}
                color={lastTest?.ok === false ? 'coral' : 'sprint'}
                interactive
              />
              <span>Serveur MCP Sprint</span>
              {mcpStatus && (
                <span className={`mcp-status-pill${bridgeActive ? ' is-live' : ''}`}>
                  {bridgeActive ? 'En direct' : 'Hors ligne'}
                </span>
              )}
            </span>
          }
          description={mcpStatusText}
        >
          <button
            type="button"
            className="btn"
            disabled={testingMcp}
            onClick={runMcpTest}
            title="Lance mcp/server.mjs avec Node.js pour vérifier que le serveur MCP et le pont local répondent."
          >
            {testingMcp ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
            Tester
          </button>
        </SettingRow>
        {lastTest && (
          <p className={`text-xs py-2 ${lastTest.ok ? 'text-[var(--color-emerald-400)]' : 'text-[var(--danger)]'}`} role="status">
            {lastTest.ok
              ? `Dernier test réussi : ${lastTest.toolsCount} outils vérifiés (${lastTest.mode === 'live' ? 'pont en direct' : 'hors ligne'}) en ${lastTest.latencyMs} ms.`
              : `Échec du test : ${lastTest.error || 'aucune réponse.'}`}
          </p>
        )}

        <div className="mcp-presets-block">
          <div className="text-[13px] font-medium text-[var(--text-hi)]">Copier la configuration</div>
          <p className="text-xs text-[var(--text-mid)] mt-1">
            Le bloc <strong>MCP</strong> fonctionne directement dans Claude Desktop, Cursor, Antigravity et Windsurf. VS Code et CLI utilisent un format dédié.
          </p>
          <div className="mcp-presets-grid">
            {MCP_CLIENT_PRESETS.map((preset) => {
              const isCopied = copiedPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className="btn mcp-preset-btn"
                  onClick={() => copyPreset(preset)}
                  aria-live="polite"
                  title={preset.hint}
                >
                  {isCopied ? <Check size={14} /> : preset.id === 'universal' ? <McpMark /> : null}
                  <span>{isCopied ? 'Copié' : preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <SettingRow
          title="Pont MCP local en direct"
          description="Autorise le serveur MCP à communiquer en temps réel avec Sprint sur 127.0.0.1 (logs, statut, ports)."
          checked={settings.mcp_bridge_enabled !== false}
          onToggle={(value) => toggleSetting('mcp_bridge_enabled', value)}
        />
        <SettingRow
          title="Autoriser le contrôle des serveurs par l’IA"
          description="Permet de démarrer, arrêter, redémarrer ou libérer un port via MCP. Désactivez pour un mode lecture seule."
          checked={settings.mcp_allow_control !== false}
          onToggle={(value) => toggleSetting('mcp_allow_control', value)}
        />
      </section>

      <section className="settings-group">
        <h3>Sauvegardes & fichiers</h3>
        <SettingRow title="Dossier de configuration" description={configDirPath}>
          <button type="button" className="btn" onClick={handleOpenConfigDir}>
            Ouvrir le dossier
          </button>
        </SettingRow>
        <SettingRow
          title="Exporter les projets"
          description="Télécharger la configuration des projets au format JSON."
        >
          <button type="button" className="btn" onClick={handleExportConfig}>
            Exporter
          </button>
        </SettingRow>
        <SettingRow
          title="Restaurer une sauvegarde"
          description="Remplacer la liste de projets par une sauvegarde JSON."
        >
          <label className="btn">
            Importer
            <input
              aria-label="Importer une sauvegarde"
              type="file"
              accept=".json"
              onChange={handleImportConfig}
              className="sr-only"
            />
          </label>
        </SettingRow>
        <p className="settings-note">
          {projects.length} {projects.length === 1 ? 'projet enregistré' : 'projets enregistrés'} ·{' '}
          {totalServers} {totalServers === 1 ? 'serveur configuré' : 'serveurs configurés'}
        </p>
      </section>

      <section className="settings-group">
        <h3>Support & maintenance</h3>
        <SettingRow
          title="Rapport de diagnostic"
          description="Copie un résumé technique anonymisé (version, plateforme, incidents) pour signaler un problème."
        >
          <button type="button" className="btn" onClick={copyDiagnostic} aria-live="polite">
            {diagCopied ? <Check size={15} /> : <Clipboard size={15} />}
            {diagCopied ? 'Copié' : 'Copier'}
          </button>
        </SettingRow>
        <SettingRow
          title="Réinitialiser les paramètres"
          description="Restaurer les préférences d’affichage, du tableau de bord et du système. Vos projets sont conservés."
        >
          <button type="button" className="quiet-button" onClick={onRequestReset}>
            <RotateCcw size={14} />
            Réinitialiser
          </button>
        </SettingRow>
      </section>
    </>
  );
}
