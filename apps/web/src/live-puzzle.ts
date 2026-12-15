// One request at a time. Fetching an image rotates the worker's single-use
// ticket, so a second poll must never race a click or overwrite its result.
export type Point = { x: number; y: number };
export type PendingPick = Point & { id: number };
type Tap = PendingPick & {
  at: number;
  width: number;
  height: number;
  patch: Uint8ClampedArray;
};
const PICK_LIFETIME_MS = 8000;
const CHANGED_FRAME_RETRY_MS = 100;
type Picture = { ticket: string; image: string };
type Reply = Partial<Picture> & { clicked?: boolean; changed?: boolean; next?: Picture };
type Options = {
  canvas: HTMLCanvasElement;
  expiresAt: number;
  send: (action: object) => Promise<Reply>;
  pendingPicks?: (points: PendingPick[]) => void;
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

export function livePuzzle({ canvas, expiresAt, send, status, display, pendingPicks }: Options) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Canvas unavailable");
  const queue: Tap[] = [];
  let sequence = 0;
  let fastRefreshUntil = 0;
  const mark = () => pendingPicks?.(queue.map(({ id, x, y }) => ({ id, x, y })));
  let ticket: string | undefined;
  let image: string | undefined;
  let pending = false;
  let stopped = false;
  let disconnected = false;
  let timer: ReturnType<typeof setTimeout>;
  const active = () => !stopped && Date.now() < expiresAt;
  const changed =
    "A picked tile changed before the click reached it. Select that tile again if it matches.";
  const uncertain = "A pick could not be confirmed. Check that tile before selecting it again.";
  const refresh = async () => {
    if (!active() || pending) return;
    pending = true;
    clearTimeout(timer);
    let delay = 350;
    let queuedDelay = 0;
    let clickInFlight = false;
    try {
      let nextView: Picture | undefined;
      const tap = queue[0];
      if (tap && ticket) {
        const current = patch(ctx, tap);
        if (Date.now() - tap.at >= PICK_LIFETIME_MS) {
          queue.shift();
          status("A pick waited too long. Check that tile before selecting it again.");
        } else if (
          tap.width !== canvas.width ||
          tap.height !== canvas.height ||
          !tap.patch.every((byte, i) => byte === current[i])
        ) {
          queue.shift();
          status(changed);
        } else {
          clickInFlight = true;
          const result = await send({ action: "click", ticket, x: tap.x, y: tap.y, refresh: true });
          clickInFlight = false;
          if (!active()) return;
          nextView = result.next;
          if (result.clicked === true) {
            queue.shift();
            // The provider can replace a tile well after its initial fade.
            fastRefreshUntil = Date.now() + 3000;
          } else if (result.clicked === false) {
            // The worker says it did not dispatch this pick. Let the provider's
            // frame settle, then check the original target against the new view.
            queuedDelay = CHANGED_FRAME_RETRY_MS;
          } else {
            queue.shift();
            status(uncertain);
          }
          if (result.clicked && !queue.length) status("");
        }
        mark();
      }
      const view = nextView ?? (await send({ action: "view" }));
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
      if (Date.now() < fastRefreshUntil) delay = 100;
      if (disconnected) status("Connected again. Check your picks.");
      disconnected = false;
    } catch {
      // The site may have received the in-flight click. Drop just that pick.
      // Later picks have never left the queue and still need a fresh frame.
      ticket = undefined;
      if (clickInFlight) queue.shift();
      if (active()) mark();
      fastRefreshUntil = 0;
      disconnected = true;
      delay = 650;
      if (active()) status(clickInFlight ? uncertain : "Trying to load the puzzle again…");
    } finally {
      pending = false;
      if (active()) timer = setTimeout(refresh, ticket && queue.length ? queuedDelay : delay);
    }
  };
  void refresh();
  return {
    refresh,
    tap(point: Point) {
      if (!active() || !image || !(point.x >= 0 && point.x < 1 && point.y >= 0 && point.y < 1))
        return;
      if (queue.length >= 8) {
        status("Wait for your picks to appear.");
        return;
      }
      queue.push({
        ...point,
        id: ++sequence,
        at: Date.now(),
        width: canvas.width,
        height: canvas.height,
        patch: patch(ctx, point),
      });
      mark();
      status("Sending your picks…");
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
