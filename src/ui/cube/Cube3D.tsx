import { memo, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { Hold } from "../../algs/hold";
import { stickersAsHeld, turnAsHeld, type SeenStickers } from "../../algs/view";
import { SOLVED_FACELETS } from "../../cube/facelets";
import type { Face, QuarterTurn } from "../../cube/moves";
import { pictureLabel } from "./CubePicture";
import { AT_REST, before, FACE_TURN, inLayer, OUTWARD, turnsBetween, type Turn } from "./geometry";
import { BEHIND_MS, CubeMotion } from "./motion";
import "./cube.css";

/** How long a side takes to turn. Less if the next one comes sooner. */
export const TURN_MS = 100;
/** Apart, if two turns arrived together. */
const TOGETHER_MS = 50;
/** The way it is looked at: from above and from the right, so that top, front and right show. */
const TILT = 25;
const ASIDE = 32;
const OPPOSITE: Record<Face, Face> = { U: "D", D: "U", F: "B", B: "F", R: "L", L: "R" };

interface Moving extends Turn {
  start: number;
  end: number;
}

/**
 * Draws without React, once a frame and only while something moves. The colours in the page
 * are always those of the state as it is. A turn is drawn by putting its side back to where it was
 * and letting it come. So whatever goes wrong with the drawing, the picture ends up right.
 */
class Painter {
  #cube: HTMLElement;
  #stickers: HTMLElement[];
  #cuts: HTMLElement[];
  #motion: CubeMotion;
  #turns: Moving[] = [];
  /** Stickers that are not at rest. */
  #away = new Set<number>();
  #frame: number | null = null;
  #visible = true;
  #drawn = "";

  constructor(cube: HTMLElement, motion: CubeMotion) {
    this.#cube = cube;
    this.#motion = motion;
    this.#stickers = [...cube.querySelectorAll<HTMLElement>("[data-sticker]")];
    this.#cuts = [...cube.querySelectorAll<HTMLElement>("[data-cut]")];
  }

  /** Each turn ends `BEHIND_MS` after it came, however fast they follow each other. So it never falls behind. */
  turn(turns: readonly Turn[] | null): void {
    if (!turns || !this.#visible || document.hidden || prefersStill()) {
      this.#turns = [];
      return this.#drawNow();
    }
    const now = performance.now();
    turns.forEach((turn, i) => {
      const end = Math.max(now + BEHIND_MS - (turns.length - 1 - i) * TOGETHER_MS, this.#turns.at(-1)?.end ?? 0);
      // The two halves of a slice turn at the same time. Any other turn waits for the one before.
      const wait = this.#turns.filter(({ face }) => face !== OPPOSITE[turn.face]).at(-1)?.end ?? 0;
      this.#turns.push({ ...turn, start: Math.min(end, Math.max(end - TURN_MS, wait)), end });
    });
    this.#drawNow();
  }

  show(visible: boolean): void {
    this.#visible = visible;
    if (visible) this.wake();
  }

  /** Draws now, and goes on for as long as there is something to do. */
  wake = (): void => {
    if (!this.#visible || document.hidden || this.#frame !== null) return;
    this.#paint();
  };

  stop(): void {
    this.#visible = false;
    this.#cancel();
  }

  /** The colours have just changed, so the next frame may be too late. */
  #drawNow(): void {
    this.#cancel();
    this.#paint();
  }

  #cancel(): void {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    this.#frame = null;
  }

  #paint = (): void => {
    this.#frame = null;
    if (!this.#visible) return;
    const now = performance.now();
    this.#paintCube(now);
    this.#paintTurns(now);
    if (this.#turns.length > 0 || this.#motion.moving(now)) this.#frame = requestAnimationFrame(this.#paint);
  };

  #paintCube(now: number): void {
    const { axis, degrees } = this.#motion.turned(now);
    const { sideways, down } = this.#motion.dragged;
    const turned = degrees === 0 ? "" : ` rotate3d(${axis.map((v) => v.toFixed(5)).join()},${degrees.toFixed(2)}deg)`;
    const transform = `rotateX(${(down - TILT).toFixed(1)}deg) rotateY(${(sideways - ASIDE).toFixed(1)}deg)${turned}`;
    this.#cube.parentElement!.toggleAttribute("data-follows", this.#motion.follows);
    if (transform === this.#drawn) return;
    this.#drawn = transform;
    this.#cube.style.transform = transform;
  }

  #paintTurns(now: number): void {
    this.#turns = this.#turns.filter(({ end }) => end > now);
    const turns = this.#turns.map((turn) => {
      const left = turn.start >= now ? 1 : (turn.end - now) / (turn.end - turn.start);
      const [x, y, z] = OUTWARD[turn.face];
      return { ...turn, left, back: `rotate3d(${x},${y},${z},${(left * (turn.clockwise ? -90 : 90)).toFixed(1)}deg)` };
    });
    const away = new Set<number>();
    for (let i = 0; turns.length > 0 && i < this.#stickers.length; i++) {
      let place = i;
      let transform = "";
      // The last turn is undone first, then the one before it, for a sticker that was in that one too.
      for (const turn of [...turns].reverse()) {
        if (!inLayer(place, turn.face)) continue;
        transform = `${turn.back} ${transform}`;
        place = before(place, turn);
      }
      if (!transform) continue;
      away.add(i);
      this.#stickers[i].style.transform = transform + AT_REST[i];
    }
    for (const i of this.#away) if (!away.has(i)) this.#stickers[i].style.transform = AT_REST[i];
    this.#away = away;
    this.#paintCuts(turns.filter(({ left }) => left > 0 && left < 1));
  }

  /** The dark inside, which shows between a side that turns and the rest. */
  #paintCuts(turning: readonly { face: Face; back: string }[]): void {
    this.#cuts.forEach((cut, i) => {
      const turn = turning[i >> 1];
      if (cut.hidden !== !turn) cut.hidden = !turn;
      if (!turn) return;
      // One belongs to the side and looks inwards. The other belongs to the rest and looks outwards.
      const inwards = i % 2 === 0;
      const out = FACE_TURN[turn.face];
      cut.style.transform = inwards ? `${turn.back} ${out} translateZ(0.5em) rotateY(180deg)` : `${out} translateZ(0.5em)`;
    });
  }
}

