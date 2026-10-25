import React from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warn' | 'info';
  message: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col space-y-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto p-3.5 rounded-xl border shadow-xl flex items-start space-x-3 transition-all animate-in slide-in-from-right duration-200 ${
            t.type === 'success'
              ? 'bg-slate-900/95 border-emerald-500/50 text-emerald-200'
              : t.type === 'error'
              ? 'bg-slate-900/95 border-rose-500/50 text-rose-200'
              : t.type === 'warn'
              ? 'bg-slate-900/95 border-amber-500/50 text-amber-200'
              : 'bg-slate-900/95 border-cyan-500/50 text-cyan-200'
          }`}
        >
          <div className="shrink-0 mt-0.5">
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400" />
            )}
          </div>
          <p className="text-xs flex-1 font-medium leading-relaxed">{t.message}</p>
          <button
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-white transition-colors cursor-pointer"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
