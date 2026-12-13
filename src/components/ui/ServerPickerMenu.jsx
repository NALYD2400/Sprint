import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Search, Terminal } from 'lucide-react';
import FloatingMenu from './FloatingMenu';
import ProjectAvatar from './ProjectAvatar';
import { performServerAction } from '../../lib/serverActions';
import useServerOperations from '../../hooks/useServerOperations';
import { isServerLive, serverStatusLabel, serverStatusTone } from '../../lib/logTabs';

const normalize = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Portal popover listing projects and servers so any log console, pane, or web preview can be opened or switched. */
export default function ServerPickerMenu({
  mode = 'logs',
  open,
  anchorRef,
  point,
  onClose,
  projects = [],
  projectIcons = {},
  availableShells = [],
  openIds = [],
  activeId = null,
  paneNumbersByServerId = {},
  paneNumber: targetPaneNumber = null,
  disabledServerIds = null,
  onSelectServer,
  onStartServer,
  onOpenWindowsTerminal,
  onGoToProjects,
}) {
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const getOperation = useServerOperations();
  const isPreview = mode === 'preview';
  const isPane = mode === 'pane';

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    const dismiss = (event) => {
      if (event.type === 'keydown') {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCloseRef.current?.();
        }
        return;
      }
      if (
        event.target.closest?.('[data-dropdown-container]') ||
        anchorRef?.current?.contains(event.target)
      ) {
        return;
      }
      onCloseRef.current?.();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', dismiss, true);
    };
  }, [open, anchorRef]);

  const allServers = useMemo(
    () =>
      projects.flatMap((project) =>
        (project.servers || [])
          .filter((server) => !isPreview || server.port > 0)
          .map((server) => ({
            ...server,
            project,
            projectId: project.id,
            projectName: project.name,
            projectRoot: project.root,
          })),
      ),
    [projects, isPreview],
  );

  const normalizedQuery = normalize(query.trim());
  const filteredGroups = useMemo(
    () =>
      projects
        .map((project) => {
          const servers = allServers.filter(
            (item) =>
              item.projectId === project.id &&
              (!normalizedQuery ||
                normalize(`${project.name} ${item.name} ${item.port || ''}`).includes(
                  normalizedQuery,
                )),
          );
          return servers.length ? { project, servers } : null;
        })
        .filter(Boolean),
    [projects, allServers, normalizedQuery],
  );

  if (!open) return null;

  return (
    <FloatingMenu
      point={point}
      width={isPane ? 340 : 360}
      maxHeight={460}
      className={isPane ? 'logs-picker-menu logs-pane-picker' : 'logs-picker-menu'}
    >
      <div className="preview-menu-heading">
        <strong>
          {isPane
            ? `Console ${targetPaneNumber || 1}`
            : isPreview
              ? 'Ouvrir un aperçu'
              : 'Ouvrir des logs'}
        </strong>
        <span>
          {isPane
            ? 'Choisissez le serveur à afficher dans ce panneau'
            : isPreview
              ? 'Choisissez un aperçu ou lancez un serveur'
              : 'Choisissez une console ou lancez un serveur'}
        </span>
      </div>

      {!isPane && !isPreview && onOpenWindowsTerminal && availableShells.length > 0 && (
        <div className="picker-shell-strip" aria-label="Lancer un terminal Windows">
          {availableShells.map((shell) => (
            <button
              key={shell.id}
              type="button"
              className="quiet-button picker-shell-chip"
              onClick={() => {
                onOpenWindowsTerminal({ shellId: shell.id });
                onClose();
              }}
              title={`Ouvrir ${shell.label}`}
            >
              <Terminal size={12} aria-hidden="true" />
              <span>{shell.id === 'cmd' ? 'CMD' : shell.label.replace('Windows ', '')}</span>
            </button>
          ))}
        </div>
      )}

      {allServers.length > 0 && (
        <label className="preview-menu-search">
          <Search size={15} aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            aria-label="Rechercher un projet ou un serveur"
            placeholder="Projet, serveur ou port…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}

      <div className="preview-menu-list">
        {!allServers.length ? (
          <div className="preview-server-empty">
            {isPreview ? 'Aucun serveur avec un port.' : 'Aucun serveur configuré.'}{' '}
            {onGoToProjects && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToProjects();
                }}
              >
                Ajouter un projet
              </button>
            )}
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="preview-server-empty" role="status">
            Aucun serveur trouvé.
          </div>
        ) : isPane ? (
          allServers
            .filter(
              (item) =>
                !normalizedQuery ||
                normalize(`${item.projectName} ${item.name} ${item.port || ''}`).includes(
                  normalizedQuery,
                ),
            )
            .map((item) => {
              const pending = !!getOperation(item.id) || item.state === 'starting';
              const live = isServerLive(item);
              const tone = serverStatusTone(item);
              const paneNumber = paneNumbersByServerId[item.id];
              const isPrimary = item.id === activeId;
              const isDisabled = !isPrimary && Boolean(disabledServerIds?.has(item.id));
              const subtitle = [
                item.projectName,
                item.port > 0 ? `:${item.port}` : null,
                live || pending || item.state === 'error' || item.lastExitReason
                  ? serverStatusLabel(item, pending)
                  : null,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={item.id}
                  className={`preview-server-option logs-pane-option${isPrimary ? ' is-current' : ''}${
                    isDisabled ? ' is-disabled' : ''
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-server-id={item.id}
                    className="preview-server-option-select"
                    disabled={isDisabled}
                    onClick={() => {
                      if (isDisabled) return;
                      onSelectServer(item.id);
                      onClose();
                    }}
                  >
                    <ProjectAvatar
                      project={item.project}
                      image={projectIcons[item.projectId]}
                      small
                    />
                    <span className="logs-pane-option-copy">
                      <strong>{item.name}</strong>
                      <small>{subtitle}</small>
                    </span>
                    <span className="logs-pane-option-meta">
                      {(isPrimary || (isDisabled && paneNumber)) && (
                        <span className="logs-pane-option-badge">
                          {isPrimary ? 'Actuel' : `Console ${paneNumber}`}
                        </span>
                      )}
                      <span
                        className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`}
                      />
                    </span>
                  </button>
                </div>
              );
            })
        ) : (
          filteredGroups.map(({ project, servers }) => (
            <section className="preview-server-group" key={project.id} aria-label={project.name}>
              <div className="preview-server-group-heading">
                <ProjectAvatar project={project} image={projectIcons[project.id]} small />
                <strong title={project.name}>{project.name}</strong>
              </div>
              {servers.map((item) => {
                const pending = !!getOperation(item.id) || item.state === 'starting';
                const live = isServerLive(item);
                const tone = serverStatusTone(item);
                const paneNumber = !isPreview ? paneNumbersByServerId[item.id] : undefined;
                const paneCount = !isPreview ? Object.keys(paneNumbersByServerId).length : 0;
                const isPrimary = item.id === activeId;
                const isInLayout = Boolean(paneNumber);
                const isOpen = openIds.includes(item.id);
                const layoutLabel = isPreview
                  ? isPrimary
                    ? 'Aperçu actuel'
                    : null
                  : paneCount > 1 && paneNumber
                    ? `Console ${paneNumber}`
                    : isPrimary
                      ? 'Actif'
                      : null;
                const statusText = [
                  item.port > 0 ? `:${item.port}` : null,
                  live || item.state === 'error' || item.lastExitReason
                    ? serverStatusLabel(item, pending)
                    : !item.port
                      ? 'Arrêté'
                      : null,
                  layoutLabel || (isOpen ? 'Ouvert' : null),
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div
                    key={item.id}
                    className={`preview-server-option${isPrimary || isInLayout ? ' is-current' : ''}`}
                  >
                    <button
                      type="button"
                      className="preview-server-option-select"
                      onClick={() => {
                        onSelectServer(item.id);
                        onClose();
                      }}
                    >
                      <span
                        className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`}
                      />
                      <span>
                        <strong>{item.name}</strong>
                        <small>{statusText}</small>
                      </span>
                    </button>
                    {!live && (
                      <button
                        type="button"
                        className="quiet-button"
                        disabled={pending}
                        onClick={() => {
                          onSelectServer(item.id);
                          onClose();
                          if (onStartServer) {
                            onStartServer(item);
                          } else {
                            performServerAction('start', { root: item.projectRoot }, item, {
                              silent: true,
                            });
                          }
                        }}
                      >
                        <Play size={12} /> Lancer
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          ))
        )}
      </div>
    </FloatingMenu>
  );
}
