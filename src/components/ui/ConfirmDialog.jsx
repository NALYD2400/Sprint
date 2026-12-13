import React, { useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import Modal from './Modal';

/**
 * Dialogue de confirmation réutilisable pour toutes les actions
 * destructives (suppression projet/serveur, kill de PID...).
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  details = null,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  danger = false,
  onConfirm,
  onCancel,
}) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen={open} onClose={onCancel} dismissible={!busy} maxWidth="max-w-[440px]">
      <div className="p-5 pb-4 space-y-4">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              danger
                ? 'bg-rose-500/12 border-rose-500/25 text-rose-400'
                : 'bg-[var(--surface-2)] border-[var(--line-strong)] text-[var(--text-hi)]'
            }`}
          >
            {danger ? (
              <AlertTriangle className="w-[18px] h-[18px]" />
            ) : (
              <HelpCircle className="w-[18px] h-[18px]" />
            )}
          </div>
          <div className="min-w-0 pt-0.5">
            <h3 className="text-[15px] font-semibold text-[var(--text-hi)] leading-snug">
              {title}
            </h3>
            {message && (
              <p className="text-[13px] text-[var(--text-mid)] mt-1.5 leading-relaxed break-words">
                {message}
              </p>
            )}
          </div>
        </div>

        {details && <div className="confirm-details-card">{details}</div>}
      </div>

      <div className="confirm-dialog-footer">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="btn cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy}
          className={`confirm-action-btn ${danger ? 'confirm-danger-btn' : 'theme-accent-btn'}`}
        >
          {busy ? 'En cours…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
