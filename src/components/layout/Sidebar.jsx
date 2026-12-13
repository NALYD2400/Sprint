import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Settings, X } from 'lucide-react';

import { NAV_ITEMS } from '../../lib/navigation';
import { serverStatusLabel, serverStatusTone } from '../../lib/logTabs';
import { collectLeaves } from '../../lib/logLayout';
import ServerPickerMenu from '../ui/ServerPickerMenu';
import ProjectAvatar from '../ui/ProjectAvatar';
import SprintNavIcon from './SprintNavIcon';

const brandedItems = new Set(['dashboard', 'projects', 'browser', 'ports', 'terminal', 'settings']);

function NavLabel({ children, className = '' }) {
  return <span className={`nav-label ${className}`}>{children}</span>;
}

function NavButton({ item, isActive, onClick, collapsed, badge, shortcut }) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={isActive ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? `${item.label}${shortcut ? ` (Ctrl+${shortcut})` : ''}` : item.hint}
      className={`nav-row relative w-full flex items-center h-10 rounded-lg text-sm cursor-pointer gap-3 px-3 ${
        isActive
          ? 'font-medium'
          : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]'
      }`}
    >
      {brandedItems.has(item.id) ? (
        <SprintNavIcon name={item.id} active={isActive} />
      ) : (
        <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
      )}
      <NavLabel className="flex-1 text-left">{item.label}</NavLabel>
      {!collapsed && badge ? (
        <span className="min-w-5 h-5 px-1.5 rounded-full text-[12px] font-medium bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
          {badge}
        </span>
      ) : null}
      {collapsed && badge ? (
        <span
          className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-emerald-400"
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

function SidebarTreeSection({
  item,
  prefix,
  isPageActive,
  onSelectPage,
  collapsed,
  servers = [],
  activeId = null,
  groups = [],
  paneNumbersByServerId = {},
  onStartDrag,
  consumeDragClick,
  onSelectServer,
  onCloseServer,
  pickerOpen,
  addButtonRef,
  onTogglePicker,
  addLabel,
  addTitle,
  treeLabel,
  closeLabelPrefix,
  showPortSubtitle = false,
  sectionCollapsed = false,
  onToggleSection,
}) {
  const hasChildren = servers.length > 0;
  const shouldShow = hasChildren && !collapsed && !sectionCollapsed;
  const [renderList, setRenderList] = useState(shouldShow);
  const [foldedVisual, setFoldedVisual] = useState(!shouldShow);

  useEffect(() => {
    if (!hasChildren || collapsed) {
      setRenderList(false);
      setFoldedVisual(true);
      return undefined;
    }
    const reduced = document.documentElement.dataset.motion === 'reduce';
    if (shouldShow) {
      setRenderList(true);
      if (reduced) {
        setFoldedVisual(false);
        return undefined;
      }
      setFoldedVisual(true);
      let frame2 = 0;
      const frame1 = requestAnimationFrame(() => {
        frame2 = requestAnimationFrame(() => setFoldedVisual(false));
      });
      return () => {
        cancelAnimationFrame(frame1);
        cancelAnimationFrame(frame2);
      };
    }
    if (reduced) {
      setFoldedVisual(true);
      setRenderList(false);
      return undefined;
    }
    setFoldedVisual(true);
    const timeout = setTimeout(() => setRenderList(false), 450);
    return () => clearTimeout(timeout);
  }, [hasChildren, collapsed, shouldShow]);

  const visibleExpanded = renderList && !foldedVisual;
  const isDraggable = typeof onStartDrag === 'function';
  const serverById = new Map(servers.map((srv) => [srv.id, srv]));
  const renderedGroups = isDraggable
    ? groups
        .map((group) => ({
          groupServers: collectLeaves(group)
            .map((leaf) => serverById.get(leaf.serverId))
            .filter(Boolean),
        }))
        .filter((entry) => entry.groupServers.length >= 2)
    : [];
  const groupedServerIds = new Set(
    renderedGroups.flatMap((entry) => entry.groupServers.map((srv) => srv.id)),
  );
  const standaloneServers = servers.filter((srv) => !groupedServerIds.has(srv.id));

  const renderTreeItem = (srv) => {
    const paneNumber = paneNumbersByServerId[srv.id];
    const isPrimary = srv.id === activeId;
    const isInGroup = groupedServerIds.has(srv.id);
    const isSecondary = isInGroup && Boolean(paneNumber) && !isPrimary;
    const isSelected = isPageActive && isPrimary;
    const isSplitSelected = isPageActive && isSecondary;
    const tone = serverStatusTone(srv);
    const statusText = serverStatusLabel(srv);
    const subtitle =
      showPortSubtitle && srv.port > 0 ? `${srv.projectName} · :${srv.port}` : srv.projectName;

    return (
      <div
        key={srv.id}
        role="listitem"
        data-server-id={srv.id}
        className={`sidebar-tree-item sidebar-${prefix}-item${isSelected ? ' is-active' : ''}${
          isSplitSelected ? ' is-split' : ''
        }${isInGroup ? ' is-grouped' : ''}${isDraggable ? ' is-draggable' : ''}`}
      >
        <button
          type="button"
          className={`sidebar-tree-select sidebar-${prefix}-select`}
          aria-current={isSelected ? 'true' : undefined}
          title={`${srv.projectName} · ${srv.name}${srv.port > 0 ? ` :${srv.port}` : ''} · ${statusText}${isDraggable ? ' · Glisser vers Logs pour placer' : ''}`}
          onPointerDown={
            isDraggable ? (event) => onStartDrag({ kind: 'server', server: srv }, event) : undefined
          }
          onClick={() => {
            if (consumeDragClick?.()) return;
            onSelectServer?.(srv.id);
          }}
        >
          <span className="sidebar-tree-avatar">
            <ProjectAvatar project={srv.project} image={srv.icon} small />
            <span className={`server-avatar-status is-${tone}`} />
          </span>
          <span className="sidebar-tree-copy">
            <span className="sidebar-tree-name">{srv.name}</span>
            <span className="sidebar-tree-project">{subtitle}</span>
          </span>
        </button>
        <button
          type="button"
          className={`sidebar-tree-close sidebar-${prefix}-close`}
          aria-label={`${closeLabelPrefix} ${srv.projectName} · ${srv.name}`}
          title="Fermer cet onglet"
          onClick={() => onCloseServer?.(srv.id)}
        >
          <X size={12} />
        </button>
      </div>
    );
  };

  const hasRunningChild = servers.some((srv) => srv.state === 'running' || srv.state === 'starting');

  return (
    <div
      className={`sidebar-tree-group sidebar-${prefix}-group${collapsed ? ' is-collapsed' : ''}${
        visibleExpanded ? ' has-children' : ''
      }`}
    >
      <div
        className={`sidebar-tree-parent sidebar-${prefix}-parent${
          isPageActive ? ' is-active-page' : ''
        }${visibleExpanded ? ' has-children' : ''}`}
      >
        <NavButton
          item={item}
          isActive={isPageActive}
          onClick={onSelectPage}
          collapsed={collapsed}
          shortcut={item.key}
        />
        {collapsed && hasChildren && (
          <span
            className={`sidebar-collapsed-badge${hasRunningChild ? ' is-live' : ''}`}
            aria-label={`${servers.length} ouvert${servers.length > 1 ? 's' : ''}`}
          >
            {servers.length}
          </span>
        )}
        {!collapsed && hasChildren && (
          <button
            type="button"
            className="sidebar-tree-add sidebar-tree-toggle"
            aria-label={sectionCollapsed ? `Déplier ${item.label}` : `Replier ${item.label}`}
            aria-expanded={!sectionCollapsed}
            title={
              sectionCollapsed
                ? `Afficher la liste (${servers.length})`
                : `Masquer la liste (${servers.length})`
            }
            onClick={onToggleSection}
          >
            <ChevronDown size={14} strokeWidth={2.2} />
          </button>
        )}
        {!collapsed && (
          <button
            ref={addButtonRef}
            type="button"
            className={`sidebar-tree-add sidebar-${prefix}-add`}
            aria-label={addLabel}
            aria-expanded={pickerOpen}
            title={addTitle}
            onClick={onTogglePicker}
          >
            <Plus size={14} strokeWidth={2.3} />
          </button>
        )}
      </div>

      {renderList && !collapsed && (
        <div
          className={`sidebar-tree-drawer${foldedVisual ? ' is-folded' : ''}`}
          aria-hidden={foldedVisual}
          inert={foldedVisual ? true : undefined}
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && foldedVisual) {
              setRenderList(false);
            }
          }}
        >
          <div className="sidebar-tree-drawer-inner">
            <div className={`sidebar-tree-list sidebar-${prefix}-tree`} role="list" aria-label={treeLabel}>
              {renderedGroups.map((entry, idx) => {
                const isGroupActive =
                  isPageActive && entry.groupServers.some((srv) => srv.id === activeId);
                return (
                  <div
                    key={entry.groupServers.map((srv) => srv.id).join('+') || idx}
                    className={`sidebar-merged-case${isGroupActive ? ' is-active' : ''}`}
                    aria-label="Consoles fusionnées"
                  >
                    {entry.groupServers.map(renderTreeItem)}
                  </div>
                );
              })}
              {standaloneServers.map(renderTreeItem)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Sidebar({
  activeTab,
  setActiveTab,
  onOpenUpdateModal,
  updateAvailable,
  collapsed,
  onToggleCollapsed,
  projects = [],
  projectIcons = {},
  availableShells = [],
  openLogIds = [],
  openLogServers = [],
  activeLogId = null,
  logGroups = [],
  logPaneNumbersByServerId = {},
  onStartLogDrag,
  consumeLogDragClick,
  onUnmergeLogPanes,
  onOpenLogTab,
  onCloseLogTab,
  onOpenWindowsTerminal,
  openPreviewIds = [],
  openPreviewServers = [],
  activePreviewId = null,
  onOpenPreviewTab,
  onClosePreviewTab,
}) {
  const [pickerMode, setPickerMode] = useState(null);
  const [pickerPoint, setPickerPoint] = useState(null);
  const [treeCollapsed, setTreeCollapsed] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sprint_sidebar_trees_collapsed') || '{}');
      return { preview: Boolean(saved?.preview), log: Boolean(saved?.log) };
    } catch {
      return { preview: false, log: false };
    }
  });
  const addLogButtonRef = useRef(null);
  const addPreviewButtonRef = useRef(null);

  const toggleTreeSection = (key) => {
    setTreeCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('sprint_sidebar_trees_collapsed', JSON.stringify(next));
      } catch {
        /* Ignore storage quota errors. */
      }
      return next;
    });
  };

  useEffect(() => {
    if (collapsed && pickerMode) setPickerMode(null);
  }, [collapsed, pickerMode]);

  const togglePicker = (mode, ref) => {
    setPickerMode((current) => {
      const next = current === mode ? null : mode;
      if (next && ref.current) {
        const rect = ref.current.getBoundingClientRect();
        setPickerPoint({ x: rect.right + 10, y: rect.top });
      }
      return next;
    });
  };

  const withIcons = (servers) =>
    servers.map((srv) => ({ ...srv, icon: projectIcons[srv.projectId] }));
  const primaryNavItems = NAV_ITEMS.filter((item) => item.id !== 'ports');
  const portsNavItem = NAV_ITEMS.find((item) => item.id === 'ports');

  return (
    <aside
      data-tauri-drag-region="deep"
      className={`sidebar-shell ${collapsed ? 'is-collapsed' : ''} shrink-0 min-h-0 overflow-hidden pt-2 pb-3 flex flex-col justify-between gap-2 select-none cursor-default z-10`}
      aria-label="Navigation principale"
    >
      <nav className="sidebar-navigation flex-1 min-h-0 flex flex-col justify-between gap-2" aria-label="Pages">
        <div className="sidebar-primary flex-1 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar">
          <div className="sidebar-navigation">
            {primaryNavItems.map((item) => {
              if (item.id === 'browser') {
                return (
                  <SidebarTreeSection
                    key={item.id}
                    item={item}
                    prefix="preview"
                    isPageActive={activeTab === 'browser'}
                    onSelectPage={() => setActiveTab('browser')}
                    collapsed={collapsed}
                    servers={withIcons(openPreviewServers)}
                    activeId={activePreviewId}
                    onSelectServer={(id) => onOpenPreviewTab?.(id, { navigate: true })}
                    onCloseServer={onClosePreviewTab}
                    pickerOpen={pickerMode === 'preview'}
                    addButtonRef={addPreviewButtonRef}
                    onTogglePicker={() => togglePicker('preview', addPreviewButtonRef)}
                    addLabel="Choisir un projet"
                    addTitle="Ouvrir un aperçu"
                    treeLabel="Aperçus ouverts"
                    closeLabelPrefix="Fermer l’aperçu"
                    itemLabelPrefix="Aperçu web"
                    showPortSubtitle
                    sectionCollapsed={treeCollapsed.preview}
                    onToggleSection={() => toggleTreeSection('preview')}
                  />
                );
              }

              if (item.id === 'terminal') {
                return (
                  <SidebarTreeSection
                    key={item.id}
                    item={item}
                    prefix="log"
                    isPageActive={activeTab === 'terminal'}
                    onSelectPage={() => setActiveTab('terminal')}
                    collapsed={collapsed}
                    servers={withIcons(openLogServers)}
                    activeId={activeLogId}
                    groups={logGroups}
                    paneNumbersByServerId={logPaneNumbersByServerId}
                    onStartDrag={onStartLogDrag}
                    consumeDragClick={consumeLogDragClick}
                    onUnmerge={onUnmergeLogPanes}
                    onSelectServer={(id) => onOpenLogTab?.(id, { navigate: true })}
                    onCloseServer={onCloseLogTab}
                    pickerOpen={pickerMode === 'logs'}
                    addButtonRef={addLogButtonRef}
                    onTogglePicker={() => togglePicker('logs', addLogButtonRef)}
                    addLabel="Ouvrir des logs"
                    addTitle="Ouvrir une console"
                    treeLabel="Consoles ouvertes"
                    closeLabelPrefix="Fermer les logs"
                    itemLabelPrefix="Logs"
                    sectionCollapsed={treeCollapsed.log}
                    onToggleSection={() => toggleTreeSection('log')}
                  />
                );
              }

              return (
                <NavButton
                  key={item.id}
                  item={item}
                  isActive={activeTab === item.id}
                  onClick={() => setActiveTab(item.id)}
                  collapsed={collapsed}
                  shortcut={item.key}
                />
              );
            })}
          </div>
        </div>

        {portsNavItem && (
          <div className="shrink-0 pt-1">
            <NavButton
              item={portsNavItem}
              isActive={activeTab === 'ports'}
              onClick={() => setActiveTab('ports')}
              collapsed={collapsed}
              shortcut={portsNavItem.key}
            />
          </div>
        )}
      </nav>

      <ServerPickerMenu
        mode={pickerMode || 'logs'}
        open={Boolean(pickerMode) && !collapsed}
        anchorRef={pickerMode === 'preview' ? addPreviewButtonRef : addLogButtonRef}
        point={pickerPoint}
        onClose={() => setPickerMode(null)}
        projects={projects}
        projectIcons={projectIcons}
        availableShells={availableShells}
        openIds={pickerMode === 'preview' ? openPreviewIds : openLogIds}
        activeId={pickerMode === 'preview' ? activePreviewId : activeLogId}
        paneNumbersByServerId={pickerMode === 'logs' ? logPaneNumbersByServerId : {}}
        onSelectServer={(serverId) =>
          pickerMode === 'preview'
            ? onOpenPreviewTab?.(serverId, { navigate: true })
            : onOpenLogTab?.(serverId, { navigate: true })
        }
        onOpenWindowsTerminal={pickerMode === 'logs' ? onOpenWindowsTerminal : undefined}
        onGoToProjects={() => setActiveTab('projects')}
      />

      <div className="sidebar-secondary shrink-0">
        {updateAvailable && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            className="nav-row nav-update relative w-full flex items-center h-10 rounded-lg text-sm cursor-pointer gap-3 px-3"
            title="Une nouvelle version est disponible"
            aria-label="Mettre à jour Sprint"
          >
            <SprintNavIcon name="update" active />
            <NavLabel className="flex-1 text-left">Mettre à jour</NavLabel>
            {collapsed && <span className="update-indicator" aria-hidden="true" />}
          </button>
        )}

        <NavButton
          item={{
            id: 'settings',
            label: 'Paramètres',
            hint: 'Apparence, notifications et comportement',
            icon: Settings,
          }}
          isActive={activeTab === 'settings'}
          onClick={() => setActiveTab('settings')}
          collapsed={collapsed}
        />

        <button
          type="button"
          onClick={onToggleCollapsed}
          className="nav-row w-full flex items-center h-10 rounded-lg text-sm text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] cursor-pointer gap-3 px-3"
          title={collapsed ? 'Agrandir le menu (Ctrl+B)' : 'Réduire le menu (Ctrl+B)'}
          aria-label={collapsed ? 'Agrandir le menu' : 'Réduire le menu'}
          aria-expanded={!collapsed}
        >
          <SprintNavIcon name="collapse" mirrored={collapsed} />
          <NavLabel className="flex-1 text-left">Réduire le menu</NavLabel>
        </button>
      </div>
    </aside>
  );
}
