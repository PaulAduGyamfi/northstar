// One request at a time. Fetching an image rotates the worker's single-use
// ticket, so a second poll must never race a click or overwrite its result.
export type Point = { x: number; y: number };
type Tap = Point & { at: number; width: number; height: number; patch: Uint8ClampedArray };
type Options = {
  canvas: HTMLCanvasElement;
  expiresAt: number;
  send: (action: object) => Promise<{ ticket?: string; image?: string; clicked?: boolean }>;
  status: (message: string) => void;
  display: () => void;
};

// Keep only the area the user actually tapped. Selections elsewhere can
// change while a tap waits. A replaced target must be selected again.
function patch(ctx: CanvasRenderingContext2D, { x, y }: Point) {
  return ctx.getImageData(
    Math.floor(x * ctx.canvas.width) - 16,
    Math.floor(y * ctx.canvas.height) - 16,
    32,
    32,
  ).data;
}

export function livePuzzle({ canvas, expiresAt, send, status, display }: Options) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Canvas unavailable");
  const queue: Tap[] = [];
  let ticket: string | undefined;
  let image: string | undefined;
  let pending = false;
  let stopped = false;
  let disconnected = false;
  let timer: ReturnType<typeof setTimeout>;
  const active = () => !stopped && Date.now() < expiresAt;
  const changed = "The puzzle changed. Check your picks and tap again.";
  const refresh = async () => {
    if (!active() || pending) return;
    pending = true;
    clearTimeout(timer);
    let delay = 350;
    try {
      const tap = queue.shift();
      if (tap && ticket) {
        const current = patch(ctx, tap);
        if (
          Date.now() - tap.at > 3000 ||
          tap.width !== canvas.width ||
          tap.height !== canvas.height ||
          !tap.patch.every((byte, i) => byte === current[i])
        ) {
          queue.length = 0;
          status(changed);
        } else {
          const result = await send({ action: "click", ticket, x: tap.x, y: tap.y });
          if (!active()) return;
          if (!result.clicked) queue.length = 0;
          status(result.clicked ? "" : changed);
        }
      }
      const view = await send({ action: "view" });
      if (!active()) return;
      if (!view.ticket || !view.image) throw Error("No live view");
      if (image !== view.image) {
        const next = new Image();
        next.src = `data:image/jpeg;base64,${view.image}`;
        await next.decode();
        if (!active()) return;
        // Update the visible pixels and their ticket together, after decode.
        canvas.width = next.naturalWidth;
        canvas.height = next.naturalHeight;
        ctx.drawImage(next, 0, 0);
        image = view.image;
        display();
      }
      ticket = view.ticket;
      if (disconnected) status("Connected again. Check your picks.");
      disconnected = false;
    } catch {
      // The site may have received an in-flight click. Only retry reads.
      ticket = undefined;
      queue.length = 0;
      disconnected = true;
      delay = 650;
      if (active()) status("Trying to load the puzzle again…");
    } finally {
      pending = false;
      if (active()) timer = setTimeout(refresh, queue.length ? 0 : delay);
    }
  };
  void refresh();
  return {
    refresh,
    tap(point: Point) {
      if (!active() || !ticket || !(point.x >= 0 && point.x < 1 && point.y >= 0 && point.y < 1))
        return;
      if (queue.length >= 8) {
        status("Wait for your picks to appear.");
        return;
      }
      queue.push({
        ...point,
        at: Date.now(),
        width: canvas.width,
        height: canvas.height,
        patch: patch(ctx, point),
      });
      status("Sending your pick…");
      void refresh();
    },
    close() {
      stopped = true;
      clearTimeout(timer);
      queue.length = 0;
      ticket = undefined;
      image = undefined;
    },
  };
}
