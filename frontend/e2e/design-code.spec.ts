import { test, expect } from "@playwright/test";
import { prepareExecution } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";
for (const width of [390, 1280])
  test(`VIS-01 ADAPT-01 component reference ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/design-code.html");
    await page.evaluate(() => document.fonts.ready);
    const violations = (
      await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
    ).violations;
    expect(
      violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      })),
    ).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(page.getByTestId("component-catalog")).toHaveScreenshot(
      `components-${width}.png`,
      { animations: "disabled", maxDiffPixelRatio: 0.01 },
    );
  });
test("KEY-01 TABLE-02 sorting, search, reset and focus restoration", async ({
  page,
}) => {
  await page.goto("/design-code.html");
  await page.getByRole("button", { name: "Название", exact: true }).click();
  await expect(page.locator("tbody tr").first()).toContainText("Качество");
  await page.getByRole("searchbox").fill("не существует");
  await expect(
    page.getByText("По вашему запросу ничего не найдено"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Сбросить поиск" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  const trigger = page.getByRole("button", { name: "Открыть диалог" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Подтверждение действия" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Отмена", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
test("FORM-02 SAVE-02 SAVE-03 invalid field, server failure and conflict preserve the draft", async ({
  page,
}) => {
  await page.request.post("/api/ssp/login", { data: { login: "Админ" } });
  const response = await page.request.post("/api/ssp/projects", {
    data: { name: "Проверка дизайн-кода" },
  });
  const project = await response.json();
  await page.addInitScript(
    (id) => localStorage.setItem("ssp-project", id),
    project.id,
  );
  await page.goto("/#acceptance");
  await page.getByText("Добавить результат", { exact: true }).click();
  await page
    .getByRole("button", { name: "Создать результат", exact: true })
    .click();
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Сбросить ввод формы", exact: true })
    .first()
    .click();
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).not.toHaveAttribute("aria-invalid", "true");
  await page
    .getByLabel("Название результата", { exact: true })
    .fill("Мой текст");
  await page
    .getByLabel("Содержание передаваемого результата", { exact: true })
    .fill("Сохранить мой результат");
  await page
    .getByLabel("Критерии приёмки результата", { exact: true })
    .fill("Критерии");
  await page
    .getByLabel("Представитель заказчика", { exact: true })
    .selectOption({ label: "Админ" });
  const path = `**/api/ssp/projects/${project.id}/acceptance`;
  await page.route(path, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Результат изменился. Обновите страницу.",
          }),
        })
      : route.continue(),
  );
  await page
    .getByRole("button", { name: "Создать результат", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Открыть актуальные данные отдельно" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).toHaveValue("Мой текст");
  await page
    .getByRole("button", { name: "Диагностика организации", exact: true })
    .click();
  await expect(page).toHaveURL(/#acceptance$/);
  await page.evaluate(() => {
    location.hash = "choice";
  });
  await expect(page).toHaveURL(/#acceptance$/);
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).toHaveValue("Мой текст");
  await page.unroute(path);
  await page.route(path, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 503,
          contentType: "text/plain",
          body: "unavailable",
        })
      : route.continue(),
  );
  await page
    .getByRole("button", { name: "Создать результат", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Сервис временно недоступен",
  );
  await expect(
    page.getByLabel("Название результата", { exact: true }),
  ).toHaveValue("Мой текст");
  await page.unroute(path);
  let writes = 0;
  await page.route(path, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    writes++;
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Повторите действие позже" }),
    });
  });
  await page.evaluate(() => {
    const form = document.querySelector("form.work-form")!;
    for (let i = 0; i < 2; i++)
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
  });
  await expect(page.getByRole("alert")).toContainText(
    "Повторите действие позже",
  );
  expect(writes).toBe(1);
});

test("NAV-02 project survives another tab and 719 requests retain their own scope", async ({
  page,
  context,
}) => {
  await page.request.post("/api/ssp/login", { data: { login: "Админ" } });
  const a = await (
    await page.request.post("/api/ssp/projects", {
      data: { name: "Первая вкладка" },
    })
  ).json();
  const b = await (
    await page.request.post("/api/ssp/projects", {
      data: { name: "Вторая вкладка" },
    })
  ).json();
  await page.addInitScript(
    (id) => sessionStorage.setItem("ssp-project", id),
    a.id,
  );
  await page.goto("/#acceptance");
  const second = await context.newPage();
  await second.addInitScript(
    (id) => sessionStorage.setItem("ssp-project", id),
    b.id,
  );
  await second.goto("/#acceptance");
  await expect(
    second.getByLabel("Выбрать проект", { exact: true }),
  ).toHaveValue(b.id);
  await page.reload();
  await expect(page.getByLabel("Выбрать проект", { exact: true })).toHaveValue(
    a.id,
  );
  let scoped = "";
  await page.route("**/719/api/session", async (route) => {
    scoped = route.request().headers()["x-graphflow-project"];
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ authenticated: false }),
    });
  });
  await page.getByRole("button", { name: "719", exact: true }).click();
  await expect.poll(() => scoped).toBe(a.id);
  await second.close();
});

test("TABLE-02 monthly KPI search and state filter combine and reset", async ({
  page,
}) => {
  const f = await prepareExecution(page, "Проверка фильтров показателей");
  await f.json(f.base + "/execution", {
    action: "save",
    version: 0,
    payload: {
      initiatives: [],
      reviews: [
        {
          id: "filter-review",
          period: "2026-10",
          summary: "Проверка",
          explanations: {},
          decisions: [],
        },
      ],
    },
  });
  const current = await f.json(f.base + "/execution");
  const metrics = current.reviews["filter-review"].metrics;
  await page.reload();
  await page
    .getByLabel("Фильтр: Состояние показателя", { exact: true })
    .selectOption("missing");
  await expect(
    page.getByText(
      `Найдено: ${metrics.filter((m: { missing: boolean }) => m.missing).length} из ${metrics.length}`,
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByRole("searchbox", {name: "Поиск в таблице «План и факт показателей»"}).fill("нет такого показателя");
  await expect(
    page.getByText("По вашему запросу ничего не найдено"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Сбросить поиск и фильтры", exact: true })
    .click();
  await expect(
    page
      .getByRole("table", { name: "План и факт показателей", exact: true })
      .locator("tbody tr"),
  ).toHaveCount(metrics.length);
});
