import React from 'react';
import { invoke } from '@tauri-apps/api/core';
import SettingRow from '../../components/ui/SettingRow';
import HelpContent from '../../components/modals/HelpContent';
import { APP_VERSION, GITHUB_REPO } from '../../lib/updates';

export default function AboutSettings({ onOpenUpdateModal, globalShortcut = '' }) {
  return (
    <>
      <SettingRow title="Sprint" description={'Version ' + APP_VERSION}>
        <button type="button" className="btn" onClick={onOpenUpdateModal}>
          Mises à jour
        </button>
      </SettingRow>
      <SettingRow title="Code source" description="Le projet et ses versions, sur GitHub.">
        <button
          type="button"
          className="btn"
          onClick={() =>
            invoke('open_browser', {
              url: `https://github.com/${GITHUB_REPO}`,
            })
          }
        >
          GitHub
        </button>
      </SettingRow>
      <HelpContent globalShortcut={globalShortcut} />
    </>
  );
}
