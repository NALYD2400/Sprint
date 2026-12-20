import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import ColorBendsBackground from '../components/ui/ColorBendsBackground';
import TitleBar from '../components/layout/TitleBar';
import Sidebar from '../components/layout/Sidebar';
import ToastContainer from '../components/ui/ToastContainer';
import ProjectAvatar from '../components/ui/ProjectAvatar';
import WorkspaceMain from './Workspace';
import AppModals from './AppModals';
import { useShell } from './useShell';
import { resolveTheme } from '../lib/prefs';
import { describeDropTarget } from '../lib/logLayout';
import SystemMetricsProvider from '../components/layout/SystemMetricsProvider';

export default function App() {
  return <SystemMetricsProvider><AppShell /></SystemMetricsProvider>;
}

function keepNativeContextMenu(target) {
  if (!target?.tagName) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    !!target.closest?.('[aria-modal="true"]')
  );
}

function AppShell() {
  const shell = useShell();

  useEffect(() => {
    // Le clic droit ne propose plus de navigation : ces pages sont déjà dans la barre latérale.
    // On bloque quand même le menu du navigateur (recharger, imprimer), sauf dans les champs et les dialogues.
    const blockBrowserMenu = (event) => {
      if (keepNativeContextMenu(event.target)) return;
      event.preventDefault();
    };
    window.addEventListener('contextmenu', blockBrowserMenu);
    return () => window.removeEventListener('contextmenu', blockBrowserMenu);
  }, []);

  return (
    <div className="app-shell flex flex-col overflow-hidden font-sans text-zinc-100">
      <a href="#main-content" className="skip-link">
        Aller au contenu
      </a>

      <div data-bg-canvas className="app-background">
        <ColorBendsBackground />
      </div>

      <TitleBar
        runningCount={shell.activeServersCount}
        errorCount={shell.errorServersCount}
        dark={resolveTheme(shell.prefs.theme) === 'dark'}
        onToggleTheme={() =>
          shell.updatePrefs({
            theme: resolveTheme(shell.prefs.theme) === 'dark' ? 'light' : 'dark',
          })
        }
      />

      <div
        className="flex-1 flex min-h-0 overflow-hidden z-10"
        data-sidebar-collapsed={shell.prefs.sidebarCollapsed ? 'true' : 'false'}
      >
        <Sidebar
          activeTab={shell.activeTab}
          setActiveTab={(tab) => {
            if (tab === 'settings') shell.setSettingsSection('interface');
            shell.setActiveTab(tab);
          }}
          onOpenUpdateModal={() => shell.setIsUpdateModalOpen(true)}
          updateAvailable={shell.updateAvailable}
          collapsed={shell.prefs.sidebarCollapsed}
          onToggleCollapsed={() => shell.updatePrefs({ sidebarCollapsed: !shell.prefs.sidebarCollapsed })}
          projects={shell.projects}
          projectIcons={shell.projectIcons}
          availableShells={shell.availableShells}
          openLogIds={shell.openLogIds}
          openLogServers={shell.openLogServers}
          activeLogId={shell.activeLogId}
          logGroups={shell.logGroups}
          logPaneNumbersByServerId={shell.logPaneNumbersByServerId}
          onStartLogDrag={shell.startLogDrag}
          consumeLogDragClick={shell.consumeLogDragClick}
          onUnmergeLogPanes={shell.unmergeLogPanes}
          onOpenLogTab={shell.openLogTab}
          onCloseLogTab={shell.closeLogTab}
          onOpenWindowsTerminal={shell.openWindowsTerminal}
          openPreviewIds={shell.openPreviewIds}
          openPreviewServers={shell.openPreviewServers}
          activePreviewId={shell.activePreviewId}
          onOpenPreviewTab={shell.openPreviewTab}
          onClosePreviewTab={shell.closePreviewTab}
        />
        <WorkspaceMain shell={shell} />
      </div>

      <AppModals shell={shell} />
      <ToastContainer />
      {shell.logDrag?.active &&
        createPortal(
          <div
            ref={shell.logDragGhostRef}
            className="log-drag-ghost"
            aria-hidden="true"
          >
            <ProjectAvatar
              project={shell.logDrag.payload.server.project}
              image={shell.projectIcons[shell.logDrag.payload.server.projectId]}
              small
            />
            <div className="log-drag-ghost-copy">
              <strong>{shell.logDrag.payload.server.name}</strong>
              <span>
                {shell.logDrag.target
                  ? describeDropTarget(shell.logDrag.target, shell.logDrag.payload)
                  : shell.logDrag.payload.server.projectName}
              </span>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
