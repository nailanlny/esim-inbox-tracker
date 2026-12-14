import { createContext, ReactNode, useCallback, useContext, useRef, useState } from "react";

// App-wide toasts, for results that arrive after the click that caused them (e.g. a background
// process finishing minutes later). Replaces window.alert() everywhere.
type ToastKind = "success" | "error" | "warning" | "info";
interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  action?: { label: string; onClick: () => void };
}

// For code outside a component's render (mutation callbacks in page-level hooks): the provider
// registers its show function here.
let showOutside: ((toast: Omit<Toast, "id">) => void) | null = null;

// A failed request, in place of window.alert(): title says what failed, message is the server's reason.
export function toastError(err: unknown, title: string) {
  const reason = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  const toast = { kind: "error" as const, title, message: typeof reason === "string" ? reason : undefined };
  if (showOutside) showOutside(toast);
  else window.alert(toast.message ?? title);
}

const ToastContext = createContext<(toast: Omit<Toast, "id">) => void>(() => {});

const ALERT_CLASS: Record<ToastKind, string> = {
  success: "alert-success",
  error: "alert-error",
  warning: "alert-warning",
  info: "alert-info",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (toast: Omit<Toast, "id">) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-3), { ...toast, id }]);
      // Errors stay until dismissed - they usually need reading, not just noticing.
      if (toast.kind !== "error") setTimeout(() => dismiss(id), 8_000);
    },
    [dismiss]
  );

  showOutside = show;

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast toast-end toast-bottom z-50" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className={`alert ${ALERT_CLASS[t.kind]} max-w-sm items-start shadow-lg`}>
            <div className="flex-1 text-sm">
              <p className="font-semibold">{t.title}</p>
              {t.message && <p className="mt-0.5 whitespace-normal">{t.message}</p>}
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action!.onClick();
                    dismiss(t.id);
                  }}
                  className="btn btn-xs mt-2"
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button type="button" onClick={() => dismiss(t.id)} className="btn btn-ghost btn-xs btn-circle" aria-label="Dismiss">
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
