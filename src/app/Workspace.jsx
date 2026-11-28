import HomeView from '../screens/home/HomeView';
import ProjectsView from '../screens/projects/ProjectsView';
import PortsView from '../screens/ports/PortsView';
import TerminalView from '../screens/terminal/TerminalView';
import BrowserView from '../screens/preview/BrowserView';
import SettingsView from '../screens/settings/SettingsView';
import ErrorBoundary from '../components/ui/ErrorBoundary';
import SprintLoader from '../components/ui/SprintLoader';

export default function WorkspaceMain({ shell }) {
  const {
    loading,
    activeTab,
    setActiveTab,
    projects,
    projectIcons,
    saveProjectChange,
    reloadProjects,
    prefs,
    updatePrefs,
    toggleFavoriteProject,
    setIsAddModalOpen,
    settingsSection,
    setSettingsSection,
    handleOpenTerminal,
    handleOpenBrowser,
    browserTarget,
    consumeBrowserTarget,
    previewServers,
    openPreviewIds,
    openPreviewServers,
    activePreviewId,
    openPreviewTab,
    allConsoleItems,
    availableShells,
    openLogIds,
    activeLogId,
    logLayout,
    focusedLeafId,
    logPaneNumbersByServerId,
    logDrag,
    startLogDrag,
    focusLogLeaf,
    openLogTab,
    openWindowsTerminal,
    updateTerminalSessionStatus,
    restartWindowsTerminal,
    detachLogPane,
    unmergeLogPanes,
    resizeLogSplit,
    setEnvModalRoot,
    setEditProjectTarget,
    setServerForm,
    setIsUpdateModalOpen,
  } = shell;

  return (
    <main
      id="main-content"
      data-view={activeTab}
      tabIndex={-1}
      className="flex-1 min-w-0 min-h-0 px-6 lg:px-8 py-6 overflow-y-auto outline-none"
    >
      <ErrorBoundary resetKey={`${activeTab}:logo`} icon={activeTab}>
        {loading ? (
          <div className="h-full flex items-center justify-center">
            <SprintLoader label="Chargement" detail="Préparation de vos projets…" />
          </div>
        ) : (
          <div key={activeTab} className="page-enter">
            {activeTab === 'dashboard' && (
              <HomeView
                projects={projects}
                projectIcons={projectIcons}
                onSelectTab={setActiveTab}
                onAddProject={() => setIsAddModalOpen(true)}
                onOpenBrowser={handleOpenBrowser}
                prefs={prefs}
                onCustomize={() => {
                  setSettingsSection('dashboard');
                  setActiveTab('settings');
                }}
                onOpenTerminal={handleOpenTerminal}
              />
            )}

            {activeTab === 'projects' && (
              <ProjectsView
                projects={projects}
                projectIcons={projectIcons}
                saveProjectChange={saveProjectChange}
                favoriteProjectIds={prefs.favoriteProjectIds}
                onToggleFavorite={toggleFavoriteProject}
                onOpenTerminal={handleOpenTerminal}
                onOpenTerminalFolder={(project) =>
                  openWindowsTerminal({ project, cwd: project.root })
                }
                onOpenBrowser={handleOpenBrowser}
                onOpenEnvModal={(root) => setEnvModalRoot(root)}
                onAddProject={() => setIsAddModalOpen(true)}
                onEditProject={(project) => setEditProjectTarget(project)}
                onEditServer={({ project, server }) => setServerForm({ mode: 'edit', project, server })}
                onAddServer={(project) => setServerForm({ mode: 'add', project })}
              />
            )}

            {activeTab === 'browser' && (
              <BrowserView
                projects={projects}
                projectIcons={projectIcons}
                servers={previewServers}
                openPreviewIds={openPreviewIds}
                openPreviewServers={openPreviewServers}
                activeServerId={activePreviewId}
                browserTarget={browserTarget}
                onOpenPreviewTab={(id) => openPreviewTab(id, { navigate: false })}
                onTargetConsumed={consumeBrowserTarget}
                sidebarCollapsed={prefs.sidebarCollapsed}
                onSelectTab={(tab, serverId) => {
                  if (tab === 'terminal' && serverId) handleOpenTerminal(serverId);
                  else setActiveTab(tab);
                }}
              />
            )}

            {activeTab === 'ports' && <PortsView projects={projects} projectIcons={projectIcons} />}

            {activeTab === 'terminal' && (
              <TerminalView
                projects={projects}
                projectIcons={projectIcons}
                allServers={allConsoleItems}
                availableShells={availableShells}
                openLogIds={openLogIds}
                activeLogId={activeLogId}
                logLayout={logLayout}
                focusedLeafId={focusedLeafId}
                paneNumbersByServerId={logPaneNumbersByServerId}
                logDrag={logDrag}
                onStartLogDrag={startLogDrag}
                onFocusLeaf={focusLogLeaf}
                onOpenLogTab={(id, opts) => openLogTab(id, { navigate: false, ...opts })}
                onOpenWindowsTerminal={openWindowsTerminal}
                onTerminalStatusChange={updateTerminalSessionStatus}
                onRestartTerminal={restartWindowsTerminal}
                onDetachPane={detachLogPane}
                onUnmergePanes={unmergeLogPanes}
                onResizeSplit={resizeLogSplit}
                sidebarCollapsed={prefs.sidebarCollapsed}
                onSelectTab={setActiveTab}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                projects={projects}
                onOpenUpdateModal={() => setIsUpdateModalOpen(true)}
                reloadProjects={reloadProjects}
                prefs={prefs}
                onPrefsChange={updatePrefs}
                initialSection={settingsSection}
              />
            )}
          </div>
        )}
      </ErrorBoundary>
    </main>
  );
}
