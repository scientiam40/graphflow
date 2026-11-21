import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const rules = [
  "NAV-01",
  "NAV-02",
  "PAGE-01",
  "ACT-01",
  "FORM-01",
  "FORM-02",
  "TABLE-01",
  "TABLE-02",
  "BULK-01",
  "STATUS-01",
  "STATUS-02",
  "SAVE-01",
  "SAVE-02",
  "SAVE-03",
  "STATE-01",
  "STATE-02",
  "VIS-01",
  "VIS-02",
  "ADAPT-01",
  "KEY-01",
];
const spec = readFileSync(
  new URL("../../docs/design/GRAPHFLOW_DESIGN_CODE.md", import.meta.url),
  "utf8",
);
for (const id of rules)
  assert(
    spec.includes(`| ${id} |`),
    `${id}: missing specification and examples`,
  );
for (const file of ["index.tsx", "design-code.css", "product.css", "usability.css", "CollectionToolbar.tsx", "ProductTheme.tsx", "ProductIcon.tsx", "ObjectPanel.tsx"]) {
  const source = readFileSync(
    new URL(`../src/ui/${file}`, import.meta.url),
    "utf8",
  );
  assert(
    !/#[0-9a-f]{3,8}\b/i.test(source),
    `VIS-01: literal color outside tokens: ${file}`,
  );
}
for (const [file, component] of [
  ["ssp/Workspace.tsx", "PageHeader"],
  ["ssp/WorkForm.tsx", "Field"],
  ["ssp/StrategyDelivery.tsx", "DataTable"],
  ["ssp/LifecycleWorkspace.tsx", "StatusBadge"],
  ["modules/pp719/main.tsx", "Table"],
  ["ssp/Workspace.tsx", "ProductThemeProvider"],
  ["ssp/StrategyDelivery.tsx", "ObjectPanel"],
  ["modules/pp719/main.tsx", "useProductTheme"],
]) {
  assert(
    readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").includes(
      component,
    ),
    `VIS-01: missing shared component ${file}`,
  );
}
console.log(
  JSON.stringify({
    status: "passed",
    rules: rules.length,
    scope: "specification, shared token ownership and adoption",
  }),
);