const prefersStill = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Cube3DProps {
  /** A state as in cube/facelets.ts, by colour, whatever the hold. Null draws only the centres. */
  facelets: string | null;
  /** Null, while it is not known yet, draws no colours. */
  hold: Hold | null;
  /** The last turn as the cube reported it, by colour. Only to draw a half turn that comes at once the right way round. */
  lastTurn?: QuarterTurn | null;
  /** How the whole cube is turned. Without one it stands in the hold and can be dragged. */
  motion?: CubeMotion;
  /** The finger has let go of it, also after a tap. */
  onDrop?: () => void;
}

/**
 * The cube in 3D, standing in the hold, or turned by `motion`. It takes the same two as
 * `CubePicture`, and a screen reader gets the same words: all six sides, as in the hold,
 * because how the picture is turned is a guess.
 */
export const Cube3D = memo(function Cube3D({ facelets, hold, lastTurn = null, motion, onDrop }: Cube3DProps) {
  const [own] = useState(() => new CubeMotion());
  const moves = motion ?? own;
  const stage = useRef<HTMLDivElement>(null);
  const cube = useRef<HTMLDivElement>(null);
  const painter = useRef<Painter | null>(null);
  const shown = useRef<{ stickers: SeenStickers; hold: Hold } | null>(null);
  const finger = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const drawing = (painter.current = new Painter(cube.current!, moves));
    const stopListening = moves.subscribe(drawing.wake);
    document.addEventListener("visibilitychange", drawing.wake);
    // It is in the page but not shown while another section of the Lab is open. After a quick change
    // of section and back, one call tells both, the latest last.
    const watcher = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => drawing.show(entries.at(-1)!.isIntersecting)) : null;
    watcher?.observe(stage.current!);
    drawing.wake();
    return () => {
      stopListening();
      document.removeEventListener("visibilitychange", drawing.wake);
      watcher?.disconnect();
      drawing.stop();
    };
  }, [moves]);

  useLayoutEffect(() => moves.setHold(hold), [moves, hold]);

  // Before the browser draws the new colours, so that they are never seen in the wrong place.
  useLayoutEffect(() => {
    const old = shown.current;
    shown.current = facelets && hold ? { stickers: stickersAsHeld(facelets, hold), hold } : null;
    const now = shown.current;
    if (old && now && old.stickers.every((colour, i) => colour === now.stickers[i])) return;
    const sameHold = old && now && old.hold.top === now.hold.top && old.hold.front === now.hold.front;
    const latest = lastTurn && hold && turnAsHeld(lastTurn, hold);
    painter.current!.turn(sameHold ? turnsBetween(old.stickers, now.stickers, latest && { face: latest[0] as Face, clockwise: !latest.endsWith("'") }) : null);
  }, [facelets, hold, lastTurn]);

  const stickers = hold && stickersAsHeld(facelets ?? SOLVED_FACELETS, hold);
  const drop = () => {
    if (finger.current) onDrop?.();
    finger.current = null;
  };
  const drag = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (moves.follows) return;
      finger.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (!finger.current) return;
      moves.drag(event.clientX - finger.current.x, event.clientY - finger.current.y);
      finger.current = { x: event.clientX, y: event.clientY };
    },
    onPointerUp: drop,
    onPointerCancel: drop,
  };
  return (
    <div className="cube-3d" role="img" aria-label={pictureLabel(facelets, hold)} data-blank={!facelets || !hold}>
      <div ref={stage} className="cube-3d-stage" {...drag}>
        <div ref={cube} className="cube-3d-cube">
          {AT_REST.map((transform, i) => (
            <span key={i} data-sticker={i} data-colour={facelets || i % 9 === 4 ? stickers?.[i] : undefined} style={{ transform }} />
          ))}
          {[0, 1, 2, 3].map((i) => (
            <i key={i} data-cut={i} hidden />
          ))}
        </div>
      </div>
    </div>
  );
});
