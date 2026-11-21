import {openSection} from "./fixtures";
import {test,expect,type Page} from "@playwright/test";
import {prepareExecution} from "./fixtures";

async function prepare(page:Page,route:string) {
  async function json(path:string,data?:unknown,method="PUT") {
    const response=data===undefined?await page.request.get("/api/ssp/"+path):await page.request.fetch("/api/ssp/"+path,{method,data});
    expect(response.ok(),await response.text()).toBe(true);return response.json();
  }
  const user=await json("login",{login:"Админ"},"POST");
  const list=await json("projects");const source=await json(`projects/${list[0].id}`);
  const project=await json("projects",{name:"Проверка жизненного цикла",engagement_name:"Изолированная проверка"},"POST");
  const base=`projects/${project.id}`;
  await json(base,{revision:project.revision,state:{...source.state,company:{...source.state.company,name:"Проверка жизненного цикла"}}});
  await page.addInitScript(id=>localStorage.setItem("ssp-project",id),project.id);
  await page.goto(`/#${route}`);
  return {json,base,project:project.id,user};
}
async function submitted(page:Page,button:string) {
  await page.getByRole("button",{name:button,exact:true}).click();
  await expect(page.getByRole("status").filter({hasText:"Изменения сохранены."})).toBeVisible();
}

test("customer acceptance returns a result, preserves remarks and accepts a revised version",async({page},testInfo)=>{
  const f=await prepare(page,"acceptance");
  await page.getByText("Добавить результат",{exact:true}).click();
  await page.getByLabel("Название результата",{exact:true}).fill("Стратегия развития");
  await page.getByLabel("Содержание передаваемого результата",{exact:true}).fill("Первый вариант стратегии");
  await page.getByLabel("Критерии приёмки результата",{exact:true}).fill("Согласованы цели и ресурсы");
  await page.getByLabel("Представитель заказчика",{exact:true}).selectOption(f.user.id);
  await submitted(page,"Создать результат");
  await submitted(page,"Передать заказчику");
  await page.getByLabel("Действие приёмки",{exact:true}).selectOption("return");
  await page.getByLabel("Замечание или основание решения",{exact:true}).fill("Добавить расчёт ресурсов");
  await submitted(page,"Зафиксировать решение");
  await expect(page.getByText(/Возвращено на доработку · версия/)).toBeVisible();
  await page.getByText("Доработать результат",{exact:true}).click();
  await page.getByLabel("Содержание передаваемого результата",{exact:true}).last().fill("Второй вариант: добавлен расчёт ресурсов");
  await submitted(page,"Сохранить доработку");
  await submitted(page,"Передать заказчику");
  await page.getByLabel("Действие приёмки",{exact:true}).selectOption("accept");
  await page.getByLabel("Замечание или основание решения",{exact:true}).fill("Все критерии выполнены");
  await submitted(page,"Зафиксировать решение");
  await page.reload();
  await expect(page.getByText(/Принято заказчиком · версия/)).toBeVisible();
  await page.getByText(/Версии и решения/).click();
  await expect(page.getByText("Добавить расчёт ресурсов",{exact:true})).toBeVisible();
  await expect(page.getByText("Первый вариант стратегии",{exact:true}).first()).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("accepted-result.png"),fullPage:true});
});

test("two projects reference one editable company directory; other companies stay isolated",async({page})=>{
  const f=await prepare(page,"organization");
  await page.getByText("Добавить общую запись",{exact:true}).click();
  await page.getByLabel("Название общей записи",{exact:true}).fill("Центр развития");
  await page.getByLabel("Описание общей записи",{exact:true}).fill("Общее подразделение компании");
  await submitted(page,"Создать общую запись");
  const second=await f.json("projects",{name:"",engagement_name:"Второй проект",organization_project:f.project},"POST");
  const secondProfile=await f.json(`projects/${second.id}/organization`);
  expect(secondProfile.records).toHaveLength(1);
  const record=secondProfile.records[0];
  await f.json(`projects/${second.id}/organization`,{action:"link",id:record.id});
  await f.json(`projects/${second.id}/organization`,{action:"record",kind:"units",id:record.id,version:record.version,name:"Единый центр развития",description:"Изменение видно в обоих проектах"});
  await page.reload();
  await expect(page.getByRole("heading",{name:"Единый центр развития",exact:true})).toBeVisible();
  const other=await f.json("projects",{name:"Другая отдельная компания"},"POST");
  expect((await f.json(`projects/${other.id}/organization`)).records).toHaveLength(0);
});

