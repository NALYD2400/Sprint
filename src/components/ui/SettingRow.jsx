import React, { useId } from 'react';
import ToggleSwitch from './ToggleSwitch';

export default function SettingRow({ title, description, checked, onToggle, children }) {
  const id = useId();
  return (
    <div className="setting-row">
      <div className="min-w-0">
        <div id={id} className="text-[13px] font-medium text-[var(--text-hi)]">
          {title}
        </div>
        {description && (
          <p className="text-xs text-[var(--text-mid)] mt-1 leading-relaxed">{description}</p>
        )}
      </div>
      <div className="setting-control">
        {children || <ToggleSwitch checked={!!checked} onChange={onToggle} labelledBy={id} />}
      </div>
    </div>
  );
}
