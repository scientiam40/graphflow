import {createContext, useContext, useEffect, useState, type ReactNode} from "react";

type Theme = "light" | "dark";
const Context = createContext<{theme: Theme; toggle: () => void}>({theme:"light",toggle:()=>{}});
export const useProductTheme = () => useContext(Context);
export function ProductThemeProvider({children}: {children: ReactNode}) {
  const [theme,setTheme] = useState<Theme>(() => {
    try {const saved=localStorage.getItem("graphflow-theme");if(saved==="light"||saved==="dark")return saved;} catch { /* Storage may be unavailable. */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(()=>{
    document.documentElement.dataset.gfTheme=theme;
    try {localStorage.setItem("graphflow-theme",theme);} catch { /* Appearance still works without persistence. */ }
  },[theme]);
  return <Context.Provider value={{theme,toggle:()=>setTheme(t=>t==="light"?"dark":"light")}}>{children}</Context.Provider>;
}
