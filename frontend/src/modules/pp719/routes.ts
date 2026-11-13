export const caseTabs = ["overview", "products", "workflow", "forms", "documents", "sources", "approvals", "history", "graph", "participants", "processing", "route", "roadmap"] as const;
export type CaseTab = typeof caseTabs[number];
export type CaseRoute = {caseId: string; tab: CaseTab; project?: string; document?: string};
const identifier = /^[a-zA-Z0-9_-]{1,80}$/;

export function readCaseRoute(hash: string): CaseRoute | null {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/");
  if (parts.length !== 4 || parts[0] !== "pp719" || parts[1] !== "cases" || !identifier.test(parts[2])) return null;
  if (!caseTabs.includes(parts[3] as CaseTab)) return null;
  const params = new URLSearchParams(query);
  const project = params.get("project") || undefined;
  const document = params.get("document") || undefined;
  if ((project && !identifier.test(project)) || (document && !identifier.test(document))) return null;
  return {caseId: parts[2], tab: parts[3] as CaseTab, project, document: parts[3] === "forms" ? document : undefined};
}

export function caseHash(route: CaseRoute): string {
  const params = new URLSearchParams();
  if (route.project) params.set("project", route.project);
  if (route.tab === "forms" && route.document) params.set("document", route.document);
  const query = params.toString();
  return `#pp719/cases/${route.caseId}/${route.tab}${query ? "?" + query : ""}`;
}
