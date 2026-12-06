import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog, useConfirm } from "../src/components/ui";
import OnlineHub from "../src/online/OnlineHub";

function Host() {
  const { confirm, dialog } = useConfirm();
  return (
    <div>
      <button onClick={() => void confirm("مطمئنی حذف شود؟", { title: "حذف", confirmLabel: "حذف کن", danger: true })}>
        شروع
      </button>
      {dialog}
    </div>
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

describe("دیالوگ تأیید (جایگزین confirm بومی)", () => {
  it("باز می‌شود، پیام را نشان می‌دهد و با تأیید بسته می‌شود", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByText("شروع"));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toBeTruthy();
    expect(screen.getByText("مطمئنی حذف شود؟")).toBeTruthy();
    await user.click(screen.getByText("حذف کن"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("با دکمه‌ی انصراف بدون نتیجه بسته می‌شود", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ConfirmDialog message="ادامه؟" onCancel={onCancel} onConfirm={() => {}} />);
    await user.click(screen.getByText("انصراف"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("با Esc بسته می‌شود و فوکوس روی دکمه‌ی تأیید است", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ConfirmDialog message="ادامه؟" onCancel={onCancel} onConfirm={() => {}} />);
    expect(document.activeElement?.textContent).toBe("بله");
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe("بازیابی نشست پس از رفرش", () => {
  it("با نشست ذخیره‌شده، مستقیم وارد صفحه‌ی اتاق می‌شود نه لابی", () => {
    sessionStorage.setItem("gamenight.session", JSON.stringify({ role: "guest", code: "ABCDEFGH23" }));
    render(<OnlineHub onBack={() => {}} />);
    expect(screen.queryByRole("button", { name: /ساخت اتاق ✨/ })).toBeNull();
    expect(screen.getByText("اتاق بازی")).toBeTruthy();
  });

  it("نشست نامعتبر نادیده گرفته می‌شود و لابی می‌ماند", () => {
    sessionStorage.setItem("gamenight.session", JSON.stringify({ role: "hacker", code: "X" }));
    render(<OnlineHub onBack={() => {}} />);
    expect(screen.getByRole("button", { name: /ساخت اتاق ✨/ })).toBeTruthy();
  });
});