test("target process is edited, deployed, accepted and published with the former model preserved",async({page},testInfo)=>{
  const f=await prepare(page,"implementation");
  let model=await f.json(f.base);
  model.state.process_steps=[{id:"start1",name:"Принять заказ",description:"Вход",process_id:"pr1",scenario_id:"",kind:"operation",x:0,y:0},{id:"check1",name:"Проверить заказ",description:"Контроль",process_id:"pr1",scenario_id:"",kind:"decision",x:200,y:0}];
  model.state.process_flows=[{id:"flow1",name:"",process_id:"pr1",scenario_id:"",from_step_id:"start1",to_step_id:"check1"}];
  await f.json(f.base,{revision:model.revision,state:model.state});
  await page.reload();
  await page.getByText("Подготовить целевой вариант процесса",{exact:true}).click();
  await page.getByLabel("Исходный процесс",{exact:true}).selectOption("pr1");
  await page.getByLabel("Название целевого варианта",{exact:true}).fill("Целевой порядок");
  await submitted(page,"Создать целевой вариант");
  await page.getByText("Целевой порядок · редактировать шаги и переходы",{exact:true}).click();
  await page.getByLabel("Название шага 1",{exact:true}).fill("Новый порядок обработки");
  await submitted(page,"Сохранить целевую модель");
  await submitted(page,"Сформировать задачи изменений");
  model=await f.json(f.base);
  const scenario=model.state.process_scenarios.at(-1);
  const taskIds=model.state.actions.filter((a:{scenario_id?:string})=>a.scenario_id===scenario.id).map((a:{id:string})=>a.id);
  await f.json(f.base+"/execution",{action:"save",version:0,payload:{reviews:[],initiatives:[{id:"adopt",name:"Внедрение порядка",goal_ids:["g2"],action_ids:taskIds,owner_id:"p2",due:"2026-12-31",budget:0,resources:"Команда",result:"Сокращение задержек",depends_on:[]}]}});
  await page.getByRole("button",{name:"Обновить / сбросить ввод",exact:true}).click();
  await page.getByText("Предложить внедрение",{exact:true}).click();
  await page.getByLabel("Целевой вариант",{exact:true}).selectOption(scenario.id);
  await page.getByLabel("Ответственный за внедрение",{exact:true}).selectOption("p2");
  await page.getByLabel("Инициатива стратегии",{exact:true}).selectOption("adopt");
  await page.getByLabel("Критерии приёмки внедрения",{exact:true}).fill("Проверены сроки обработки");
  for(const task of taskIds)await page.locator(`input[name="action_ids"][value="${task}"]`).check();
  await submitted(page,"Создать внедрение");await submitted(page,"Начать внедрение");
  model=await f.json(f.base);
  for(const task of model.state.actions)if(taskIds.includes(task.id)){task.status="done";task.completion_evidence="Проверено на заказе";}
  await f.json(f.base,{revision:model.revision,state:model.state});
  await page.getByLabel("Подтверждение выполнения критериев",{exact:true}).fill("Критерии проверены на реальном примере");
  await submitted(page,"Принять внедрение");
  await submitted(page,"Опубликовать действующую модель");
  await page.getByText("Предыдущая действующая модель",{exact:true}).click();
  await expect(page.getByText("Принять заказ · Вход",{exact:true})).toBeVisible();
  model=await f.json(f.base);
  expect(model.state.process_steps.some((s:{name:string;scenario_id?:string})=>!s.scenario_id&&s.name==="Новый порядок обработки")).toBe(true);
  await page.screenshot({path:testInfo.outputPath("published-process.png"),fullPage:true});
});

