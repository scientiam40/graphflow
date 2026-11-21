import {createElement} from "react";
import registry from "./icons.json";

const navigation: Record<string,string> = {
  overview:"HomeIcon",
  organization:"PeopleFillIcon", company:"PeopleFillIcon", execution:"PortfolioIcon",
  strategy:"GoalSimpleFillIcon", choice:"GoalSimpleFillIcon", governance:"PortfolioIcon",
  consulting:"ProjectIcon", diagnosis:"SearchIcon", acceptance:"CheckCircleIcon",
  processes:"WorkFillIcon", implementation:"WorkFillIcon", ksu:"WorkFillIcon",
  graph:"LinkIcon", shared719:"LinkIcon", settings:"SettingsMiniIcon",
  pp719:"KnowledgeFillIcon", model:"KnowledgeFillIcon", menu:"BurgerExpandIcon",
};

export function ProductIcon({name}: {name:string}) {
  const icon = registry.find(i => i.name === (navigation[name] || name)) || registry.find(i => i.name === "ProjectIcon")!;
  return <svg className="gf-icon" width="16" height="16" viewBox={icon.viewBox} aria-hidden="true" focusable="false">
    {icon.parts.map((part,index) => createElement(part.tag, {...part.attributes,fill:part.fill,stroke:part.stroke,strokeWidth:part.strokeWidth,key:index}))}
  </svg>;
}
