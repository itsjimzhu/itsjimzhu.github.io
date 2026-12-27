import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { LabController, LabMacPrompt } from "../../app/types";
import { MessageBar } from "./MessageBar";
import { useLab } from "./useLab";

/** Follows the GAN MAC address FAQ: https://gist.github.com/afedotov/52057533a8b27a0277598160c384ae71 */
export function MacHelp({ connecting, deviceName }: { connecting?: boolean; deviceName?: string | null }) {
  return (
    <div className="lab-help">
      <ol>
        {connecting && <li>Tap Cancel first. A connected cube may not show up in a scan.</li>}
        <li>Turn a face to wake the cube, and close other cube apps.</li>
        <li>
          Open a new Chrome tab. Copy this address into it: <code>chrome://bluetooth-internals/#devices</code>
        </li>
        <li>Start a scan. Find {deviceName ?? "your cube's name"} and copy what is in the Address column.</li>
        <li>Come back here, tap Connect cube, and paste it when asked.</li>
      </ol>
      <p>If that page does not work on your phone, the free Android app nRF Connect can also scan and show the address.</p>
    </div>
  );
}

/** What was typed, kept only until it works, so that the next prompt can show it. */
export function useTypedMac(lab: LabController) {
  const connected = useLab(lab, (state) => state.connection.status === "connected");
  const [lastMac, setLastMac] = useState("");
  if (connected && lastMac) setLastMac("");
  const forgetMac = useCallback(() => {
    setLastMac("");
    lab.actions.forgetMac();
  }, [lab]);
  return { lastMac: lastMac || (lab.rememberedMac() ?? ""), setLastMac, forgetMac };
}

interface MacPromptProps {
  lab: LabController;
  prompt: LabMacPrompt;
  /** What was typed last time or is saved, to check or correct. Empty if there is none. */
  lastMac: string;
  /** Told while typing too, so that closing the prompt by accident loses nothing. */
  onTypeMac: (mac: string) => void;
}

/** At the top of the screen, so the on-screen keyboard does not cover it. */
export function MacPrompt({ lab, prompt, lastMac, onTypeMac }: MacPromptProps) {
  const [mac, setMac] = useState(lastMac);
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
          onTypeMac(mac.trim());
          lab.actions.submitMac(mac.trim());
        }}
      >
        <h2 id={`${id}-title`}>Enter the cube's MAC address</h2>
        <div id={`${id}-help`}>
          {prompt.isRetry && <p>! The last address may be wrong. Check it and try again.</p>}
          <p>
            {prompt.deviceName ? `${prompt.deviceName} needs` : "The cube needs"} its address to connect. This browser
            remembers it only after a connection succeeds. It is left out of recordings.
          </p>
          <p>
            <strong>Do not have it?</strong> Tap Cancel first, find and copy the address, then connect again. The steps are
            below, and under “Find your cube's MAC address” after you cancel.
          </p>
        </div>
        <label className="lab-field">
          MAC address
          <input
            ref={input}
            type="text"
            value={mac}
            onChange={({ target }) => {
              setMac(target.value);
              onTypeMac(target.value);
            }}
            placeholder="AA:BB:CC:DD:EE:FF"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
        </label>
        {mac !== "" && (
          <button
            type="button"
            onClick={() => {
              setMac("");
              input.current?.focus();
            }}
          >
            Clear the address
          </button>
        )}
        <MessageBar lab={lab} />
        <div className="lab-actions">
          <button type="submit" className="lab-primary" disabled={mac.trim() === ""}>
            Connect
          </button>
          <button type="button" onClick={() => lab.actions.cancelMac()}>
            Cancel
          </button>
        </div>
        <details className="lab-details" open={lab.rememberedMac() === null}>
          <summary>Where to find it</summary>
          <MacHelp connecting deviceName={prompt.deviceName} />
        </details>
      </form>
    </div>
  );
}
