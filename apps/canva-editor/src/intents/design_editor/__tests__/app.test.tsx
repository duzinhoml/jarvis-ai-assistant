import { openDesign } from "@canva/design";
import { App } from "../app";
import { renderInTestProvider } from "../../../utils/test_render";

describe("Outline experiment safety", () => {
  it("does not access the design on mount and disables editing before inspection", () => {
    jest.clearAllMocks();
    const result = renderInTestProvider(<App />);
    expect(openDesign).not.toHaveBeenCalled();
    const button = result.getByRole("button", { name: "Fill selected game in Canva copy" }) as HTMLButtonElement;
    expect(button.disabled || button.getAttribute("aria-disabled") === "true").toBe(true);
  });
});
