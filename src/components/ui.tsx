"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import React from "react";

export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const styles = {
    primary: "bg-[#0e6b4f] text-white hover:bg-[#0b5740]",
    secondary: "border border-[#d9d0c2] bg-white text-stone-800 hover:bg-stone-50",
    danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
    ghost: "text-stone-600 hover:bg-stone-100",
  }[variant];
  return (
    <button
      className={`inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-stone-600">{label}</span>
      {children}
    </label>
  );
}

const control = "w-full rounded-md border border-[#d9d0c2] bg-white px-3 py-2 text-sm outline-none focus:border-[#0e6b4f]";

export function TextInput({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${control} ${className}`} {...props} />;
}

type SelectOption = { value: string; label: string; disabled?: boolean };

function optionLabel(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(optionLabel).join("");
  if (React.isValidElement(node)) return optionLabel((node.props as { children?: React.ReactNode }).children);
  return "";
}

function readOptions(children: React.ReactNode): SelectOption[] {
  const options: SelectOption[] = [];
  const walk = (nodes: React.ReactNode) => {
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement(child)) return;
      const props = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode };
      if (child.type === "option") {
        const label = optionLabel(props.children);
        options.push({ value: String(props.value ?? label), label, disabled: props.disabled });
      } else {
        walk(props.children);
      }
    });
  };
  walk(children);
  return options;
}

