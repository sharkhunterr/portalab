import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import admin from "../../backend/locales/en/admin.json";
import { addBundle } from "../src/i18n/bundled";

// issue 671: brought by the administration's lazy pages in the portal, there from the start in the tests
addBundle("admin", admin);

// vitest runs without globals, so Testing Library's automatic cleanup must be registered explicitly.
afterEach(() => {
  cleanup();
});
