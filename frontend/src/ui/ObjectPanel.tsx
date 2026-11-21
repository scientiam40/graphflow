import {useEffect, useId, useRef, type ReactNode} from "react";

/** Nonmodal detail pane: the list remains available; dialogs retain their own focus. */
export function ObjectPanel({title,objectId,onClose,children,actions,label="Карточка объекта"}: {
  title:string;objectId:string;onClose:()=>void;children:ReactNode;actions?:ReactNode;label?:string;
}) {
  const id=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const close=useRef(onClose);close.current=onClose;
  useEffect(()=>{
    const trigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
    heading.current?.focus();
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape"&&!document.querySelector("dialog[open]")) {e.preventDefault();close.current();}
    };
    window.addEventListener("keydown",escape);
    return ()=>{window.removeEventListener("keydown",escape);if(trigger?.isConnected)trigger.focus();};
  },[objectId]);
  return <section className="gf-object-panel" aria-labelledby={id} data-testid="object-panel">
    <header className="gf-object-panel-toolbar"><span>{label}</span><div>{actions}<button type="button" className="secondary" onClick={onClose} aria-label="Закрыть карточку">Закрыть</button></div></header>
    <div className="gf-object-panel-body"><h2 id={id} title={title} ref={heading} tabIndex={-1}>{title}</h2>{children}</div>
  </section>;
}