export function Select({
  className = "",
  children,
  value,
  defaultValue,
  disabled,
  name,
  required,
  onChange,
  fitOptions = false,
  menuHeightRatio,
}: React.SelectHTMLAttributes<HTMLSelectElement> & { fitOptions?: boolean; menuHeightRatio?: number }) {
  const options = readOptions(children);
  const [open, setOpen] = useState(false);
  const [inner, setInner] = useState(String(defaultValue ?? ""));
  const current = value !== undefined ? String(value ?? "") : inner;
  const selected = options.find((item) => item.value === current) || options[0];
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [box, setBox] = useState({ top: 0, left: 0, width: 0, maxHeight: 240 });
  const [fitWidth, setFitWidth] = useState<number | null>(null);
  const listId = useId();
  const stretch = !fitOptions && !className.includes("w-auto");
  const labelsKey = options.map((item) => item.label).join("\n");

  function place() {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const dialog = rootRef.current?.closest("[role='dialog']");
    const bounds = dialog?.getBoundingClientRect();
    const limitBottom = bounds ? bounds.bottom : window.innerHeight;
    const limitHeight = bounds ? bounds.height : window.innerHeight;
    let maxHeight = Math.max(160, limitBottom - rect.bottom - 12);
    if (menuHeightRatio && menuHeightRatio > 0) {
      const ratioHeight = limitHeight * menuHeightRatio;
      const inside = Math.max(96, limitBottom - rect.bottom - 12);
      maxHeight = Math.min(ratioHeight, inside);
    }
    setBox({
      top: rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      maxHeight,
    });
  }

  useLayoutEffect(() => {
    if (!fitOptions || !rootRef.current) return;
    const probe = document.createElement("span");
    probe.className = "px-3 text-sm";
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;";
    rootRef.current.appendChild(probe);
    let max = 0;
    for (const option of options) {
      probe.textContent = option.label || "请选择";
      max = Math.max(max, probe.offsetWidth);
    }
    probe.remove();
    setFitWidth(Math.ceil(max + 28));
  }, [fitOptions, labelsKey]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(next: string) {
    if (value === undefined) setInner(next);
    onChange?.({ target: { value: next, name: name || "" }, currentTarget: { value: next, name: name || "" } } as React.ChangeEvent<HTMLSelectElement>);
    setOpen(false);
  }

  return (
    <div ref={rootRef} style={fitWidth ? { width: fitWidth } : undefined} className={`relative ${fitOptions ? "inline-block" : stretch ? "w-full" : "inline-block min-w-40"} ${className}`}>
      {name ? <input type="hidden" name={name} value={current} /> : null}
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-required={required || undefined}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-[#d9d0c2] bg-white px-3 py-2 text-left text-sm outline-none focus:border-[#0e6b4f] disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => {
          if (disabled) return;
          place();
          setOpen((value) => !value);
        }}
      >
        <span className="truncate">{selected?.label || "请选择"}</span>
        <span className="text-xs text-stone-400" aria-hidden>▼</span>
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
          <ul
            id={listId}
            ref={menuRef}
            role="listbox"
            style={{ position: "fixed", top: box.top, left: box.left, width: box.width, maxHeight: box.maxHeight, zIndex: 80 }}
            className="overflow-auto rounded-md border border-[#d9d0c2] bg-white py-1 shadow-lg"
          >
            {options.map((item) => (
              <li key={item.value} role="option" aria-selected={item.value === current}>
                <button
                  type="button"
                  disabled={item.disabled}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-[#eef1f8] disabled:cursor-not-allowed disabled:text-stone-400 ${item.value === current ? "bg-[#ecebff] text-[#4338ca]" : ""}`}
                  onClick={() => choose(item.value)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>,
          document.body,
        )
        : null}
    </div>
  );
}

export function Menu({
  label,
  items,
}: {
  label: string;
  items: Array<{ id: string; label: string; onClick: () => void; tone?: "danger" }>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ top: 0, left: 0, minWidth: 160 });
  const listId = useId();

  function place() {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const minWidth = Math.max(160, rect.width);
    setBox({ top: rect.bottom + 4, left: Math.max(8, rect.right - minWidth), minWidth });
  }

  useLayoutEffect(() => {
    if (!open) return;
    place();
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={listId}
        className="inline-flex items-center justify-center rounded-md border border-[#d9d0c2] bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50"
        onClick={() => {
          place();
          setOpen((value) => !value);
        }}
      >
        {label}
        <span className="ml-1 text-xs text-stone-400" aria-hidden>▼</span>
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
          <div
            id={listId}
            ref={menuRef}
            role="menu"
            style={{ position: "fixed", top: box.top, left: box.left, minWidth: box.minWidth, zIndex: 80 }}
            className="overflow-hidden rounded-md border border-[#d9d0c2] bg-white py-1 shadow-lg"
          >
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-[#eef1f8] ${item.tone === "danger" ? "text-red-700" : "text-stone-800"}`}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )
        : null}
    </div>
  );
}

export function TextArea({ className = "", ref, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: React.Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={`${control} min-h-28 ${className}`} {...props} />;
}

export function Alert({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" }) {
  const styles = tone === "info" ? "border-sky-200 bg-sky-50 text-sky-900" : "border-red-200 bg-red-50 text-red-800";
  return <div className={`rounded-md border px-3 py-2 text-sm ${styles}`}>{children}</div>;
}

export function Badge({ value, children }: { value: string; children: React.ReactNode }) {
  const tone =
    {
      RELEASED: "bg-emerald-100 text-emerald-900",
      PASSED: "bg-emerald-100 text-emerald-900",
      OPEN: "bg-emerald-100 text-emerald-900",
      ACTIVE: "bg-emerald-100 text-emerald-900",
      REJECTED: "bg-red-100 text-red-800",
      FAILED: "bg-red-100 text-red-800",
      P0: "bg-red-100 text-red-800",
      RUNNING: "bg-sky-100 text-sky-900",
      IN_TESTING: "bg-sky-100 text-sky-900",
      SUBMITTED: "bg-sky-50 text-sky-800",
      QUEUED: "bg-stone-200 text-stone-700",
      DRAFT: "bg-stone-200 text-stone-700",
      SKIPPED: "bg-amber-100 text-amber-900",
      MAINTENANCE: "bg-amber-100 text-amber-900",
      NEEDS_HUMAN: "bg-amber-100 text-amber-900",
      CLOSED: "bg-stone-200 text-stone-600",
      UNKNOWN: "bg-orange-100 text-orange-950",
      UNCHECKED: "bg-stone-100 text-stone-600",
      CHECKING: "bg-sky-100 text-sky-900",
      P1: "bg-orange-100 text-orange-900",
      CANCELLED: "bg-stone-200 text-stone-500",
      TIMEOUT: "bg-amber-100 text-amber-900",
      INTERRUPTED: "bg-amber-100 text-amber-900",
      AUTHORIZED: "bg-emerald-100 text-emerald-900",
      CONNECTED: "bg-emerald-100 text-emerald-900",
      PENDING: "bg-amber-100 text-amber-900",
      EXPIRED: "bg-amber-100 text-amber-900",
      REVOKED: "bg-red-100 text-red-800",
      DEPRECATED: "bg-stone-300 text-stone-600",
    }[value] || "bg-stone-100 text-stone-700";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{children}</span>;
}

export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-[#e4dccf] bg-white p-4 shadow-sm ${className}`}>{children}</section>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed border-[#d9d0c2] px-4 py-8 text-center text-sm text-stone-500">{children}</div>;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  align = "between",
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  align?: "between" | "end";
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className={`flex items-center gap-3 pt-4 text-sm text-stone-600 ${align === "end" ? "justify-end" : "justify-between"}`}>
      <span>共 {total} 条，第 {page}/{pages} 页</span>
      <div className="flex gap-2">
        <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} type="button">上一页</Button>
        <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} type="button">下一页</Button>
      </div>
    </div>
  );
}
