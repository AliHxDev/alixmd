import React from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from 'lucide-react';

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
    <div className="fixed bottom-5 right-5 z-50 flex flex-col space-y-2.5 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto exec-glass rounded-2xl p-3.5 flex items-start gap-3 transition-all"
        >
          <div
            className={`w-7 h-7 rounded-xl shrink-0 flex items-center justify-center border ${
              t.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                : t.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-600'
                : t.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-600'
                : 'bg-blue-50 border-blue-200 text-blue-600'
            }`}
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4" />
            ) : t.type === 'warn' ? (
              <AlertTriangle className="w-4 h-4" />
            ) : (
              <Info className="w-4 h-4" />
            )}
          </div>
          <p className="text-xs flex-1 font-semibold text-slate-800 leading-relaxed pt-0.5">
            {t.message}
          </p>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
