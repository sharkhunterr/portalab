import { describe, expect, it } from "vitest";
import { byGains } from "../../../src/features/gamification/admin/Evolution";

describe("per-member gains chart (issue 608)", () => {
  it("ranks members by what they gained over the period, not by their all-time balance", () => {
    const members = [
      { name: "Noémie", balance: 9000, gained: 9000 },
      { name: "Thibaut", balance: 5000, gained: 1900 },
      { name: "Laurent", balance: 4000, gained: 3500 },
      { name: "Morgane", balance: 300, gained: 0 },
    ];
    expect(byGains(members).map((m) => m.name)).toEqual(["Noémie", "Laurent", "Thibaut"]);
    expect(members.map((m) => m.name)).toEqual(["Noémie", "Thibaut", "Laurent", "Morgane"]); // left untouched
  });
});
