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
    <div className="fixed bottom-5 right-5 z-50 flex flex-col space-y-2.5 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto liquid-glass-box rounded-2xl p-3.5 flex items-start space-x-3 transition-all animate-in slide-in-from-right duration-200"
        >
          <div
            className={`w-7 h-7 rounded-full glass-orb shrink-0 flex items-center justify-center ${
              t.type === 'success'
                ? 'glass-orb-green'
                : t.type === 'error'
                ? 'glass-orb-red'
                : t.type === 'warn'
                ? 'glass-orb-amber'
                : 'glass-orb-blue'
            }`}
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-white" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-white" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#09090b]" />
            )}
          </div>
          <p className="text-xs flex-1 font-bold text-[#09090b] leading-relaxed pt-0.5">
            {t.message}
          </p>
          <button
            onClick={() => onDismiss(t.id)}
            className="w-6 h-6 rounded-full glass-orb text-[#52525b] hover:text-[#09090b] flex items-center justify-center cursor-pointer"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
