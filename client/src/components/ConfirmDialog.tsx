import { ReactNode, useEffect, useRef, useState } from "react";

// The app's own "are you sure" dialog, in place of window.confirm(): same look as the other modals,
// a clear title and a red button for destructive actions. Called from event handlers anywhere:
//
//   if (await confirmDialog({ title: `Delete device "${device.label}"?`, confirmLabel: "Delete", danger: true })) ...

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let open: ((pending: Pending) => void) | null = null;

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  // Before the provider mounts there's nothing to show it in - fall back rather than lose the question.
  if (!open) return Promise.resolve(window.confirm(options.title));
  return new Promise((resolve) => open!({ ...options, resolve }));
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    open = setPending;
    return () => {
      open = null;
    };
  }, []);
  // Focus starts on Cancel, so Enter never deletes by accident.
  useEffect(() => {
    if (pending) cancelRef.current?.focus();
  }, [pending]);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <>
      {children}
      {pending && (
        <dialog open className="modal modal-open" aria-labelledby="confirm-title" onKeyDown={(e) => e.key === "Escape" && close(false)}>
          <div className="modal-box max-w-md">
            <h3 id="confirm-title" className="text-lg font-bold">
              {pending.title}
            </h3>
            {pending.message && <div className="mt-2 text-sm text-base-content/70">{pending.message}</div>}
            <div className="modal-action">
              <button ref={cancelRef} type="button" onClick={() => close(false)} className="btn btn-ghost">
                Cancel
              </button>
              <button type="button" onClick={() => close(true)} className={`btn ${pending.danger ? "btn-error" : "btn-primary"}`}>
                {pending.confirmLabel ?? "Confirm"}
              </button>
            </div>
          </div>
          <label className="modal-backdrop" onClick={() => close(false)}>
            <button type="button" tabIndex={-1} aria-hidden>
              close
            </button>
          </label>
        </dialog>
      )}
    </>
  );
}
