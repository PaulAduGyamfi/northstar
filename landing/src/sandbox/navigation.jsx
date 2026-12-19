import { createContext, useContext } from "react";

export const Navigation = createContext(null);
export const useRouter = () => useContext(Navigation);

export default function Link({ href, prefetch, onNavigate, onClick, replace, scroll, ...props }) {
  const router = useRouter();
  return (
    <a
      {...props}
      href={demoURL(href)}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        let stopped = false;
        onNavigate?.({
          preventDefault: () => {
            stopped = true;
          },
        });
        if (!stopped) router.push(href, { replace, scroll });
      }}
    />
  );
}

// Only the selected screen goes in the address bar. Never put search terms or answers in it.
export function demoURL(path) {
  const screen = path.split(/[?#]/)[0].slice(1);
  return "/demo/?view=" + (screen || "activity");
}

export function go(path, options = {}) {
  const [next, anchor] = path.split("#");
  window.dispatchEvent(new CustomEvent("demo:navigate", { detail: { next, options, anchor } }));
}
