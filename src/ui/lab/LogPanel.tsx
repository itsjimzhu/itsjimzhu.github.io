import { memo, useState } from "react";
import type { Hold } from "../../algs/hold";
import { turnAsHeld } from "../../algs/view";
import type { HoldController } from "../../app/holdTypes";
import type { LabController } from "../../app/types";
import type { DeviceEvent, MoveEvent } from "../../device/types";
import { describeEvent, formatClock } from "./format";
import { holdText } from "../library/colours";
import { isCubesOwn, useHold } from "./HoldPart";
import { useLab } from "./useLab";

/** `seq` starts again with each new cube, so it cannot be the key on its own. */
const keys = new WeakMap<DeviceEvent, number>();
let nextKey = 0;
function keyOf(event: DeviceEvent): number {
  let key = keys.get(event);
  if (key === undefined) keys.set(event, (key = nextKey++));
  return key;
}

export const LogPanel = memo(function LogPanel({ lab, holding }: { lab: LabController; holding: HoldController }) {
  const { hold } = useHold(holding);
  const [showAll, setShowAll] = useState(false);
  const events = useLab(lab, (state) => state.log.events);
  const moves = events.filter((event) => event.type === "move");
  return (
    <section className="lab-panel" data-panel="log" aria-labelledby="lab-log-title">
      <h2 id="lab-log-title">{showAll ? "All events" : "Moves"}, newest first</h2>
      <div className="lab-choices" role="group" aria-label="What to list">
        <button type="button" aria-pressed={!showAll} onClick={() => setShowAll(false)}>
          Moves
        </button>
        <button type="button" aria-pressed={showAll} onClick={() => setShowAll(true)}>
          All events
        </button>
      </div>
      {hold && !isCubesOwn(hold) && moves.length > 0 && (
        <p className="lab-small">
          Turns are named for {holdText(hold)}. The cube's own names are {showAll ? "beside them" : "in All events"} and in saved recordings.
        </p>
      )}
      {hold && (showAll ? <EventList events={events} hold={hold} /> : <MoveTable moves={moves} hold={hold} />)}
    </section>
  );
});

function MoveTable({ moves, hold }: { moves: MoveEvent[]; hold: Hold }) {
  if (moves.length === 0) return <p>No moves yet. Connect a cube and turn a face.</p>;
  return (
    <table className="lab-moves">
      <thead>
        <tr>
          <th scope="col">Move</th>
          <th scope="col">Serial</th>
          <th scope="col">Cube clock, s</th>
          <th scope="col">Received, s</th>
        </tr>
      </thead>
      <tbody>
        {[...moves].reverse().map((move) => (
          <MoveRow key={keyOf(move)} event={move} hold={hold} />
        ))}
      </tbody>
    </table>
  );
}

const MoveRow = memo(function MoveRow({ event, hold }: { event: MoveEvent; hold: Hold }) {
  return (
    <tr>
      <th scope="row">
        {turnAsHeld(event.move, hold)}
        {event.hostMoveMs === null && <small> late</small>}
      </th>
      <td data-name="Serial">{event.deviceSerial ?? "none"}</td>
      <td data-name="Cube clock, s">{formatClock(event.deviceMs)}</td>
      <td data-name="Received, s">{formatClock(event.hostReceivedMs)}</td>
    </tr>
  );
});

function EventList({ events, hold }: { events: readonly DeviceEvent[]; hold: Hold }) {
  if (events.length === 0) return <p>Nothing yet. Connect a cube, or load a recording.</p>;
  return (
    <ol className="lab-events">
      {[...events].reverse().map((event) => (
        <EventRow key={keyOf(event)} event={event} hold={hold} />
      ))}
    </ol>
  );
}

const EventRow = memo(function EventRow({ event, hold }: { event: DeviceEvent; hold: Hold }) {
  const serial = event.type === "move" || event.type === "facelets" ? event.deviceSerial : null;
  return (
    <li>
      <strong>{describeEvent(event, hold)}</strong>
      <span>
        Event {event.seq}, received {formatClock(event.hostReceivedMs)} s
        {event.type === "move" && !isCubesOwn(hold) && `, cube's name ${event.move}`}
        {serial !== null && `, serial ${serial}`}
        {event.deviceMs !== null && `, cube clock ${formatClock(event.deviceMs)} s`}
      </span>
      {event.type === "facelets" && <code>{event.facelets}</code>}
    </li>
  );
});
