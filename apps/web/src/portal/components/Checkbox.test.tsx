import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Checkbox } from "./Checkbox";

describe("Checkbox", () => {
  it("associates its label and toggles with keyboard/click", () => {
    let checked = false;
    const onChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      checked = event.target.checked;
    };

    render(<Checkbox label="Allow staff invitations" onChange={onChange} />);

    const checkbox = screen.getByLabelText("Allow staff invitations");
    expect(checkbox).toHaveAttribute("type", "checkbox");
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(checked).toBe(true);
  });

  it("wires hint and error IDs and only marks invalid when an error exists", () => {
    const { rerender } = render(
      <Checkbox label="Enable option" hint="Optional explanation" defaultChecked />,
    );

    const checkbox = screen.getByLabelText("Enable option");
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveAccessibleDescription("Optional explanation");
    expect(checkbox).not.toHaveAttribute("aria-invalid");

    rerender(<Checkbox label="Enable option" error="This option is required" />);

    const errored = screen.getByLabelText("Enable option");
    expect(errored).toHaveAttribute("aria-invalid", "true");
    expect(errored).toHaveAttribute("aria-errormessage");
    expect(errored).toHaveAccessibleDescription("This option is required");
  });

  it("uses a 44px minimum label target for touch usability", () => {
    render(<Checkbox label="Touch target" />);

    const checkbox = screen.getByLabelText("Touch target");
    const label = checkbox.closest("label");
    expect(label).not.toBeNull();
    expect(label?.className).toContain("min-h-11");
  });
});
