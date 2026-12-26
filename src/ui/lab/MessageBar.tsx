import type { LabController } from "../../app/types";
import { useLab } from "./useLab";

/**
 * Both live regions stay in the page, because screen readers can miss one that is
 * added together with its text. The key makes a repeated message count as new.
 */
export function MessageBar({ lab }: { lab: LabController }) {
  const message = useLab(lab, (state) => state.message);
  const text = message && <p key={message.id}>{message.text}</p>;
  return (
    <div className="lab-message" data-kind={message?.kind}>
      {message && (
        <span className="lab-icon" aria-hidden="true">
          {message.kind === "problem" ? "!" : "i"}
        </span>
      )}
      <div role="alert" aria-label="Problem">{message?.kind === "problem" && text}</div>
      <div role="status" aria-label="Message">
        {message?.kind === "info" && text}
      </div>
      {message && (
        <button type="button" aria-label="Close message" onClick={() => lab.actions.dismissMessage()}>
          Close
        </button>
      )}
    </div>
  );
}
