import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import {
  Search,
  Code2,
  ExternalLink,
  Plus,
  Folder,
  CornerDownLeft,
  Play,
  Square,
  RotateCw,
  Loader2,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import Modal from '../ui/Modal';
import SprintNavIcon from '../layout/SprintNavIcon';
import { triggerToast } from '../../lib/toastBus';
import { performServerAction } from '../../lib/serverActions';
import useServerOperations from '../../hooks/useServerOperations';

const SERVER_ACTIONS = {
  start: { label: 'Démarrer', icon: Play, keywords: 'lancer start' },
  stop: { label: 'Arrêter', icon: Square, keywords: 'stop stopper' },
  restart: { label: 'Redémarrer', icon: RotateCw, keywords: 'relancer restart' },
};
const OPERATION_LABELS = { start: 'Démarrage en cours…', stop: 'Arrêt en cours…', restart: 'Redémarrage en cours…' };

const normalize = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export default function CommandPaletteModal({
  isOpen,
  onClose,
  projects = [],
  onOpenTerminal,
  onOpenBrowser,
  onSelectTab,
  onAddProject,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const getOperation = useServerOperations();
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const titleId = useId();
  const resultsId = useId();
  // Reset while rendering, not in an effect: otherwise the palette reopens with the
  // previous search for an instant and wipes whatever was typed in the meantime.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
    }
  }

  const items = useMemo(() => {
    const pages = [
      ['dashboard', 'Tableau de bord', 'Statistiques et serveurs'],
      ['projects', 'Projets', 'Gérer les projets et leurs commandes'],
      ['browser', 'Aperçu web', 'Tester un site sur ordinateur, tablette ou mobile'],
      ['ports', 'Ports', 'Voir les connexions et les processus'],
      ['terminal', 'Logs', 'Consulter les sorties des serveurs'],
      ['settings', 'Paramètres', 'Apparence, tableau de bord et préférences'],
    ];
    const result = pages.map(([id, title, subtitle]) => ({
      id: 'nav_' + id,
      group: 'pages',
      groupLabel: 'Pages',
      title,
      subtitle,
      sprintIcon: id,
      keywords: 'navigation',
      action: () => onSelectTab?.(id),
    }));
    result.push({
      id: 'add_project',
      group: 'actions',
      groupLabel: 'Actions',
      title: 'Ajouter un projet',
      subtitle: 'Choisir un dossier local',
      icon: Plus,
      action: () => onAddProject?.(),
    });
    projects.forEach((project) => {
      const group = 'project_' + project.id;
      const base = { group, groupLabel: project.name };
      result.push({
        ...base,
        id: 'code_' + project.id,
        title: 'Ouvrir dans VS Code',
        subtitle: project.root,
        keywords: 'editeur code',
        icon: Code2,
        action: () => invoke('open_vscode', { path: project.root }),
      });
      result.push({
        ...base,
        id: 'folder_' + project.id,
        title: 'Ouvrir le dossier',
        subtitle: project.root,
        keywords: 'explorateur fichiers',
        icon: Folder,
        action: () => invoke('open_explorer', { path: project.root }),
      });
      (project.servers || []).forEach((server) => {
        result.push({
          ...base,
          id: 'logs_' + server.id,
          title: 'Logs · ' + server.name,
          subtitle: server.port > 0 ? 'Port :' + server.port : 'Sorties du serveur',
          keywords: 'console terminal journal',
          sprintIcon: 'terminal',
          action: () => onOpenTerminal?.(server.id, server.name),
        });
        if (server.url || server.port > 0) {
          const targetUrl = server.url || 'http://localhost:' + server.port;
          result.push({
            ...base,
            id: 'preview_' + server.id,
            title: 'Aperçu web · ' + server.name,
            subtitle: targetUrl,
            keywords: 'apercu preview web device responsive',
            sprintIcon: 'browser',
            action: () => onOpenBrowser?.(server.id, targetUrl),
          });
          result.push({
            ...base,
            id: 'web_' + server.id,
            title: 'Ouvrir dans le navigateur',
            subtitle: server.name + ' · ' + targetUrl,
            keywords: 'web site apercu navigateur',
            icon: ExternalLink,
            action: () => invoke('open_browser', { url: targetUrl }),
          });
        }
        const running = server.state === 'running';
        const actions = running ? ['stop', 'restart'] : ['start'];
        actions.forEach((action) => {
          const command = SERVER_ACTIONS[action];
          result.push({
            ...base,
            id: action + '_' + server.id,
            title: command.label + ' · ' + server.name,
            subtitle: [running ? 'En cours' : server.state === 'error' ? 'En erreur' : 'Arrêté',
              server.port > 0 ? 'Port :' + server.port : null, server.command].filter(Boolean).join(' · '),
            keywords: command.keywords,
            icon: command.icon,
            serverId: server.id,
            starting: server.state === 'starting',
            action: () => performServerAction(action, project, server),
          });
        });
      });
    });
    return result;
  }, [projects, onSelectTab, onAddProject, onOpenTerminal, onOpenBrowser]);

  const filtered = useMemo(() => {
    const tokens = normalize(query).trim().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const searchable = normalize(
        [item.title, item.subtitle, item.groupLabel, item.keywords].join(' '),
      );
      return tokens.every((token) => searchable.includes(token));
    });
  }, [items, query]);
  const selectedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const selected = filtered[selectedIndex];
  const groups = useMemo(() => {
    const map = new Map();
    filtered.forEach((item, index) => {
      if (!map.has(item.group))
        map.set(item.group, { id: item.group, label: item.groupLabel, items: [] });
      map.get(item.group).items.push({ ...item, index });
    });
    return [...map.values()];
  }, [filtered]);

  const execute = async (item) => {
    if (!item || item.starting || (item.serverId && getOperation(item.serverId))) return;
    onClose();
    try {
      await item.action();
    } catch (error) {
      triggerToast({ title: 'Action impossible', message: String(error), type: 'error' });
    }
  };
  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing || !filtered.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((selectedIndex + 1) % filtered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((selectedIndex + filtered.length - 1) % filtered.length);
    } else if (event.key === 'Home' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      setActiveIndex(filtered.length - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(selected);
    }
  };
  useEffect(() => {
    if (!isOpen) return;
    listRef.current
      ?.querySelector('[data-index="' + selectedIndex + '"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, query, isOpen]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      animateExit
      align="top"
      maxWidth="max-w-xl"
      labelledBy={titleId}
      panelClassName="command-palette-panel"
      backdropClassName="command-palette-backdrop"
    >
      <div className="command-palette" onKeyDown={handleKeyDown}>
        <h2 id={titleId} className="sr-only">
          Rechercher dans Sprint
        </h2>
        <div className="palette-search">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Rechercher un projet, une page, une commande…"
            aria-label="Recherche de commandes"
            role="combobox"
            aria-expanded={isOpen}
            aria-autocomplete="list"
            aria-controls={resultsId}
            aria-activedescendant={selected ? 'palette-' + selected.id : undefined}
          />
          <button
            type="button"
            className="palette-dismiss"
            aria-label="Fermer la recherche"
            onClick={onClose}
          >
            <kbd>Échap</kbd>
          </button>
        </div>
        <div
          id={resultsId}
          ref={listRef}
          role="listbox"
          aria-label="Résultats de recherche"
          className="palette-results"
        >
          {groups.length ? (
            groups.map((group) => (
              <div key={group.id} role="group" aria-label={group.label} className="palette-group">
                <div className="palette-group-label" aria-hidden="true">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const operation = item.serverId ? getOperation(item.serverId) : null;
                  const busy = Boolean(operation) || item.starting;
                  const detail = operation ? OPERATION_LABELS[operation]
                    : item.starting ? OPERATION_LABELS.start : item.subtitle;
                  const Icon = busy ? Loader2 : item.icon;
                  const active = item.index === selectedIndex;
                  return (
                    <button
                      type="button"
                      tabIndex={-1}
                      key={item.id}
                      id={'palette-' + item.id}
                      role="option"
                      aria-selected={active}
                      aria-disabled={busy || undefined}
                      disabled={busy}
                      data-index={item.index}
                      onMouseMove={() => setActiveIndex(item.index)}
                      onClick={() => execute(item)}
                      className="palette-option"
                    >
                      {busy ? (
                        <Loader2 size={17} className="palette-option-icon animate-spin" aria-hidden="true" />
                      ) : item.sprintIcon ? (
                        <span className="palette-option-icon palette-option-sprint" aria-hidden="true">
                          <SprintNavIcon name={item.sprintIcon} active={active} />
                        </span>
                      ) : (
                        <Icon size={17} className="palette-option-icon" aria-hidden="true" />
                      )}
                      <span className="palette-option-copy">
                        <span className="palette-option-title">{item.title}</span>
                        <span className="palette-option-detail" title={detail}>
                          {detail}
                        </span>
                      </span>
                      {active && !busy && (
                        <CornerDownLeft size={14} className="palette-enter" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="palette-empty">
              <Search size={22} aria-hidden="true" />
              <p>Aucun résultat pour « {query} »</p>
              <span>Essayez le nom d’un projet, une page ou un port.</span>
              <button
                type="button"
                className="quiet-button"
                onClick={() => {
                  setQuery('');
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
              >
                Effacer la recherche
              </button>
            </div>
          )}
        </div>
        <div className="palette-footer">
          <span className="palette-count" role="status">
            {filtered.length} résultat{filtered.length > 1 ? 's' : ''}
          </span>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> Naviguer
          </span>
          <span>
            <kbd>↵</kbd> Exécuter
          </span>
        </div>
      </div>
    </Modal>
  );
}
