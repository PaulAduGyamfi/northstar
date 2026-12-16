"use client";

import { createContext, type ReactNode, useState } from "react";
import { type CommonResult, commonResult } from "../../src/common-questions";
import { RefreshWhileWorking } from "../refresh-while-working";

// Stay mounted across a page or drawer refresh that removes the last answered field.
export const Remembered = createContext<((result: CommonResult | null) => void) | null>(null);

export function AnswerUpdates({
  children,
  watchSharedSave = false,
}: {
  children: ReactNode;
  watchSharedSave?: boolean;
}) {
  const [saved, setSaved] = useState<CommonResult | null>(null);
  return (
    <Remembered.Provider value={setSaved}>
      {saved && watchSharedSave ? <RefreshWhileWorking /> : null}
      <div role="status" className="empty:absolute">
        {saved ? (
          <p className="text-sub">
            {commonResult(saved)} <a href="/settings/answers">Manage answers</a>
          </p>
        ) : null}
      </div>
      {children}
    </Remembered.Provider>
  );
}

export function RememberChoice({
  scope,
  count,
  hint,
  checked,
  onChange,
  disabled,
}: {
  scope: string;
  count: number;
  hint?: string | undefined;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex w-full items-start gap-2 rounded-(--radius-tile) bg-track px-3 py-2 text-sub">
      <input
        className="shrink-0"
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0 wrap-anywhere">
        Remember this answer
        <span className="block font-normal text-muted">
          {scope} · {count === 1 ? "This job" : `${count} jobs`} and other matches, now and in the
          future.
        </span>
        {hint ? <span className="block font-normal">{hint}</span> : null}
      </span>
    </label>
  );
}
