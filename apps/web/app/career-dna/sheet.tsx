"use client";

import { X } from "lucide-react";
import { type ReactNode, useId, useRef } from "react";
import styles from "./career-dna.module.css";

export function Sheet({
  trigger,
  title,
  className,
  children,
}: {
  trigger: ReactNode;
  title: string;
  className: string | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
      >
        {trigger}
      </button>
      <dialog className={styles.sheet} ref={ref} aria-labelledby={id}>
        <header>
          <h2 id={id}>{title}</h2>
          <button
            className={styles.close}
            type="button"
            aria-label="Close"
            onClick={() => ref.current?.close()}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        {children}
      </dialog>
    </>
  );
}
