import {test, expect, type Page} from "@playwright/test";

async function login(page: Page) {
  await page.goto("/#choice");
  await expect(page.getByLabel("Логин", {exact: true})).toHaveValue("Админ");
  await page.getByRole("button", {name: "Войти", exact: true}).click();
  await expect(page.getByRole("heading", {name: "Сравните варианты и примите решение"})).toBeVisible();
}

test("choose an alternative, approve, reload, inspect history and protect unsaved edits", async ({page}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await login(page);
  await page.getByRole("button", {name: "Добавить критерий", exact: true}).click();
  await page.getByRole("textbox", {name: "Критерий", exact: true}).fill("Реализуемость");
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", {name: "Добавить вариант", exact: true}).click();
    await page.getByRole("textbox", {name: "Название", exact: true}).nth(i).fill(i === 0 ? "Рост" : "Стабилизация");
    await page.getByRole("textbox", {name: "Содержание и ожидаемый эффект", exact: true}).nth(i).fill(i === 0 ? "Расширить производство" : "Улучшить планирование");
    await page.getByRole("textbox", {name: "Риски и ограничения", exact: true}).nth(i).fill("Проверить спрос и сроки");
    await page.getByRole("textbox", {name: "Необходимые ресурсы и предположения", exact: true}).nth(i).fill("Команда и бюджет проекта");
    await page.getByRole("spinbutton", {name: "Реализуемость · вес 1", exact: true}).nth(i).fill(i === 0 ? "5" : "3");
  }
  await page.getByRole("combobox", {name: "Выбранный вариант", exact: true}).selectOption({label: "Стабилизация"});
  const reason = page.getByRole("textbox", {name: "Почему выбран этот вариант, а остальные отклонены", exact: true});
  await reason.fill("Выбран меньший риск; расширение отложено до проверки спроса");
  await page.getByRole("checkbox", {name: "Ограничения планирования", exact: true}).check();
  await page.getByRole("checkbox", {name: "Увеличить выручку от промышленных клиентов", exact: true}).check();
  await page.getByRole("button", {name: "Сохранить сравнение", exact: true}).click();
  await expect(page.getByText("Сравнение вариантов сохранено.", {exact: true})).toBeVisible();
  await expect(page.getByText("Взвешенная оценка: 5", {exact: true})).toBeVisible();
  await expect(page.getByText("Взвешенная оценка: 3", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Согласовать решение", exact: true}).click();
  await expect(page.getByText(/^Согласовано: Админ/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Согласовано: Админ/)).toBeVisible();
  await page.screenshot({path: testInfo.outputPath("strategy-approved.png"), fullPage: true});
  await page.getByText(/Согласование · версия 2/).click();
  await expect(page.getByText("Выбор: Стабилизация", {exact: true})).toBeVisible();
  await reason.fill("Уточнённое решение с несохранённым текстом");
  await page.getByRole("button", {name: "Диагностика организации", exact: true}).click();
  await expect(page).toHaveURL(/#choice$/);
  await expect(page.getByRole("alert")).toContainText("Сохраните стратегический выбор");
  await expect(reason).toHaveValue("Уточнённое решение с несохранённым текстом");
  await page.getByRole("button", {name: "Сохранить сравнение", exact: true}).click();
  await expect(page.getByText("Черновик стратегического решения", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Диагностика организации", exact: true}).click();
  await expect(page.getByRole("heading", {name: "На чём основана исходная картина"})).toBeVisible();
  expect(errors).toEqual([]);
});

test("strategic choice remains usable on a narrow screen", async ({page}, testInfo) => {
  await page.setViewportSize({width: 390, height: 844});
  await login(page);
  await expect(page.getByRole("button", {name: "Добавить вариант", exact: true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({path: testInfo.outputPath("strategy-mobile.png"), fullPage: true});
});

test("charter and diagnosis keep edits, require renewed approval and block unverified findings", async ({page}) => {
  await login(page);
  await page.getByRole("button", {name: "Консалтинговый проект", exact: true}).click();
  const problem = page.getByRole("textbox", {name: /Проблема организации/});
  await problem.fill("Уточнённая задача для проверки UI");
  await page.getByRole("button", {name: "Сохранить постановку задачи", exact: true}).click();
  await expect(page.getByText("Постановка задачи сохранена.", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: "Согласовать постановку задачи", exact: true}).click();
  await expect(page.getByText(/^Согласовано: Админ/)).toBeVisible();
  await page.reload();
  await expect(problem).toHaveValue("Уточнённая задача для проверки UI");
  await page.getByRole("button", {name: "Диагностика организации", exact: true}).click();
  await expect(page.getByText(/Требуется пересмотр: постановка задачи/)).toBeVisible();
  await page.getByRole("button", {name: "Согласовать исходную картину", exact: true}).click();
  await expect(page.getByText(/^Согласовано: Админ/)).toBeVisible();
  const summary = page.getByRole("textbox", {name: "Основные выводы и ограничения диагностики", exact: true});
  await summary.fill("Уточнённая исходная картина");
  await page.getByRole("button", {name: "Консалтинговый проект", exact: true}).click();
  await expect(page).toHaveURL(/#diagnosis$/);
  await expect(summary).toHaveValue("Уточнённая исходная картина");
  await page.getByRole("button", {name: "Сохранить диагностику", exact: true}).click();
  await expect(page.getByText("Черновик · исходная картина ещё не согласована", {exact: true})).toBeVisible();
  await page.getByRole("button", {name: /Ограничения планирования.*Проблема/}).click();
  await page.getByRole("combobox", {name: "Степень подтверждения", exact: true}).selectOption("unverified");
  await page.getByRole("button", {name: "Сохранить диагностику", exact: true}).click();
  await expect(page.getByRole("button", {name: "Согласовать исходную картину", exact: true})).toBeDisabled();
  await page.reload();
  await expect(summary).toHaveValue("Уточнённая исходная картина");
});
