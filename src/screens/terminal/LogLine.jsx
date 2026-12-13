import React from 'react';
import LogContent from '../../components/ui/LogContent';

const LogLine = React.memo(function LogLine({ entry, lineNumber, showRaw, active }) {
  const { isError, isSuccess, isInfo } = entry;
  return (
    <div
      data-log-id={entry.id}
      className={`log-line ${active ? 'log-line-selected' : ''} flex items-start px-2 py-0.5 rounded leading-relaxed ${
        isError
          ? 'is-error bg-red-500/10 text-red-300'
          : isSuccess
            ? 'is-success bg-emerald-500/10 text-emerald-300'
            : isInfo
              ? 'is-info theme-accent-text'
              : 'text-zinc-300 hover:bg-white/[0.02]'
      }`}
    >
      <span className="text-zinc-500 select-none mr-2.5 text-[12px] min-w-[2.2rem] text-right tabular-nums">
        {lineNumber}
      </span>
      <span className={`log-line-level${isError || isSuccess || isInfo ? ' has-badge' : ''}`}>
        {isError ? 'Erreur' : isSuccess ? 'Succès' : isInfo ? 'Info' : ''}
      </span>
      <span className="flex-1">
        <LogContent text={entry.raw} interpretAnsi={!showRaw} />
      </span>
    </div>
  );
});

export default LogLine;
