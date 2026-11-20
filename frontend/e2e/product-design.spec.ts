import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {prepareExecution} from "./fixtures";

test("shared shell and themes cover the working modules", async ({page}) => {
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  const violations:unknown[]=[];
  await prepareExecution(page,"Общая оболочка v3");
  for (const theme of ["light","dark"] as const) {
    const label=theme==="light"?"Включить светлую тему":"Включить тёмную тему";
    if(await page.getByRole("button",{name:label,exact:true}).count())await page.getByRole("button",{name:label,exact:true}).click();
    for(const [route,title] of [["organization","Профиль организации"],["consulting","Консалтинговый проект"],["diagnosis","Диагностика организации"],["strategy","Цели и показатели"],["execution","Исполнение стратегии"],["acceptance","Приёмка результатов"],["implementation","Внедрение процессов"],["governance","Контроль исполнения"],["shared719","Связи с 719"]]) {
      await page.getByRole("navigation",{name:"Разделы Graphflow",exact:true}).getByRole("button",{name:title,exact:true}).click();
      await expect(page).toHaveURL(new RegExp(`#${route}$`));
      await expect(page.getByRole("heading",{name:title,exact:true,level:1})).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-gf-theme",theme);
      await expect(page.getByText(/^(Загружаем|Открываем раздел)/)).toHaveCount(0);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      const result=(await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze()).violations;
      if(result.length) violations.push({route,theme,errors:result.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,reason:n.failureSummary}))}))});
    }
  }
  expect(errors).toEqual([]);
  expect(violations).toEqual([]);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Меню",exact:true}).click();
  await page.getByRole("navigation",{name:"Разделы Graphflow",exact:true}).getByRole("button",{name:"Исполнение стратегии",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Исполнение стратегии",level:1,exact:true})).toBeVisible();
  await expect(page.getByRole("navigation",{name:"Разделы Graphflow",exact:true})).not.toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("real initiative: list, detail, owner, due date, version, reload and theme", async ({page}) => {
  const fixture = await prepareExecution(page, "Карточка инициативы v3");
  await page.getByRole("button", {name:"Добавить инициативу",exact:true}).click();
  const panel = page.getByTestId("object-panel");
  await panel.getByLabel("Название инициативы",{exact:true}).fill("Новый цикл планирования");
  await panel.getByLabel("Ответственный",{exact:true}).selectOption("p2");
  await panel.getByLabel("Срок инициативы",{exact:true}).fill("2027-02-15");
  await page.getByRole("button",{name:"Сохранить план исполнения",exact:true}).click();
  await expect(page.getByText("План исполнения сохранён.",{exact:true})).toBeVisible();
  const first = await fixture.json(fixture.base + "/execution");
  expect(first.payload.initiatives[0]).toMatchObject({owner_id:"p2",due:"2027-02-15"});
  await panel.getByRole("button",{name:"Закрыть карточку"}).click();
  await page.getByRole("group",{name:"Инициативы стратегии",exact:true}).getByRole("button").click();
  await expect(panel.getByLabel("Ответственный",{exact:true})).toHaveValue("p2");
  await panel.getByLabel("Ответственный",{exact:true}).selectOption("p1");
  await panel.getByLabel("Срок инициативы",{exact:true}).fill("2027-03-01");
  await page.getByRole("button",{name:"Сохранить план исполнения",exact:true}).click();
  await expect(page.getByText("План исполнения сохранён.",{exact:true})).toBeVisible();
  const second = await fixture.json(fixture.base + "/execution");
  expect(second.version).toBe(first.version+1);
  expect((await fixture.json(fixture.base + `/execution/history/${first.version}`)).initiatives[0]).toMatchObject({owner_id:"p2",due:"2027-02-15"});
  await page.reload();
  await page.getByRole("group",{name:"Инициативы стратегии",exact:true}).getByRole("button").click();
  await expect(panel.getByLabel("Ответственный",{exact:true})).toHaveValue("p1");
  await expect(panel.getByLabel("Срок инициативы",{exact:true})).toHaveValue("2027-03-01");
  for (const theme of ["dark","light"] as const) {
    const label = theme === "dark" ? "Включить тёмную тему" : "Включить светлую тему";
    if (await page.getByRole("button",{name:label,exact:true}).count()) await page.getByRole("button",{name:label,exact:true}).click();
    await expect(page.locator("html")).toHaveAttribute("data-gf-theme",theme);
    expect((await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze()).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,reason:n.failureSummary}))}))).toEqual([]);
    await page.screenshot({path:`../.runtime/initiative-${theme}.png`,fullPage:true});
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-gf-theme","light");
});

test("initiative draft survives closing, failed save, conflict and blocked navigation", async ({page}) => {
  const fixture = await prepareExecution(page, "Защита инициативы v3");
  await page.getByRole("button",{name:"Добавить инициативу",exact:true}).click();
  await page.getByLabel("Название инициативы",{exact:true}).fill("Мой несохранённый текст");
  await page.getByRole("button",{name:"Закрыть карточку"}).click();
  await page.getByRole("group",{name:"Инициативы стратегии",exact:true}).getByRole("button").click();
  await expect(page.getByLabel("Название инициативы",{exact:true})).toHaveValue("Мой несохранённый текст");
  await page.getByRole("navigation",{name:"Разделы Graphflow",exact:true}).getByRole("button",{name:"Профиль организации",exact:true}).click();
  await expect(page).toHaveURL(/#execution$/);
  const pattern = `**/api/ssp/${fixture.base}/execution`;
  let writes=0;
  await page.route(pattern, async route => {
    if (route.request().method() !== "PUT") return route.continue();
    writes++;
    await new Promise(resolve=>setTimeout(resolve,150));
    await route.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"План уже изменён другим пользователем"})});
  });
  await page.locator("form.consulting-workspace").evaluate(form=>{
    form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
    form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  });
  await expect(page.getByRole("alert")).toContainText("изменён");
  expect(writes).toBe(1);
  await expect(page.getByLabel("Название инициативы",{exact:true})).toHaveValue("Мой несохранённый текст");
  await page.unroute(pattern);
  await page.getByRole("button",{name:"Сохранить план исполнения",exact:true}).click();
  await expect(page.getByText("План исполнения сохранён.",{exact:true})).toBeVisible();
});
