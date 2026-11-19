export type Organization = {
  id: string;
  name: string;
  can_create: boolean;
  can_manage: boolean;
};
export type Session = {
  authenticated: boolean;
  user_id?: number;
  system_admin?: boolean;
  username?: string;
  organizations?: Organization[];
};
export type Case = {
  id: string;
  title: string;
  product: string;
  code: string;
  organization: string;
  organization_id: string;
  role: string;
  status: string;
  revision: number;
  documents_count: number;
  updated_at: string;
  assessment: "not_performed";
};
export type DocumentFile = {
  document_id: string;
  number: number;
  current: boolean;
  current_version_id: string | null;
  versions_count: number;
  id: string;
  name: string;
  size: number;
  sha256: string;
  state: string;
  created_at: string;
};
export type Audit = {
  id: number;
  action: string;
  actor: string;
  created_at: string;
  details: Record<string, unknown>;
};
export type Page<T> = { items: T[]; count: number; page: number };
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
let projectContext = "";
export function setProjectContext(projectId: string) {projectContext = projectId;}
export async function request<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (projectContext && !headers.has("X-Graphflow-Project")) headers.set("X-Graphflow-Project", projectContext);
  const csrf = document.cookie
    .split("; ")
    .find((x) => x.startsWith("csrftoken="))
    ?.split("=")[1];
  if (csrf) headers.set("X-CSRFToken", decodeURIComponent(csrf));
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(url, {...init, headers, credentials: "same-origin"});
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError("Не удалось связаться с системой. Проверьте соединение и повторите действие. Введённые данные остаются на экране.", 0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(
      body.error || "Не удалось выполнить запрос. Повторите действие.",
      response.status,
    );
  }
  return response.json() as Promise<T>;
}
export async function downloadInventory(caseId: string) {
  const csrf =
    document.cookie
      .split("; ")
      .find((x) => x.startsWith("csrftoken="))
      ?.split("=")[1] || "";
  const response = await fetch("/719/api/cases/" + caseId + "/inventory", {
    method: "POST",
    headers: { "X-CSRFToken": decodeURIComponent(csrf), "X-Graphflow-Project": projectContext },
  });
  if (!response.ok) throw new Error("Не удалось сформировать опись.");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "inventory-draft.docx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
