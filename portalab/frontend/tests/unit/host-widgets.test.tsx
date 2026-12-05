import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { widgetComponent } from "../../src/features/dashboard/widgets/registry";
import { shortCpu, shortOs } from "../../src/features/services/HostWidgets";

// #49/#50 — the server widgets: gauges said in words, the storage's disks with their share, a disk
// in trouble and the containers with an update; on a single row, one line each.

const show = (key: string, data: unknown, compact = false) => {
  const Widget = widgetComponent(key);
  if (!Widget) throw new Error(`no ${key}`);
  return render(
    <MemoryRouter>
      <Widget payload={{ state: "available", data } as never} config={{}} compact={compact} />
    </MemoryRouter>,
  );
};

describe("server widgets", () => {
  it("says the system and its CPU in a few words, the server's name and state on one line (issue 533)", () => {
    expect(shortOs("Alpine Linux 3.21.3 64bit / Linux 6.18.64-Unraid")).toBe("Unraid · Linux 6.18.64");
    expect(shortOs("Debian GNU/Linux 12 64bit / Linux 6.1.0-18-amd64")).toBe("Debian GNU/Linux 12");
    expect(shortOs("Unraid 7.1.2")).toBe("Unraid 7.1.2");
    expect(shortOs(null)).toBeNull();
    expect(shortCpu("13th Gen Intel(R) Core(TM) i5-13500")).toBe("Intel Core i5-13500");
    expect(shortCpu("AMD Ryzen 7 5800X 8-Core Processor")).toBe("AMD Ryzen 7 5800X 8-Core Processor");
    show("health.host", {
      name: "Glances",
      hostname: "Tower",
      os: "Alpine Linux 3.21.3 64bit / Linux 6.18.64-Unraid",
      uptime_seconds: 4 * 86400 + 17 * 3600,
      cpu_name: "13th Gen Intel(R) Core(TM) i5-13500",
      cpu_cores: 20,
      warnings: [],
    });
    const head = document.querySelector(".host-widget__head") as HTMLElement;
    expect(head.textContent).toContain("Tower");
    expect(head.textContent).toContain("Unraid · Linux 6.18.64");
    expect(head.textContent).toContain("All good");
    expect(screen.getByText(/Intel Core i5-13500 · 20 threads/)).toBeInTheDocument();
  });

  it("shows the server's gauges and what needs attention", () => {
    show("health.host", {
      name: "Glances",
      hostname: "Tower",
      cpu: 23.4,
      memory: { used: 76, total: 100 },
      storage: { used: 60, total: 100 },
      temperature: { label: "Core 0", value: 52 },
      containers: { running: 108, total: 109 },
      updates: 3,
      warnings: ["disk_errors"],
    });
    expect(screen.getByRole("img", { name: "CPU: 23 %" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Memory: 76 %" })).toBeInTheDocument();
    expect(screen.getByText("Disk errors")).toBeInTheDocument();
    expect(screen.getByText(/108 of 109 running · 3 updates/)).toBeInTheDocument();
  });

  it("lists the disks and says a stopped array", () => {
    show("health.storage", {
      name: "Unraid",
      storage: { used: 900, total: 1000 },
      array_state: "STOPPED",
      volumes: [
        { name: "disk1", kind: "disk", used: 98, total: 100, ok: true, temperature: 33 },
        { name: "parity", kind: "parity", used: null, total: 100, ok: false },
      ],
      warnings: ["array_stopped"],
    });
    expect(screen.getByText("Array stopped")).toBeInTheDocument();
    expect(screen.getByText("98 %")).toBeInTheDocument();
    expect(screen.getByText("parity", { selector: ".storage-widget__parity" })).toBeInTheDocument();
  });

  it("draws the chart's live values, and a sparkline on one row", () => {
    const data = {
      service_id: "s",
      name: "Tower",
      metrics: ["cpu", "ram"],
      units: { cpu: "%", ram: "%" },
      points: [{ t: "2026-10-10T10:00:00Z", cpu: 20, ram: 70 }],
      current: { cpu: 23.4, ram: 76.6 },
      now: "2026-10-10T10:30:00Z",
      range: "1h",
    };
    const Widget = widgetComponent("health.chart");
    if (!Widget) throw new Error("no chart");
    const { unmount } = render(
      <MemoryRouter>
        <Widget payload={{ state: "available", data } as never} config={{ live: true, live_seconds: 5 }} />
      </MemoryRouter>,
    );
    expect(screen.getByText("23.4 %")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "CPU 23.4 %, RAM 76.6 %" })).toBeInTheDocument();
    unmount();
    show("health.chart", data, true);
    expect(screen.getByText("76.6 %")).toBeInTheDocument();
  });

  it("follows a parity check: progress, time so far, time left", () => {
    show("health.storage", {
      name: "Unraid",
      storage: { used: 600, total: 1000 },
      array_state: "STARTED",
      parity: {
        status: "running",
        running: true,
        progress: 25,
        elapsed_seconds: 3600,
        remaining_seconds: 10800,
        errors: 0,
      },
      volumes: [],
      warnings: [],
    });
    expect(screen.getByText("Parity check running")).toBeInTheDocument();
    expect(screen.getByText("25 %")).toBeInTheDocument();
    expect(screen.getByText("1 h 0 min so far")).toBeInTheDocument();
    expect(screen.getByText("about 3 h 0 min left")).toBeInTheDocument();
  });

  it("says the containers on one row", () => {
    show(
      "health.containers",
      { name: "Unraid", running: 2, total: 3, updates: 1, updates_known: true, items: [], notices: [] },
      true,
    );
    expect(screen.getByText("2 of 3 running")).toBeInTheDocument();
    expect(screen.getByText("1 update")).toBeInTheDocument();
  });
});
