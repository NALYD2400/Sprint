import AboutSettings from './AboutSettings';
import IntegrationsSettings from './IntegrationsSettings';
import SystemSettings from './SystemSettings';
import SupervisionSettings from './SupervisionSettings';
import DashboardSettings from './DashboardSettings';
import AppearanceSettings from './AppearanceSettings';
import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Palette, Monitor, Plug, Info } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import SprintNavIcon from '../../components/layout/SprintNavIcon';
import { DEFAULT_PREFS } from '../../lib/prefs';
import { DEFAULT_DASHBOARD, dashboardPrefs } from '../../lib/dashboardPrefs';
import { triggerToast } from '../../lib/toastBus';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { applyAccent } from '../../lib/accent';
import {
  DEFAULT_SETTINGS,
  syncStoredSettings,
  loadStoredSettings,
  writeStoredSetting,
} from '../../lib/settingsStorage';

const SECTION_MAP = {
  appearance: 'interface',
  dashboard: 'interface',
  interface: 'interface',
  supervision: 'system',
  system: 'system',
  storage: 'integrations',
  integrations: 'integrations',
  about: 'about',
  help: 'about',
};

export default function SettingsView({
  projects = [],
  onOpenUpdateModal,
  reloadProjects,
  prefs,
  onPrefsChange,
  initialSection = 'interface',
}) {
  const [activeTab, setActiveTab] = useState(() => SECTION_MAP[initialSection] || 'interface');
  const contentRef = useRef(null);

  useEffect(() => {
    setActiveTab(SECTION_MAP[initialSection] || 'interface');
  }, [initialSection]);

  const [settings, setSettings] = useState(loadStoredSettings);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [configDirPath, setConfigDirPath] = useState('%APPDATA%/sprint');
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [saveState, setSaveState] = useState('');
  const saveQueue = useRef(Promise.resolve());
  const saveSequence = useRef(0);
  const savedTimerRef = useRef(null);

  useEffect(() => {
    let disposed = false;
    invoke('get_settings_cmd')
      .then((backendSettings) => {
        if (backendSettings && !disposed && !saveSequence.current) {
          setSettings((prev) => ({ ...prev, ...backendSettings }));
          applyAccent();
          syncStoredSettings(backendSettings);
        }
      })
      .catch(() => {});

    invoke('is_autostart_cmd')
      .then((enabled) => {
        if (!disposed) setSettings((prev) => ({ ...prev, autostart: !!enabled }));
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );

  const showAutoSaved = () => {
    setSavedSuccess(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setSavedSuccess(false), 2000);
  };

  const saveUpdatedSettings = (newSettings, silent = false) => {
    const sequence = ++saveSequence.current;
    setSettings(newSettings);
    setSaveState('saving');
    saveQueue.current = saveQueue.current
      .catch(() => {})
      .then(() => invoke('save_settings_cmd', { settings: newSettings }))
      .then(() => {
        syncStoredSettings(newSettings);
        if (sequence === saveSequence.current) {
          setSaveState('');
          if (!silent) showAutoSaved();
        }
      })
      .catch((error) => {
        if (sequence === saveSequence.current) setSaveState('error');
        triggerToast({
          title: 'Enregistrement impossible',
          message: String(error),
          type: 'error',
        });
      });
  };

  const handleUpdateShortcut = (value) => {
    invoke('register_global_shortcut_cmd', { shortcut: value })
      .then(() => {
        writeStoredSetting('global_shortcut', value);
        const updated = { ...settings, global_shortcut: value };
        saveUpdatedSettings(updated);
        triggerToast({
          title: 'Raccourci enregistré',
          message: `Nouveau raccourci global : ${value}`,
          type: 'success',
        });
      })
      .catch((e) => {
        triggerToast({
          title: 'Raccourci refusé',
          message: String(e),
          type: 'error',
        });
      });
  };

  const toggleAutoStart = async (val) => {
    try {
      await invoke('set_autostart_cmd', { enable: val });
      const updated = { ...settings, autostart: val };
      saveUpdatedSettings(updated);
      triggerToast({
        title: val ? 'Démarrage Windows activé' : 'Démarrage Windows désactivé',
        message: val
          ? 'Sprint se lancera automatiquement à la connexion.'
          : 'Sprint ne se lancera plus automatiquement.',
        type: 'info',
      });
    } catch (e) {
      triggerToast({
        title: 'Réglage système impossible',
        message: `Impossible de modifier le démarrage automatique : ${String(e)}`,
        type: 'error',
      });
    }
  };

  const handleOpenConfigDir = async () => {
    try {
      const path = await invoke('open_config_dir_cmd');
      setConfigDirPath(path);
      triggerToast({
        title: 'Dossier de configuration',
        message: 'Explorateur ouvert dans le dossier AppData/sprint',
        type: 'info',
      });
    } catch (e) {
      triggerToast({
        title: 'Explorateur',
        message: String(e),
        type: 'error',
      });
    }
  };

  const handleExportConfig = async () => {
    try {
      const currentProjects = await invoke('get_projects_cmd');
      const dataStr = JSON.stringify(currentProjects || [], null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sprint_config_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      triggerToast({
        title: 'Export réussi',
        message: 'Sauvegarde de vos projets téléchargée avec succès.',
        type: 'success',
      });
    } catch (e) {
      triggerToast({
        title: "Échec de l'export",
        message: String(e),
        type: 'error',
      });
    }
  };

  const handleImportConfig = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const importedData = JSON.parse(e.target.result);
        if (!Array.isArray(importedData)) {
          triggerToast({
            title: 'Format invalide',
            message: 'Le fichier ne contient pas une liste valide de projets Sprint.',
            type: 'error',
          });
          return;
        }
        if (
          importedData.some(
            (project) =>
              !project ||
              typeof project.id !== 'string' ||
              typeof project.name !== 'string' ||
              typeof project.root !== 'string' ||
              !Array.isArray(project.servers),
          )
        ) {
          throw new Error('Configuration invalide');
        }
        setPendingImport({ projects: importedData, name: file.name });
      } catch {
        triggerToast({
          title: "Échec de l'import",
          message: 'Impossible de lire le fichier JSON fourni.',
          type: 'error',
        });
      }
    };
    reader.readAsText(file);
  };

  const restoreImport = async () => {
    if (!pendingImport) return;
    try {
      await invoke('save_projects_cmd', { projects: pendingImport.projects });
      await reloadProjects?.();
      setPendingImport(null);
      triggerToast({
        title: 'Projets restaurés',
        message: 'La sauvegarde a été importée.',
        type: 'success',
      });
    } catch (reason) {
      triggerToast({ title: 'Restauration impossible', message: String(reason), type: 'error' });
    }
  };

  const executeResetDefaults = async () => {
    const def = { ...DEFAULT_SETTINGS };
    try {
      await invoke('register_global_shortcut_cmd', {
        shortcut: def.global_shortcut,
      });
      await invoke('set_autostart_cmd', { enable: false });
      await invoke('save_settings_cmd', { settings: def });
    } catch (error) {
      triggerToast({
        title: 'Réinitialisation incomplète',
        message: String(error),
        type: 'error',
      });
      return;
    }
    onPrefsChange({ ...DEFAULT_PREFS, dashboard: { ...DEFAULT_DASHBOARD } });
    setSettings(def);
    applyAccent();
    syncStoredSettings(def);
    showAutoSaved();
    setConfirmReset(false);
    triggerToast({
      title: 'Paramètres réinitialisés',
      message: 'Toutes les préférences par défaut ont été restaurées.',
      type: 'info',
    });
  };

  const config = dashboardPrefs(prefs?.dashboard);
  const changeDashboard = (patch) => {
    onPrefsChange({ dashboard: { ...config, ...patch } });
    showAutoSaved();
  };
  const toggleSetting = (key, value) => {
    saveUpdatedSettings({ ...settings, [key]: value });
  };

  const categories = [
    ['interface', 'Interface & accueil', 'Thème, taille du texte, animations et tableau de bord.', Palette],
    ['system', 'Serveurs & système', 'Relance automatique, logs, raccourci, Windows et notifications.', Monitor],
    ['integrations', 'Intégrations & données', 'Serveur MCP (IA), sauvegardes, diagnostic et maintenance.', Plug],
    ['about', 'À propos & aide', 'Version, mises à jour, raccourcis clavier et glossaire.', Info],
  ];

  const showStatus = activeTab !== 'about' && Boolean(saveState || savedSuccess);

  return (
    <div className="page workspace-page settings-page">
      <PageHeader title="Paramètres" icon={<SprintNavIcon name="settings" active />} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Sections des paramètres">
          {categories.map(([id, label, , Icon]) => (
            <button
              key={id}
              onClick={(event) => {
                setActiveTab(id);
                event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
                contentRef.current?.scrollTo({ top: 0 });
              }}
              aria-current={activeTab === id ? 'page' : undefined}
              aria-label={label}
              type="button"
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="settings-content" ref={contentRef}>
          <div key={activeTab} className="settings-section-enter">
            <div className="settings-section-top">
              <div className="settings-section-heading">
                <h2>{categories.find(([id]) => id === activeTab)?.[1]}</h2>
                <p>{categories.find(([id]) => id === activeTab)?.[2]}</p>
              </div>
              {showStatus && (
                <div className="settings-save-status" role="status">
                  {saveState === 'saving'
                    ? 'Enregistrement…'
                    : saveState === 'error'
                      ? 'Modifications non enregistrées'
                      : 'Enregistré'}
                  {saveState === 'error' && (
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => saveUpdatedSettings(settings)}
                    >
                      Réessayer
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeTab === 'interface' && (
              <>
                <AppearanceSettings
                  prefs={prefs}
                  onPrefsChange={onPrefsChange}
                  showAutoSaved={showAutoSaved}
                />
                <section className="settings-group">
                  <h3>Tableau de bord</h3>
                  <p className="settings-help">Mesures, période et blocs affichés sur l’accueil.</p>
                  <DashboardSettings config={config} changeDashboard={changeDashboard} />
                </section>
              </>
            )}

            {activeTab === 'system' && (
              <>
                <section className="settings-group first-group">
                  <h3>Supervision & logs</h3>
                  <SupervisionSettings settings={settings} toggleSetting={toggleSetting} />
                </section>
                <section className="settings-group">
                  <h3>Windows & notifications</h3>
                  <SystemSettings
                    settings={settings}
                    handleUpdateShortcut={handleUpdateShortcut}
                    toggleAutoStart={toggleAutoStart}
                    toggleSetting={toggleSetting}
                  />
                </section>
              </>
            )}

            {activeTab === 'integrations' && (
              <IntegrationsSettings
                projects={projects}
                settings={settings}
                toggleSetting={toggleSetting}
                configDirPath={configDirPath}
                handleOpenConfigDir={handleOpenConfigDir}
                handleExportConfig={handleExportConfig}
                handleImportConfig={handleImportConfig}
                onRequestReset={() => setConfirmReset(true)}
              />
            )}

            {activeTab === 'about' && (
              <AboutSettings
                onOpenUpdateModal={onOpenUpdateModal}
                globalShortcut={settings.global_shortcut}
              />
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={!!pendingImport}
        title="Restaurer cette sauvegarde ?"
        message={
          pendingImport
            ? `${pendingImport.name} contient ${pendingImport.projects.length} projet(s). Cette liste remplacera vos ${projects.length} projet(s) actuels. Les fichiers et les serveurs en marche sont conservés.`
            : ''
        }
        confirmLabel="Restaurer les projets"
        onConfirm={restoreImport}
        onCancel={() => setPendingImport(null)}
      />
      <ConfirmDialog
        open={confirmReset}
        title="Réinitialiser les paramètres ?"
        message="Restaurer les préférences d’affichage, les réglages du tableau de bord et les options de Sprint. Vos projets sont conservés."
        confirmLabel="Réinitialiser"
        onConfirm={executeResetDefaults}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
