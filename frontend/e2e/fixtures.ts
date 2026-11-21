import {expect, type Page} from "@playwright/test";

export async function openSection(page:Page,title:string) {
  const nav=page.getByRole("navigation",{name:"Разделы Graphflow",exact:true});
  await nav.getByRole("searchbox",{name:"Поиск разделов",exact:true}).fill(title);
  await nav.getByRole("button",{name:title,exact:true}).click();
}

export async function prepareExecution(page: Page, name: string) {
  const root = "/api/ssp/";
  async function json(path: string, data?: unknown, method = "PUT") {
    const result = data === undefined ? await page.request.get(root + path) : await page.request.fetch(root + path, {method, data});
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  await json("login", {login: "Админ"}, "POST");
  const list = await json("projects");
  const source = await json(`projects/${list[0].id}`);
  const project = await json("projects", {name, engagement_name: "UI исполнения"}, "POST");
  const base = `projects/${project.id}`;
  await json(base, {revision: project.revision, state: {...source.state, company: {...source.state.company, name}}});
  await json(base + "/consulting", {action: "save", version: 1, fields: {problem: "Сроки", outcome: "Сократить задержки", scope: "Планирование", exclusions: "Без замены ERP", sponsor: "Тестовый заказчик"}});
  await json(base + "/consulting", {action: "approve", version: 2});
  await json(base + "/diagnosis", {action: "save", version: 0, payload: {sources: [], summary: "Учебная диагностика", findings: [{id: "finding", name: "Сроки заказов", kind: "problem", description: "Проверить причины", status: "assumption", source_ids: [], reason: "Провести замер", owner_id: "p1", check_due: "2027-01-01", object_ref: "processes:pr1"}]}});
  const diagnosis = await json(base + "/diagnosis");
  await json(base + "/diagnosis", {action: "approve", version: diagnosis.version, context: diagnosis.context});
  await json(base + "/strategic-choice", {action: "save", version: 0, payload: {criteria: [{id: "c1", name: "Реализуемость", weight: 1}], options: ["Стабилизация", "Рост"].map((label, i) => ({id: `option${i}`, name: label, description: "Учебный вариант", risks: "Оценить спрос", resources: "Команда", scores: {c1: i ? 3 : 5}})), selected_id: "option0", reason: "Сначала стабилизировать сроки", finding_ids: ["finding"], goal_ids: ["g2"]}});
  const choice = await json(base + "/strategic-choice");
  await json(base + "/strategic-choice", {action: "approve", version: choice.version, context: choice.context});
  await page.addInitScript(projectId => localStorage.setItem("ssp-project", projectId), project.id);
  await page.goto("/#execution");
  await expect(page.getByRole("heading", {name: "От инициатив к управленческим решениям"})).toBeVisible();
  return {json, base, metrics: source.state.metrics as {id: string; name: string; unit: string}[]};
}

