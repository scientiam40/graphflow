import {useEffect} from "react";

/** Focus a routed object only on initial data arrival; saves never steal focus. */
export function useObjectAnchor(kind:string,ready:boolean) {
  useEffect(()=>{
    if(!ready)return;
    const parts=location.hash.slice(1).split("/");
    const object=kind==="decision"&&parts[1]==="decision"?parts[2]:parts[1];
    if(!object)return;
    const frame=requestAnimationFrame(()=>{
      let id:string;try{id=decodeURIComponent(object.split("?")[0]);}catch{return;}
      const element=document.getElementById(`${kind}-${id}`);
      if(element){element.scrollIntoView({block:"center"});element.focus({preventScroll:true});}
    });
    return()=>cancelAnimationFrame(frame);
  },[kind,ready]);
}
