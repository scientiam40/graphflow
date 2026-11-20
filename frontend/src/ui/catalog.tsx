import { createRoot } from "react-dom/client";
import {ProductThemeProvider, useProductTheme} from "./ProductTheme";
import {
  PageHeader,
  Card,
  ActionBar,
  Field,
  StatusBadge,
  StatePanel,
  DataTable,
} from "./index";
import { ConfirmProvider, useConfirm } from "../ssp/Confirm";
import "../ssp/workspace.css";
import "./design-code.css";
import "./product.css";
function Catalog() {
  const ask = useConfirm();
  const {theme,toggle} = useProductTheme();
  return (
    <main
      className="workspace studio-shell gf-catalog"
      style={{ display: "block", padding: 24, maxWidth: 1000, margin: "auto" }}
    >
      <div
        data-testid="component-catalog"
        style={{
          fontFamily: "var(--gf-font)",
          background: "var(--gf-bg)",
          padding: 16,
        }}
      >
        <button className="secondary" onClick={toggle}>{theme === "light" ? "Тёмная тема" : "Светлая тема"}</button>
      <PageHeader
          title="Компоненты Graphflow"
          description="Эталон поведения и оформления v3"
        />
        <Card>
          <h2>Состояния</h2>
          <ActionBar>
            {["draft", "approved", "stale", "accepted", "done"].map((s) => (
              <StatusBadge key={s} status={s} />
            ))}
          </ActionBar>
          <StatePanel kind="empty" title="Результатов пока нет">
            Создайте первый результат, если у вас есть права.
          </StatePanel>
          <StatePanel kind="error" title="Сервис временно недоступен">
            Ввод остаётся на экране.
          </StatePanel>
        </Card>
        <Card>
          <h2>Форма</h2>
          <form>
            <Field label="Название результата" required help="До 180 символов">
              <input
                required
                maxLength={180}
                defaultValue="Стратегия развития"
              />
            </Field>
            <ActionBar>
              <button type="submit" className="primary">
                Передать заказчику
              </button>
              <button
                className="secondary"
                type="button"
                onClick={() =>
                  void ask("Сбросить введённый текст?", "Сбросить")
                }
              >
                Открыть диалог
              </button>
            </ActionBar>
          </form>
        </Card>
        <DataTable
          caption="Инициативы"
          rows={[
            { id: "1", name: "Планирование", budget: 100 },
            { id: "2", name: "Качество", budget: 200 },
          ]}
          rowKey={(r) => r.id}
          searchText={(r) => r.name}
          columns={[
            {
              key: "name",
              label: "Название",
              sort: (r) => r.name,
              render: (r) => r.name,
            },
            {
              key: "budget",
              label: "Бюджет",
              sort: (r) => r.budget,
              render: (r) => r.budget,
            },
          ]}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <ProductThemeProvider><ConfirmProvider>
    <Catalog />
  </ConfirmProvider></ProductThemeProvider>,
);
