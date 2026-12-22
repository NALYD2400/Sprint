import React, { useMemo, useState } from 'react';
import { ArrowRight, Pin, Play, Search, Terminal } from 'lucide-react';
import ProjectAvatar from './ProjectAvatar';
import useServerOperations from '../../hooks/useServerOperations';
import { performServerAction } from '../../lib/serverActions';
import { isServerLive, serverStatusLabel, serverStatusTone } from '../../lib/logTabs';
import { sortByProjectOrder } from '../../lib/prefs';

const normalize = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Lanceur complet intégré directement dans les états vides Logs et Aperçu web. */
export default function WorkspaceServerLauncher({
  mode = 'logs',
  projects = [],
  projectIcons = {},
  favoriteProjectIds = [],
  projectOrder = [],
  availableShells = [],
  onSelectServer,
  onStartServer,
  onOpenWindowsTerminal,
  onGoToProjects,
}) {
  const [query, setQuery] = useState('');
  const getOperation = useServerOperations();
  const isPreview = mode === 'preview';
  const favorites = useMemo(() => new Set(favoriteProjectIds), [favoriteProjectIds]);

  const orderedProjects = useMemo(() => {
    const base = sortByProjectOrder(projects, projectOrder, (p) => p.id);
    return [...base].sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
  }, [projects, projectOrder, favorites]);

  const normalizedQuery = normalize(query.trim());
  const groups = useMemo(
    () =>
      orderedProjects
        .map((project) => {
          const servers = (project.servers || [])
            .filter((srv) => !isPreview || srv.port > 0)
            .filter(
              (srv) =>
                !normalizedQuery ||
                normalize(`${project.name} ${srv.name} ${srv.port || ''}`).includes(
                  normalizedQuery,
                ),
            )
            .map((srv) => ({
              ...srv,
              project,
              projectId: project.id,
              projectName: project.name,
              projectRoot: project.root,
            }));
          return servers.length ? { project, servers } : null;
        })
        .filter(Boolean),
    [orderedProjects, isPreview, normalizedQuery],
  );

  const totalEligible = useMemo(
    () =>
      projects.reduce(
        (sum, p) => sum + (p.servers || []).filter((srv) => !isPreview || srv.port > 0).length,
        0,
      ),
    [projects, isPreview],
  );

  return (
    <div className="workspace-launcher">
      <div className="workspace-launcher-top">
        <div className="workspace-launcher-head">
          <h2>{isPreview ? 'Aucun aperçu ouvert' : 'Aucune console ouverte'}</h2>
          <p>
            {totalEligible
              ? isPreview
                ? 'Choisissez un serveur web ou lancez-le directement pour l’afficher ici.'
                : 'Choisissez une console, lancez un serveur ou ouvrez un terminal Windows.'
              : isPreview
                ? 'Ajoutez un serveur avec un port dans vos projets pour l’afficher ici.'
                : 'Ajoutez un projet pour superviser ses serveurs et suivre leurs logs ici.'}
          </p>
        </div>

        {totalEligible > 0 && (
          <div className="workspace-launcher-bar">
            <label className="workspace-search workspace-launcher-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label="Rechercher un projet ou un serveur"
                placeholder="Projet, serveur ou port…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            {!isPreview && onOpenWindowsTerminal && availableShells.length > 0 && (
              <div className="workspace-launcher-shells" aria-label="Lancer un terminal Windows">
                {availableShells.map((shell) => (
                  <button
                    key={shell.id}
                    type="button"
                    className="quiet-button picker-shell-chip"
                    onClick={() => onOpenWindowsTerminal({ shellId: shell.id })}
                    title={`Ouvrir ${shell.label}`}
                  >
                    <Terminal size={12} aria-hidden="true" />
                    <span>{shell.id === 'cmd' ? 'CMD' : shell.label.replace('Windows ', '')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {totalEligible > 0 ? (
        <div className="workspace-launcher-list" aria-label="Liste des serveurs disponibles">
            {groups.length === 0 ? (
              <div className="workspace-launcher-empty" role="status">
                <p>Aucun serveur trouvé pour « {query} ».</p>
                <button type="button" className="quiet-button" onClick={() => setQuery('')}>
                  Effacer la recherche
                </button>
              </div>
            ) : (
              groups.map(({ project, servers }) => (
                <section
                  key={project.id}
                  className="workspace-launcher-group"
                  aria-label={project.name}
                >
                  <div className="workspace-launcher-group-head">
                    <ProjectAvatar project={project} image={projectIcons[project.id]} small />
                    <strong className="truncate">{project.name}</strong>
                    {favorites.has(project.id) && (
                      <Pin size={12} className="favorite-marker text-[var(--accent-readable)]" aria-label="Projet favori" />
                    )}
                    <span className="workspace-launcher-group-count">
                      {servers.length}
                    </span>
                  </div>

                  <div className="workspace-launcher-rows">
                    {servers.map((item) => {
                      const pending = !!getOperation(item.id) || item.state === 'starting';
                      const live = isServerLive(item);
                      const tone = serverStatusTone(item);
                      const statusDetail =
                        live || item.state === 'error' || item.lastExitReason
                          ? serverStatusLabel(item, pending)
                          : null;

                      return (
                        <div key={item.id} className="workspace-launcher-row">
                          <button
                            type="button"
                            className="workspace-launcher-row-select"
                            onClick={() => onSelectServer?.(item.id)}
                          >
                            <span
                              className={`server-dot is-${tone}${tone === 'running' ? ' running' : ''}`}
                              aria-hidden="true"
                            />
                            <span className="workspace-launcher-row-name">{item.name}</span>
                            {item.port > 0 && (
                              <span className="workspace-quick-port">:{item.port}</span>
                            )}
                            {statusDetail && (
                              <span className={`workspace-launcher-status is-${tone}`}>
                                {statusDetail}
                              </span>
                            )}
                          </button>

                          {live ? (
                            <button
                              type="button"
                              className="quiet-button workspace-launcher-start"
                              aria-label={`Ouvrir ${item.name}`}
                              onClick={() => onSelectServer?.(item.id)}
                            >
                              <span>Ouvrir</span>
                              <ArrowRight size={12} aria-hidden="true" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="quiet-button workspace-launcher-start"
                              disabled={pending}
                              onClick={() => {
                                onSelectServer?.(item.id);
                                if (onStartServer) {
                                  onStartServer(item);
                                } else {
                                  performServerAction('start', item.project, item, { silent: true });
                                }
                              }}
                            >
                              <Play size={12} />
                              <span>Lancer</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
        </div>
      ) : (
        <div className="workspace-empty-actions">
          <button type="button" className="btn" onClick={onGoToProjects}>
            <span>Aller aux projets</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
