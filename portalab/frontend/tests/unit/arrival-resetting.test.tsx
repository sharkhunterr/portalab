import { describe, expect, it } from "vitest";
import { resetTasks } from "../../src/features/admin/arrival/Resetting";
import { uiLocale } from "../../src/i18n/format/uiLocale";

// Issue 247 — the portal being reset shows every step the server tells: each data folder emptied, each
// module's data dropped, a new database, its permissions, Portalab's own packs written again.

const t = (id: string, values?: Record<string, string | number>) =>
  ({
    "account:reset.phase.files.visuals": "Erasing the visual packs",
    "account:reset.phase.files.other": `Erasing the folder “${values?.name}”`,
    "account:reset.phase.schema.drop": "Erasing the data, module by module",
    "account:reset.counting": `${values?.name}: counting the files…`,
    "account:reset.files": `${values?.name}: ${values?.done} of ${values?.total} files`,
  })[id] ?? id.slice("account:".length);

const run = {
  kind: "restore" as const,
  state: "running" as const,
  phase: "schema.drop",
  done: 3,
  total: 40,
  on: "identity",
  steps: ["files.visuals", "files.odd", "schema.drop", "schema.create", "schema.permissions", "schema.packs"],
  result: {},
  error: null,
};

describe("the portal's reset", () => {
  it("lists every step, the running one with what it is on", () => {
    const { tasks, percent } = resetTasks(run, false, false, t);
    expect(tasks.map((task) => [task.label, task.state])).toEqual([
      ["Erasing the visual packs", "done"],
      ["Erasing the folder “odd”", "done"],
      ["Erasing the data, module by module", "running"],
      ["reset.phase.schema.create", "waiting"],
      ["reset.phase.schema.permissions", "waiting"],
      ["reset.phase.schema.packs", "waiting"],
    ]);
    expect(tasks[2]?.detail).toBe("identity (4/40)");
    expect(percent).toBe(Math.round(((2 + 3 / 40) / 6) * 100));
  });

  it("a data folder shows its files counted, then going (issue 565)", () => {
    const folder = { ...run, phase: "files.visuals", on: "visuals" };
    const counting = resetTasks({ ...folder, done: 0, total: 0 }, false, false, t);
    expect(counting.tasks[0]?.detail).toBe("visuals: counting the files…");
    const going = resetTasks({ ...folder, done: 1200, total: 4800 }, false, false, t);
    expect(going.tasks[0]?.detail).toBe(
      `visuals: ${(1200).toLocaleString(uiLocale())} of ${(4800).toLocaleString(uiLocale())} files`,
    );
    expect(going.percent).toBe(Math.round((0.25 / 6) * 100)); // the bar moves within the folder
  });

  it("over: every step done", () => {
    const { tasks, percent } = resetTasks({ ...run, state: "done", phase: "done" }, true, false, t);
    expect(tasks.every((task) => task.state === "done")).toBe(true);
    expect(percent).toBe(100);
  });
});
