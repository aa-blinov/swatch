import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { lazyNow } from "./lazyNow";

afterEach(cleanup);
const Hello = ({ name }: { name: string }) => <p>привет, {name}</p>;

it("скачанное заранее рисует в том же кадре", async () => {
  const View = lazyNow(async () => Hello);
  await View.preload();
  render(<View name="Аня" />);
  expect(screen.getByText("привет, Аня")).toBeTruthy();
});

it("нескачанное догружает само", async () => {
  const View = lazyNow(async () => Hello);
  render(<View name="Аня" />);
  expect(screen.queryByText("привет, Аня")).toBeNull();
  expect(await screen.findByText("привет, Аня")).toBeTruthy();
});
