import {test,expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("real 719 keeps the shared session and usable detail tabs in both themes",async({page})=>{
  test.skip(process.env.GRAPHFLOW_TEST_719!=="1","Requires the isolated Django 719 fixture; runs in the module workflow.");
  await page.request.post("/api/ssp/login",{data:{login:"Админ"}});
  const projects=await (await page.request.get("/api/ssp/projects")).json();
  const project=projects[0].id;
  const headers={"X-Graphflow-Project":project};
  const session=await (await page.request.get("/719/api/session",{headers})).json();
  expect(session.authenticated).toBe(true);
  const cookies=await page.context().cookies();
  const csrf=decodeURIComponent(cookies.find(c=>c.name==="csrftoken")!.value);
  const created=await page.request.post("/719/api/cases",{headers:{...headers,"X-CSRFToken":csrf},data:{organization_id:session.organizations[0].id,title:"Проверка общего интерфейса 719",product:"Учебное изделие"}});
  expect(created.ok(),await created.text()).toBe(true);
  const item=await created.json();
  await page.addInitScript(value=>sessionStorage.setItem("ssp-project",value),project);
  await page.goto(`/#pp719/cases/${item.id}/overview?project=${project}`);
  await expect(page.getByRole("heading",{name:"Проверка общего интерфейса 719",level:1,exact:true})).toBeVisible();
  const violations:unknown[]=[];
  for(const theme of ["light","dark"] as const){
    const label=theme==="dark"?"Включить тёмную тему":"Включить светлую тему";
    if(await page.getByRole("button",{name:label,exact:true}).count())await page.getByRole("button",{name:label,exact:true}).click();
    for(const tab of ["Обзор","Продукция","Требования и работы","Подготовка документов","Файлы дела","Сведения из источников","Согласование","История действий"]){
      await page.getByRole("tab",{name:tab,exact:true}).click();
      await expect(page.getByRole("tab",{name:tab,exact:true})).toHaveAttribute("aria-selected","true");
      await expect(page.getByText(/^(Загружаем|Загрузка)/)).toHaveCount(0);
      const result=(await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa"]).analyze()).violations;
      if(result.length)violations.push({tab,theme,errors:result.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,reason:n.failureSummary}))}))});
    }
  }
  expect(violations).toEqual([]);
  await page.getByRole("tab",{name:"Обзор",exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole("button",{name:"Реквизиты и документы",exact:true}).click();
  await expect(page).toHaveURL(/#company\/requisites$/);
  await expect(page.getByRole("heading",{name:"Вход в систему",exact:true})).toHaveCount(0);
});
