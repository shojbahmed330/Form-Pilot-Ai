import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextField } from "./TextField";

describe("TextField", () => {
  it("associates hints and errors with stable unique IDs", () => {
    render(
      <>
        <TextField label="Email" hint="Use your account email." error="Email is required." />
        <TextField label="Phone" hint="Include the country code." error="Phone is invalid." />
      </>,
    );

    const email = screen.getByLabelText("Email");
    const phone = screen.getByLabelText("Phone");

    expect(email.id).not.toBe("");
    expect(phone.id).not.toBe("");
    expect(email.id).not.toBe(phone.id);

    const emailDescribedBy = email.getAttribute("aria-describedby") ?? "";
    const phoneDescribedBy = phone.getAttribute("aria-describedby") ?? "";

    expect(emailDescribedBy).toContain(`${email.id}-hint`);
    expect(emailDescribedBy).toContain(`${email.id}-error`);
    expect(phoneDescribedBy).toContain(`${phone.id}-hint`);
    expect(phoneDescribedBy).toContain(`${phone.id}-error`);

    expect(document.getElementById(`${email.id}-hint`)).toHaveTextContent(
      "Use your account email.",
    );
    expect(document.getElementById(`${email.id}-error`)).toHaveTextContent("Email is required.");
    expect(document.getElementById(`${phone.id}-error`)).toHaveTextContent("Phone is invalid.");

    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(phone).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAttribute("aria-errormessage", `${email.id}-error`);
  });

  it("omits aria-invalid and the error description when there is no error", () => {
    render(<TextField label="Country" hint="Country of residence." />);

    const country = screen.getByLabelText("Country");

    expect(country).not.toHaveAttribute("aria-invalid");
    expect(country).not.toHaveAttribute("aria-errormessage");
    expect(country.getAttribute("aria-describedby")).toBe(`${country.id}-hint`);
    expect(document.getElementById(`${country.id}-hint`)).toHaveTextContent(
      "Country of residence.",
    );
    expect(document.getElementById(`${country.id}-error`)).toBeNull();
  });

  it("keeps caller-supplied IDs and does not duplicate them", () => {
    render(
      <>
        <TextField id="profile-email" label="Email" error="Required." />
        <TextField id="profile-phone" label="Phone" error="Required." />
      </>,
    );

    expect(screen.getByLabelText("Email")).toHaveAttribute("id", "profile-email");
    expect(screen.getByLabelText("Phone")).toHaveAttribute("id", "profile-phone");
    expect(document.getElementById("profile-email-error")).toHaveTextContent("Required.");
    expect(document.getElementById("profile-phone-error")).toHaveTextContent("Required.");
  });
});
