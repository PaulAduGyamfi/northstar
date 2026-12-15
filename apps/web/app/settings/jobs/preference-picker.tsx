"use client";

import { useEffect, useRef, useState } from "react";
import {
  addPreference,
  LOCATION_SUGGESTIONS,
  type PreferenceSuggestion,
  preferenceKey,
  preferenceProblem,
  preferenceSuggestions,
  TITLE_SUGGESTIONS,
} from "../../../src/preference-suggestions";
import styles from "./preference-picker.module.css";
import type { SearchRequest } from "./preference-search";

type Matches = Pick<SearchRequest, "field" | "query"> & { results: PreferenceSuggestion[] };

export function PreferencePicker({
  id,
  label,
  hint,
  selected,
  query,
  field,
  search,
  onQuery,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  selected: string[];
  query: string;
  field: SearchRequest["field"];
  search: Worker | null | undefined;
  onQuery: (query: string) => void;
  onChange: (selected: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [matches, setMatches] = useState<Matches | null>(null);
  useEffect(() => {
    if (!open || !query.trim() || !search) return;
    const receive = ({ data }: MessageEvent<Matches>) => {
      if (data.field === field && data.query === query) setMatches(data);
    };
    search.addEventListener("message", receive);
    search.postMessage({ field, query, selected } satisfies SearchRequest);
    return () => search.removeEventListener("message", receive);
  }, [field, search, open, query, selected]);
  const catalog = field === "titles" ? TITLE_SUGGESTIONS : LOCATION_SUGGESTIONS;
  const suggestions =
    matches?.query === query ? matches.results : preferenceSuggestions(catalog, query, selected);
  const exact = suggestions.some((item) => preferenceKey(item.value) === preferenceKey(query));
  const options =
    query.trim() && !exact
      ? [...suggestions, { value: query.trim(), detail: "Use your own words" }]
      : suggestions;
  const visible = open && options.length > 0;
  // A late result must never move Enter onto a different choice.
  const activeOption = visible ? options.findIndex((option) => option.value === active) : -1;
  useEffect(() => {
    if (activeOption >= 0)
      document.getElementById(`${id}-option-${activeOption}`)?.scrollIntoView({ block: "nearest" });
  }, [id, activeOption]);
  function choose(value: string) {
    const problem = preferenceProblem(value, selected);
    if (problem) {
      setMessage(problem);
      return;
    }
    const duplicate = selected.some((item) => preferenceKey(item) === preferenceKey(value));
    onChange(addPreference(selected, value));
    onQuery("");
    setActive(null);
    setMatches(null);
    setOpen(false);
    setMessage(
      duplicate ? "Already in your choices." : `Added ${value.trim()}. Save to keep your choices.`,
    );
    input.current?.focus();
  }
  return (
    <div className={styles.picker}>
      <label htmlFor={id}>{label}</label>
      <p id={`${id}-hint`} className="muted">
        {hint}
      </p>
      {selected.length > 0 ? (
        <ul className={styles.chips} aria-label={`Selected ${label.toLowerCase()}`}>
          {selected.map((value, index) => (
            <li key={value}>
              <span>{value}</span>
              <button
                type="button"
                className={styles.remove}
                aria-label={`Remove ${value}`}
                onClick={() => {
                  setMatches(null);
                  onChange(selected.filter((_, i) => i !== index));
                  setMessage(`Removed ${value}. Save to keep your choices.`);
                  input.current?.focus();
                }}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.entry}>
        <div className={styles.inputRow}>
          <input
            ref={input}
            id={id}
            className="field"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={visible}
            aria-controls={`${id}-options`}
            aria-activedescendant={activeOption >= 0 ? `${id}-option-${activeOption}` : undefined}
            aria-describedby={`${id}-hint ${id}-feedback`}
            autoComplete="off"
            value={query}
            placeholder="Type to search or add your own"
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              setActive(null);
            }}
            onChange={(event) => {
              onQuery(event.target.value);
              setOpen(true);
              setActive(null);
              setMatches(null);
              setMessage("");
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                const next =
                  event.key === "ArrowDown"
                    ? (activeOption + 1) % Math.max(options.length, 1)
                    : activeOption <= 0
                      ? options.length - 1
                      : activeOption - 1;
                setActive(options[next]?.value ?? null);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setOpen(false);
                setActive(null);
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (query.trim())
                  choose(activeOption >= 0 ? (options[activeOption]?.value ?? query) : query);
              }
            }}
          />
          <button type="button" disabled={!query.trim()} onClick={() => choose(query)}>
            Add
          </button>
        </div>
        {visible ? (
          <div
            key={query}
            id={`${id}-options`}
            role="listbox"
            aria-label={`${label} suggestions`}
            className={styles.options}
          >
            {options.map((option, index) => (
              <button
                type="button"
                tabIndex={-1}
                id={`${id}-option-${index}`}
                key={option.value}
                className={styles.option}
                role="option"
                aria-selected={activeOption === index}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(option.value)}
              >
                <span>{option.value}</span>
                <small>{option.detail}</small>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <p id={`${id}-feedback`} role="status" className={styles.feedback}>
        {message ||
          (search === null
            ? "Only common choices could load. You can still add your own."
            : open && query.trim() && !matches
              ? "Looking for more suggestions…"
              : "Add a choice, or save what you typed.")}
      </p>
    </div>
  );
}
