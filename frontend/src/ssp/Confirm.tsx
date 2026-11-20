import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
type Ask = (message: string, confirmLabel?: string) => Promise<boolean>;
const Context = createContext<Ask | null>(null);
export function useConfirm(): Ask {
  const ask = useContext(Context);
  if (!ask) throw new Error("Confirmation provider is missing");
  return ask;
}
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{
    message: string;
    label: string;
  } | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const trigger = useRef<HTMLElement|null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (request) dialog.current?.showModal();
  }, [request]);
  function finish(value: boolean) {
    dialog.current?.close();
    resolver.current?.(value);
    resolver.current = null;
    setRequest(null);
    queueMicrotask(()=>trigger.current?.focus());
  }
  function ask(message: string, label = "Продолжить") {
    return new Promise<boolean>((resolve) => {
      if (resolver.current) resolver.current(false);
      trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
      resolver.current = resolve;
      setRequest({ message, label });
    });
  }
  return (
    <Context.Provider value={ask}>
      {children}
      {request && (
        <dialog
          ref={dialog}
          aria-labelledby="gf-confirm-title"
          aria-describedby="gf-confirm-description"
          className="modal confirm-dialog"
          onCancel={(e) => {
            e.preventDefault();
            finish(false);
          }}
        >
          <header>
            <h2 id="gf-confirm-title">Подтверждение действия</h2>
          </header>
          <p className="dialog-text" id="gf-confirm-description">{request.message}</p>
          <div className="modal-actions">
            <button autoFocus className="secondary" onClick={() => finish(false)}>
              Отмена
            </button>
            <button className="primary" onClick={() => finish(true)}>
              {request.label}
            </button>
          </div>
        </dialog>
      )}
    </Context.Provider>
  );
}
