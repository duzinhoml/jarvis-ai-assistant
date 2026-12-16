import { openDesign, requestExport } from "@canva/design";
import { fireEvent } from "@testing-library/react";
import { App } from "../app";
import { renderInTestProvider } from "../../../utils/test_render";

describe("Outline experiment safety", () => {
  it("previews and clears a local photo without accessing the Canva design", () => {
    jest.clearAllMocks();
    URL.createObjectURL = jest.fn(() => "blob:test-photo");
    URL.revokeObjectURL = jest.fn();
    const result = renderInTestProvider(<App />);
    const input = result.getByLabelText("Game photo (JPG or PNG, up to 7 MB)");
    fireEvent.change(input, { target: { files: [new File(["photo"], "game.png", { type: "image/png" })] } });
    const preview = result.getByAltText("Selected game photo preview");
    fireEvent.load(preview);
    expect(result.getByText(/Photo preview ready/)).toBeTruthy();
    expect(openDesign).not.toHaveBeenCalled();
    expect(requestExport).not.toHaveBeenCalled();
    fireEvent.click(result.getByRole("button", { name: "Clear selected photo" }));
    expect(result.queryByAltText("Selected game photo preview")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test-photo");
    expect(openDesign).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File(["not a photo"], "game.svg", { type: "image/svg+xml" })] } });
    expect(result.getByText(/Choose a nonempty JPG or PNG/)).toBeTruthy();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });
  it("does not access the design on mount and disables editing before inspection", () => {
    jest.clearAllMocks();
    const result = renderInTestProvider(<App />);
    expect(openDesign).not.toHaveBeenCalled();
    const button = result.getByRole("button", { name: "Fill selected game in Canva copy" }) as HTMLButtonElement;
    expect(button.disabled || button.getAttribute("aria-disabled") === "true").toBe(true);
    for (const name of ["Export finished post as PNG", "Open exported PNG to save"]) {
      const control = result.getByRole("button", { name }) as HTMLButtonElement;
      expect(control.disabled || control.getAttribute("aria-disabled") === "true").toBe(true);
    }
  });
});
