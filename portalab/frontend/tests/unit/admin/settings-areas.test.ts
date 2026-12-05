import { describe, expect, it } from "vitest";
import { AUTHENTICATION, GROUPS, groupOf } from "../../../src/features/admin/ConfigEditor";

// Authentication has its own area of the settings: the single sign-on (in the order it is set up),
// the sessions and the passwords — no longer lost among the members' settings.
describe("the Authentication area", () => {
  it("is an area of its own, next to the members'", () => {
    const areas = GROUPS.map(([key]) => key);
    expect(areas.indexOf("authentication")).toBe(areas.indexOf("members") + 1);
  });

  it("holds the single sign-on, the sessions and the passwords — each of them in it", () => {
    const keys = AUTHENTICATION.flatMap(([, list]) => list);
    expect(keys[0]).toBe("identity.oidc.enabled");
    expect(keys).toContain("identity.oidc.direct");
    expect(keys).toContain("identity.adminSessionIdleMinutes");
    for (const key of keys) expect(groupOf(key)).toBe("authentication");
  });
});
