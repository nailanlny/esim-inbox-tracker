// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { DateRangeFilter } from "./DateRangeFilter";
import { useDateRangeParam } from "../hooks/useDateRangeParam";

afterEach(cleanup);

// Two URL-backed filters on one page, like Overview: Received in period + Status Changes.
function Page() {
  const received = useDateRangeParam();
  const changes = useDateRangeParam({ prefix: "changes", defaultPreset: "today" });
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="received">
        <DateRangeFilter value={received.selection} onSelect={received.setSelection} />
      </div>
      <div data-testid="changes">
        <DateRangeFilter value={changes.selection} onSelect={changes.setSelection} />
      </div>
      <output data-testid="url">{location.search}</output>
      <output data-testid="received-from">{received.range.from ?? ""}</output>
      <button onClick={() => navigate("/?range=yesterday")}>open link</button>
    </>
  );
}

const url = () => screen.getByTestId("url").textContent;
const within = (id: string) => screen.getByTestId(id);
const button = (id: string, label: string) => Array.from(within(id).querySelectorAll("button")).find((b) => b.textContent === label)!;
const isActive = (id: string, label: string) => button(id, label).className.includes("btn-primary");

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Page />
    </MemoryRouter>
  );
}

describe("DateRangeFilter with useDateRangeParam", () => {
  it("starts from each filter's default with a clean URL", () => {
    renderAt("/");
    expect(url()).toBe("");
    expect(isActive("received", "All")).toBe(true);
    expect(isActive("changes", "Today")).toBe(true);
  });

  it("a preset click writes only its own filter's key", () => {
    renderAt("/?tab=x");
    fireEvent.click(button("received", "7 Days"));
    fireEvent.click(button("changes", "All"));
    expect(url()).toBe("?tab=x&range=7d&changesRange=all");
    expect(isActive("received", "7 Days")).toBe(true);
    expect(screen.getByTestId("received-from").textContent).not.toBe("");
  });

  it("Custom opens the inputs without filtering until Apply", () => {
    renderAt("/");
    fireEvent.click(button("received", "Custom"));
    expect(url()).toBe("");
    const [from, to] = Array.from(within("received").querySelectorAll("input"));
    fireEvent.change(from, { target: { value: "2026-11-01" } });
    fireEvent.change(to, { target: { value: "2026-11-06" } });
    fireEvent.click(button("received", "Apply"));
    expect(url()).toBe("?from=2026-11-01&to=2026-11-06");
    expect(isActive("received", "Custom")).toBe(true);
  });

  it("opening a filtered link shows that filter, and a link change is followed", () => {
    renderAt("/?from=2026-10-01&changesRange=30d");
    expect(isActive("received", "Custom")).toBe(true);
    expect((within("received").querySelector("input") as HTMLInputElement).value).toBe("2026-10-01");
    expect(isActive("changes", "30 Days")).toBe(true);
    act(() => fireEvent.click(screen.getByText("open link")));
    expect(isActive("received", "Yesterday")).toBe(true);
    expect(within("received").querySelector("input")).toBeNull();
  });
});
