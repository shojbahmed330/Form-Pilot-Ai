import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SelectField } from "./SelectField";

const options = [
  { value: "identity", label: "Identity" },
  { value: "address", label: "Address" },
];

describe("SelectField", () => {
  it("associates hints and errors with the select using unique IDs", () => {
    render(
      <>
        <SelectField
          label="First category"
          options={options}
          hint="Choose one."
          error="Category is required."
        />
        <SelectField
          label="Second category"
          options={options}
          hint="Choose another."
          error="Category is invalid."
        />
      </>,
    );

    const first = screen.getByLabelText("First category");
    const second = screen.getByLabelText("Second category");

    expect(first.id).not.toBe(second.id);

    const firstDescribedBy = first.getAttribute("aria-describedby") ?? "";
    expect(firstDescribedBy).toContain(`${first.id}-hint`);
    expect(firstDescribedBy).toContain(`${first.id}-error`);
    expect(document.getElementById(`${first.id}-hint`)).toHaveTextContent("Choose one.");
    expect(document.getElementById(`${first.id}-error`)).toHaveTextContent("Category is required.");
    expect(document.getElementById(`${second.id}-error`)).toHaveTextContent("Category is invalid.");

    expect(first).toHaveAttribute("aria-invalid", "true");
    expect(first).toHaveAttribute("aria-errormessage", `${first.id}-error`);
  });

  it("does not mark the select invalid when no error exists", () => {
    render(<SelectField label="Category" options={options} hint="Optional." />);

    const select = screen.getByLabelText("Category");

    expect(select).not.toHaveAttribute("aria-invalid");
    expect(select.getAttribute("aria-describedby")).toBe(`${select.id}-hint`);
  });
});
