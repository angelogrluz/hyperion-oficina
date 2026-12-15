import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The invoicing edge function is a single Deno file: check the company-name rules in its source.
const source = readFileSync("supabase/functions/moloni/index.ts", "utf8");
const between = (start: string, end: string) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test("save stores the name of the selected company from the program, not the name sent by the browser", () => {
  const save = between("async function save(", "async function issue(");
  assert.match(save, /companyName = "error" in ready \? "" : await companyNameOf\(ready\.token, nextCompany\)/);
  assert.doesNotMatch(save, /body\.moloni_company_name/);
  // never blanked when the program cannot be read, and only the same company's stored name is kept
  assert.match(save, /if \(!companyName && sameCompany\) companyName = String\(row\.moloni_company_name \?\? ""\)\.trim\(\)/);
});

test("status, issue and credit notes use the program's current name for the selected company", () => {
  assert.match(between("async function publicStatus(", "\n}\n"), /refreshCompanyName\(admin, companyId, ready\.token, row\)/);
  const issue = between("async function issue(", "async function creditNote(");
  assert.match(issue, /await refreshCompanyName\(admin, companyId, ready\.token, row, true\)/);
  assert.ok(issue.indexOf("refreshCompanyName") < issue.indexOf("const demoAccount = isDemoCompany(row)"));
  const nc = between("async function creditNote(", "// END credit-series") + source.slice(source.indexOf("async function creditNote("));
  assert.match(nc, /await refreshCompanyName\(admin, companyId, ready\.token, row, true\)/);
});

test("demo detection still flags «Empresa Demonstração» and not the real company", () => {
  const fn = between("function isDemoCompany(", "\n}\n") + "\n}";
  const isDemo = new Function(`${fn.replace(/: Record<string, unknown>/, "")}; return isDemoCompany;`)() as (row: Record<string, unknown>) => boolean;
  assert.equal(isDemo({ moloni_company_name: "Empresa Demonstração" }), true);
  assert.equal(isDemo({ moloni_company_name: "Hyperion Rep. Auto. Unip. Lda" }), false);
});

test("the Integrações «Guardar» sends the live name of the selected company", () => {
  const panel = readFileSync("components/integrations-panel.tsx", "utf8");
  assert.match(panel, /moloni_company_name: companies\.find\(\(item\) => item\.id === company\)\?\.name \?\? companyName/);
});
