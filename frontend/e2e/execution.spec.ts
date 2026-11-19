import {test, expect, type Page} from "@playwright/test";

import {prepareExecution as prepare} from "./fixtures";

async function save(page: Page) {
  await page.getByRole("button", {name: "Сохранить план исполнения", exact: true}).click();
  await expect(page.getByText("План исполнения сохранён.", {exact: true})).toBeVisible();
}

async function explain(page: Page, metrics: {id: string; name: string}[]) {
  for (const metric of metrics) {
    await page.getByRole("textbox", {name: `Объяснение: ${metric.name}`, exact: false}).fill("Причина обсуждена; уточним данные и проверим результат");
  }
}

async function close(page: Page, period: string) {
  await page.getByRole("button", {name: `Закрыть обзор ${period}`, exact: true}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Закрыть обзор", exact: true}).click();
  await expect(page.getByText("Обзор закрыт. Снимок данных и решений сохранён.", {exact: true})).toBeVisible();
}

test("two review cycles retain the old snapshot and require an explicit effect assessment", async ({page}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const fixture = await prepare(page, "Цикл исполнения стратегии");
  await page.getByRole("button", {name: "Добавить инициативу", exact: true}).click();
  await page.getByRole("textbox", {name: "Название инициативы", exact: true}).fill("Надёжность поставок");
  await page.getByRole("combobox", {name: "Ответственный", exact: true}).selectOption("p2");
  await page.getByLabel("Срок инициативы", {exact: true}).fill("2026-12-15");
  await page.getByRole("textbox", {name: "Необходимые ресурсы", exact: true}).fill("Команда планирования");
  await page.getByRole("textbox", {name: "Ожидаемый бизнес-эффект", exact: true}).fill("Меньше задержек заказов");
  await page.getByRole("checkbox", {name: "Расширить портфель заказчиков", exact: true}).check();
  await page.getByRole("checkbox", {name: "Согласовать план развития продаж", exact: true}).check();
  await page.getByRole("button", {name: "Добавить управленческий обзор", exact: true}).click();
  await page.getByLabel("Отчётный месяц", {exact: true}).fill("2026-10");
  await page.getByRole("textbox", {name: "Итог обзора", exact: true}).fill("Отклонения рассмотрены, назначена работа");
  await save(page);
  await explain(page, fixture.metrics);
  await page.getByRole("button", {name: "Добавить решение обзора", exact: true}).click();
  await page.getByRole("textbox", {name: "Управленческое решение", exact: true}).fill("Уточнить правила планирования");
  await page.getByRole("combobox", {name: "Ответственный", exact: true}).nth(1).selectOption("p2");
  await page.getByLabel("Срок решения", {exact: true}).fill("2026-12-15");
  await page.getByRole("combobox", {name: "Задача исполнения", exact: true}).selectOption("a2");
  await save(page);
  await close(page, "2026-10");
  const first = await fixture.json(fixture.base + "/execution");
  const firstId = first.payload.reviews[0].id;
  const original = await fixture.json(fixture.base + `/execution/reviews/${firstId}`);
  await expect(page.getByText("Уточнить правила планирования", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Открыть задачу поручения", exact: true}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", {name: /^Статус/}).selectOption("done");
  await dialog.getByRole("textbox", {name: /^Подтверждение завершения/}).fill("Правила утверждены протоколом");
  await dialog.getByRole("button", {name: "Сохранить", exact: true}).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText(/Задача завершена — оцените бизнес-эффект на обзоре/)).toBeVisible();
  await expect(page.getByText(/Задач выполнено: 1 из 1 · 100%/)).toBeVisible();
  expect(await fixture.json(fixture.base + `/execution/reviews/${firstId}`)).toEqual(original);
  await page.getByRole("button", {name: "Добавить управленческий обзор", exact: true}).click();
  await page.getByLabel("Отчётный месяц", {exact: true}).fill("2026-11");
  await page.getByRole("textbox", {name: "Итог обзора", exact: true}).fill("Проверен эффект предыдущего решения");
  await save(page);
  await explain(page, fixture.metrics);
  await page.getByRole("combobox", {name: "Обзор для проверки поручения", exact: true}).selectOption({label: "2026-11"});
  await page.getByRole("button", {name: "Добавить проверку поручения", exact: true}).click();
  await page.getByRole("textbox", {name: "Проверка бизнес-эффекта", exact: true}).fill("Задача выполнена, эффект ещё не достигнут; нужен следующий замер");
  await save(page);
  await close(page, "2026-11");
  await expect(page.getByText("Нет поручений без проверки исполнения и эффекта.", {exact: true})).toBeVisible();
  await page.reload();
  await expect(page.getByText("Нет поручений без проверки исполнения и эффекта.", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Показать зафиксированный обзор", exact: true}).first().click();
  await expect(page.locator(".delivery-snapshot")).toBeVisible();
  await page.screenshot({path: testInfo.outputPath("two-review-cycles.png"), fullPage: true});
  expect(errors).toEqual([]);
});

test("entering a zero fact updates the existing monthly observation without duplicates", async ({page}) => {
  const fixture = await prepare(page, "Проверка план-факт");
  const initial = await fixture.json(fixture.base);
  const count = initial.state.observations.filter((o: {metric_id: string; period: string}) => o.metric_id === "m1" && o.period === "2026-10").length;
  await page.getByRole("button", {name: "Добавить управленческий обзор", exact: true}).click();
  await page.getByLabel("Отчётный месяц", {exact: true}).fill("2026-10");
  await page.getByRole("textbox", {name: "Итог обзора", exact: true}).fill("Проверка факта");
  await save(page);
  const metric = fixture.metrics.find(m => m.id === "m1")!;
  await page.getByRole("button", {name: `Внести факт: ${metric.name}`, exact: true}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("spinbutton", {name: /^Фактическое значение/}).fill("0");
  await dialog.getByRole("button", {name: "Сохранить", exact: true}).click();
  await expect(dialog).not.toBeVisible();
  const row = page.getByRole("row").filter({has: page.getByRole("cell", {name: `${metric.name} · ${metric.unit}`, exact: true})});
  await expect(row.getByRole("cell").nth(2)).toHaveText("0");
  const updated = await fixture.json(fixture.base);
  const observations = updated.state.observations.filter((o: {metric_id: string; period: string}) => o.metric_id === "m1" && o.period === "2026-10");
  expect(observations).toHaveLength(count);
  expect(observations[0].value).toBe(0);
});

test("execution protects a draft and keeps the monthly table inside a narrow screen", async ({page}, testInfo) => {
  await page.setViewportSize({width: 390, height: 844});
  await prepare(page, "Мобильное исполнение");
  await page.getByRole("button", {name: "Добавить инициативу", exact: true}).click();
  const name = page.getByRole("textbox", {name: "Название инициативы", exact: true});
  await name.fill("План с несохранёнными изменениями");
  await page.getByRole("button", {name: "Стратегическое решение", exact: true}).click();
  await expect(page).toHaveURL(/#execution$/);
  await expect(name).toHaveValue("План с несохранёнными изменениями");
  await expect(page.getByRole("button", {name: "Создать задачу", exact: true})).toBeDisabled();
  await page.getByRole("button", {name: "Добавить управленческий обзор", exact: true}).click();
  await page.getByLabel("Отчётный месяц", {exact: true}).fill("2026-10");
  await page.getByRole("textbox", {name: "Итог обзора", exact: true}).fill("Проверка узкого экрана");
  await save(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({path: testInfo.outputPath("execution-mobile.png"), fullPage: true});
});

test("a project viewer can inspect canonical tasks but cannot edit the plan or task", async ({page}) => {
  const fixture = await prepare(page, "Наблюдатель исполнения");
  const email = `viewer-${Date.now()}@test.local`;
  await fixture.json("users", {email, name: "Наблюдатель", role: "viewer", password: "ViewerTest2026!"}, "POST");
  await fixture.json(fixture.base + "/members", {email, role: "viewer", expected_role: null});
  await fixture.json("login", {email, password: "ViewerTest2026!"}, "POST");
  await page.reload();
  await expect(page.getByRole("heading", {name: "От инициатив к управленческим решениям"})).toBeVisible();
  await expect(page.getByRole("button", {name: "Добавить инициативу", exact: true})).toHaveCount(0);
  await expect(page.getByRole("button", {name: "Создать задачу", exact: true})).toHaveCount(0);
  await page.getByRole("button", {name: "Согласовать план развития продаж · Запланировано", exact: true}).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", {name: /^Статус/})).toBeDisabled();
  await expect(dialog.getByRole("button", {name: "Сохранить", exact: true})).toHaveCount(0);
});