test("resource conflicts block approval and unsaved input blocks leaving the page",async({page})=>{
  const f=await prepare(page,"governance");
  await f.json(f.base+"/execution",{action:"save",version:0,payload:{reviews:[],initiatives:[{id:"resource",name:"Инициатива с ресурсами",goal_ids:["g2"],action_ids:["a2"],owner_id:"p2",due:"2026-12-31",budget:100,resources:"Команда",result:"Результат",depends_on:[]}]}});
  await page.reload();
  await page.getByText("Редактировать ресурсный план",{exact:true}).click();
  await page.getByLabel("Доступный бюджет портфеля",{exact:true}).fill("50");
  await openSection(page,"Приёмка результатов");
  await expect(page.getByRole("heading",{name:"Контроль исполнения и ресурсов",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Добавить доступность сотрудника",exact:true}).click();
  await page.getByLabel("Сотрудник ресурса",{exact:true}).selectOption("p2");
  await page.getByLabel("Доступно часов в неделю",{exact:true}).fill("20");
  await page.getByRole("button",{name:"Добавить загрузку",exact:true}).click();
  await page.getByLabel("Инициатива загрузки",{exact:true}).selectOption("resource");
  await page.getByLabel("Исполнитель загрузки",{exact:true}).selectOption("p2");
  await page.getByLabel("Начало загрузки",{exact:true}).fill("2026-12-01");
  await page.getByLabel("Конец загрузки",{exact:true}).fill("2026-12-15");
  await page.getByLabel("Часов в неделю на инициативу",{exact:true}).fill("30");
  await submitted(page,"Сохранить ресурсный план");
  await expect(page.getByText("Бюджет превышен на 50",{exact:true})).toBeVisible();
  await expect(page.getByText(/Перегрузка:/).first()).toBeVisible();
  await expect(page.getByRole("button",{name:"Согласовать состав и ресурсы",exact:true})).toBeDisabled();
  await page.getByLabel("Доступный бюджет портфеля",{exact:true}).fill("100");
  await page.getByLabel("Доступно часов в неделю",{exact:true}).fill("40");
  await submitted(page,"Сохранить ресурсный план");
  await submitted(page,"Согласовать состав и ресурсы");
  await expect(page.getByText("Портфель и ресурсы согласованы",{exact:true})).toBeVisible();
});

test("closed review correction is versioned and reading a personal reminder does not close the decision",async({page})=>{
  const f=await prepareExecution(page,"Проверка уточнения протокола");
  const user=await f.json("me");
  const explanations=Object.fromEntries(f.metrics.map(m=>[m.id,"Причина рассмотрена на обзоре"]));
  await f.json(f.base+"/execution",{action:"save",version:0,payload:{initiatives:[],reviews:[{id:"closed",period:"2026-10",summary:"Исходный итог",explanations,decisions:[{id:"decision",name:"Проверить причины задержек",owner_id:"p2",due:"2020-01-01",action_id:"a2",check_result:"",followup_id:""}]}]}});
  const delivery=await f.json(f.base+"/execution");
  await f.json(f.base+"/execution",{action:"close",version:delivery.version,review_id:"closed",context:delivery.reviews.closed.context});
  const original=await f.json(f.base+"/execution/reviews/closed");
  await f.json(f.base+"/governance",{action:"save",version:0,payload:{budget:0,capacities:[{id:"p2",weekly_hours:40,user_id:user.id}],allocations:[]}});
  await page.goto("/#governance");
  await expect(page.getByText("Новое напоминание",{exact:false})).toBeVisible();
  await submitted(page,"Отметить прочитанным");
  await page.getByText("Уточнить итог и пояснения",{exact:true}).click();
  await page.getByLabel("Причина корректировки протокола",{exact:true}).fill("Уточнена формулировка решения");
  await page.getByLabel("Уточнённый итог обзора",{exact:true}).fill("Уточнённый итог без изменения фактов");
  await submitted(page,"Зафиксировать корректировку протокола");
  await page.reload();
  await expect(page.getByText("Актуальный итог: Уточнённый итог без изменения фактов",{exact:true})).toBeVisible();
  await expect(page.getByText(/Срок: 2020-01-01 · Прочитано/)).toBeVisible();
  await expect(page.getByText("Проверить причины задержек",{exact:true}).first()).toBeVisible();
  await page.getByText("Исходный закрытый протокол",{exact:true}).click();
  await expect(page.getByText("Исходный итог",{exact:true})).toBeVisible();
  expect(await f.json(f.base+"/execution/reviews/closed")).toEqual(original);
});
