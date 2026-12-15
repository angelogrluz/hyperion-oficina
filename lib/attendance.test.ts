import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleTechnicians } from "./attendance";

const users = [
  { id: "joao", clocksIn: true },
  { id: "bernardo", clocksIn: true },
  { id: "angelo", clocksIn: false },
];

test("a technician who clocked out leaves the lists; one clocked in stays", () => {
  const punches = [
    { id: "p1", userId: "joao", inAt: "2026-12-14T09:00:00Z", outAt: "2026-12-14T18:00:00Z" },
    { id: "p2", userId: "bernardo", inAt: "2026-12-14T09:00:00Z", outAt: null },
  ];
  assert.deepEqual(visibleTechnicians(users, punches).map((u) => u.id), ["bernardo", "angelo"]);
});

test("clocking in again brings the technician back; never punched and using the clock means not listed", () => {
  const punches = [
    { id: "p1", userId: "joao", inAt: "2026-12-14T09:00:00Z", outAt: "2026-12-14T13:00:00Z" },
    { id: "p3", userId: "joao", inAt: "2026-12-14T14:00:00Z", outAt: null },
  ];
  assert.deepEqual(visibleTechnicians(users, punches).map((u) => u.id), ["joao", "angelo"]);
});

test("a technician who does not use the attendance clock is always listed", () => {
  assert.ok(visibleTechnicians(users, []).some((u) => u.id === "angelo"));
});
