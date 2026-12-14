import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  forgetShownLevel,
  LevelRing,
  useCoins,
  useLevelGained,
} from "../../../src/features/mediacenter/app/level";

// Issue 620: my level and coins come alive — when a screen loads, the ring fills from empty and the coins count
// up; coins grown since the session last showed them glow, a level gained springs.

function Coins({ coins }: { coins: number | null }) {
  const { value, rising } = useCoins(coins, 200);
  return (
    <output data-testid="coins" data-rising={rising || undefined}>
      {value}
    </output>
  );
}

function Badge({ level }: { level: number }) {
  return <output data-testid="badge" data-gained={useLevelGained(level) || undefined} />;
}

const offset = () =>
  Number(document.querySelector(".ring-fill")?.getAttribute("stroke-dashoffset") ?? Number.NaN);
const RING = 2 * Math.PI * 47;
// a loaded machine holds frames back: room enough for the count to land
const SETTLED = { timeout: 3000 };

beforeEach(forgetShownLevel);
afterEach(cleanup);

describe("my level, alive", () => {
  it("counts the coins up when the screen loads, and glows when they grew", async () => {
    const first = render(<Coins coins={120} />);
    expect(screen.getByTestId("coins").textContent).toBe("0");
    await screen.findByText("120", undefined, SETTLED);
    expect(screen.getByTestId("coins").dataset.rising).toBeUndefined(); // the first figure: no glow
    first.unmount();
    // another screen: counted up again, no glow (the same figure)
    const again = render(<Coins coins={120} />);
    expect(screen.getByTestId("coins").textContent).toBe("0");
    await screen.findByText("120", undefined, SETTLED);
    expect(screen.getByTestId("coins").dataset.rising).toBeUndefined();
    again.rerender(<Coins coins={150} />);
    expect(screen.getByTestId("coins").dataset.rising).toBe("true");
    await screen.findByText("150", undefined, SETTLED);
    again.unmount();
    // coins earned meanwhile: the next screen glows
    render(<Coins coins={190} />);
    expect(screen.getByTestId("coins").dataset.rising).toBe("true");
    await screen.findByText("190", undefined, SETTLED);
  });

  it("remembers nothing before the coins are told", async () => {
    const view = render(<Coins coins={null} />);
    expect(screen.getByTestId("coins").textContent).toBe("0");
    view.rerender(<Coins coins={40} />);
    await screen.findByText("40", undefined, SETTLED);
  });

  it("fills the ring from empty whenever the screen loads", async () => {
    const first = render(<LevelRing level={3} ratio={0.5} className="ring" />);
    expect(offset()).toBeCloseTo(RING); // empty at first
    await act(() => new Promise((done) => setTimeout(done, 60)));
    expect(offset()).toBeCloseTo(RING * 0.5);
    first.unmount();
    render(<LevelRing level={3} ratio={0.5} className="ring" />);
    expect(offset()).toBeCloseTo(RING);
    await act(() => new Promise((done) => setTimeout(done, 60)));
    expect(offset()).toBeCloseTo(RING * 0.5);
  });

  it("rounds the ring to the full on a level gained, and springs the badge", async () => {
    const ring = render(<LevelRing level={3} ratio={0.9} className="ring" />);
    await act(() => new Promise((done) => setTimeout(done, 60)));
    ring.rerender(<LevelRing level={4} ratio={0.1} className="ring" />);
    await act(() => new Promise((done) => setTimeout(done, 60)));
    expect(offset()).toBeCloseTo(0); // full
    await act(() => new Promise((done) => setTimeout(done, 1200)));
    expect(offset()).toBeCloseTo(RING * 0.9); // then 10 % into the new level

    const badge = render(<Badge level={4} />);
    expect(screen.getByTestId("badge").dataset.gained).toBeUndefined();
    badge.rerender(<Badge level={5} />);
    expect(screen.getByTestId("badge").dataset.gained).toBe("true");
  });
});
