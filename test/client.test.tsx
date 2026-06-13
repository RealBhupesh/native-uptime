// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LoginPage } from "../src/client/components/LoginPage";

describe("LoginPage", () => {
  it("submits the entered password", async () => {
    const onLogin = vi.fn().mockResolvedValue(undefined);
    render(<LoginPage onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText("Admin password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Enter control room" }));

    expect(onLogin).toHaveBeenCalledWith("secret");
  });
});
