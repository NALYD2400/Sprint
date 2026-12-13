import { useEffect } from 'react';
import { NAV_ITEMS } from '../lib/navigation';
import { savePrefs } from '../lib/prefs';

function isTyping(target) {
  return (
    !!target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  );
}

export function useAppShortcuts({
  setActiveTab,
  setIsPaletteOpen,
  setIsAddModalOpen,
  setIsHelpOpen,
  setPrefs,
}) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const inPty = Boolean(event.target?.closest?.('.win-terminal-host'));
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'k' && !inPty) {
        event.preventDefault();
        setIsPaletteOpen((prev) => !prev);
        return;
      }
      if (mod && /^[1-5]$/.test(event.key) && !inPty) {
        event.preventDefault();
        const target = NAV_ITEMS.find((item) => item.key === event.key);
        if (target) setActiveTab(target.id);
        return;
      }
      if (mod && event.key === ',' && !inPty) {
        event.preventDefault();
        setActiveTab('settings');
        return;
      }
      if (mod && key === 'n' && !isTyping(event.target) && !inPty) {
        event.preventDefault();
        setIsAddModalOpen(true);
        return;
      }
      if (mod && key === 'b' && !inPty) {
        event.preventDefault();
        setPrefs((prev) => {
          const next = { ...prev, sidebarCollapsed: !prev.sidebarCollapsed };
          savePrefs(next);
          return next;
        });
        return;
      }
      if ((event.key === '?' || event.key === 'F1') && !isTyping(event.target) && !inPty && !mod) {
        event.preventDefault();
        setIsHelpOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveTab, setIsAddModalOpen, setIsHelpOpen, setIsPaletteOpen, setPrefs]);
}
