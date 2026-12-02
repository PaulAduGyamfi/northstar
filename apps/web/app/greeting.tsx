"use client";

import { useEffect, useState } from "react";
import { greetingFor } from "../src/today";

// Today's heading (NS-328 slice 4d): "Today" on the server, then the greeting for this browser's
// own hour once it loads, so the two renders never differ.
export function Greeting() {
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => setWords(greetingFor(new Date().getHours())), []);
  return <h1 className="greeting">{words ?? "Today"}</h1>;
}
