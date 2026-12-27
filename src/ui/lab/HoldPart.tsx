import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Hold, HoldController, HoldState } from "../../app/holdTypes";
import { FACES } from "../../cube/moves";
import { COLOURS, canBeInFront, holdText } from "../library/colours";

export const useHold = (holding: HoldController): HoldState => useSyncExternalStore(holding.subscribe, holding.getState);

/** The hold in which places have the same names as on the cube itself: see cube/facelets.ts. */
export const isCubesOwn = ({ top, front }: Hold) => top === "U" && front === "F";

interface HoldPartProps {
  holding: HoldController;
  open: boolean;
  onOpen: (open: boolean) => void;
}

/** Any of the 24 ways to hold it is two taps away: this button, then the colour in front. */
export function HoldPart({ holding, open, onOpen }: HoldPartProps) {
  const { hold, problem } = useHold(holding);
  const button = useRef<HTMLButtonElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) choices.current?.scrollIntoView?.({ block: "nearest" });
    // Back to the picture, to see what the choice did.
    else if (wasOpen.current) button.current!.closest(".lab-panel")!.scrollTop = 0;
    wasOpen.current = open;
  }, [open]);
  return (
    <>
      {/* It stays in the page, because screen readers can miss one that comes with its text. */}
      <p role="status" aria-label="Saved solving orientation" className="lab-hold-problem">
        {problem && `! ${problem}`}
      </p>
      <button ref={button} type="button" aria-expanded={open} disabled={!hold} onClick={() => onOpen(!open)}>
        {open ? "Keep it as it is" : "Change orientation"}
      </button>
      {open && hold && (
        <div ref={choices} className="lab-holds" role="group" aria-label="Your solving orientation">
          <p>Under the colour on top, tap the one in front. It is the same setting as in Algorithms and Practice.</p>
          {FACES.map((top) => (
            <div key={top} role="group" aria-label={`${COLOURS[top]} on top`}>
              <h3>{COLOURS[top]} on top</h3>
              {FACES.filter((front) => canBeInFront(top, front)).map((front) => (
                <button
                  key={front}
                  type="button"
                  aria-label={`${COLOURS[front]} in front, ${COLOURS[top].toLowerCase()} on top`}
                  aria-pressed={top === hold.top && front === hold.front}
                  onClick={() => {
                    holding.choose({ top, front });
                    onOpen(false);
                    button.current?.focus();
                  }}
                >
                  <span className="lab-swatch" data-colour={front} aria-hidden="true" />
                  {COLOURS[front]}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Names the hold that the picture is shown in. */
export function HoldLine({ hold, compare }: { hold: Hold; compare: boolean }) {
  return <span className="lab-small">{compare ? `To compare, use this orientation: ${holdText(hold)}.` : `Shown with ${holdText(hold)}.`}</span>;
}
