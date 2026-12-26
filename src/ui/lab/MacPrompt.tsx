import { useEffect, useId, useRef, useState } from "react";
import type { LabController, LabMacPrompt } from "../../app/types";
import { MessageBar } from "./MessageBar";

/** At the top of the screen, so the on-screen keyboard does not cover it. */
export function MacPrompt({ lab, prompt }: { lab: LabController; prompt: LabMacPrompt }) {
  const [mac, setMac] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    const before = document.activeElement;
    input.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <div
      className="lab-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape") lab.actions.cancelMac();
      }}
    >
      <form
        className="lab-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-help`}
        onSubmit={(event) => {
          event.preventDefault();
          lab.actions.submitMac(mac.trim());
        }}
      >
        <h2 id={`${id}-title`}>Enter the cube's MAC address</h2>
        <div id={`${id}-help`}>
          {prompt.isRetry && <p>! The last address may be wrong. Check it and try again.</p>}
          <p>
            {prompt.deviceName ? `${prompt.deviceName} needs` : "The cube needs"} its address to connect. It stays in this
            browser and is left out of recordings.
          </p>
        </div>
        <label className="lab-field">
          MAC address
          <input
            ref={input}
            type="text"
            value={mac}
            onChange={(event) => setMac(event.target.value)}
            placeholder="AA:BB:CC:DD:EE:FF"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
        </label>
        <MessageBar lab={lab} />
        <div className="lab-actions">
          <button type="submit" className="lab-primary" disabled={mac.trim() === ""}>
            Connect
          </button>
          <button type="button" onClick={() => lab.actions.cancelMac()}>
            Cancel
          </button>
        </div>
        <details className="lab-details">
          <summary>Where to find it</summary>
          <p>
            In Chrome, open <code>chrome://bluetooth-internals/#devices</code>, start a scan, and look for the cube's name.
            Its address is beside it.
          </p>
        </details>
      </form>
    </div>
  );
}
