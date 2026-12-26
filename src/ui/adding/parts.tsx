import type { ReactNode } from "react";
import type { AddingActions, AddPair, TurnsView } from "../../app/addingTypes";
import { HomeButton } from "../practice/parts";
import { many } from "../practice/words";

/** A heading, what can scroll, and the buttons. */
export function Frame({ title, tone = "good", leave, label, children, dock }: { title: string; tone?: "good" | "problem"; leave: () => void; label: string; children: ReactNode; dock: ReactNode }) {
  return (
    <>
      <header className="lab-header" data-tone={tone}>
        <div className="lab-top">
          <div className="practice-heading">
            <h1>{title}</h1>
          </div>
          <HomeButton leave={leave} />
        </div>
      </header>
      <div className="lab-panels">
        <section className="lab-panel" aria-label={label}>
          {children}
        </section>
      </div>
      <footer className="lab-dock">{dock}</footer>
    </>
  );
}

/** What the cube reported. `live` keeps its height, and shows the newest if there are too many. */
export function Turns({ turns, live = false }: { turns: TurnsView; live?: boolean }) {
  return (
    <section className={live ? "adding-turns adding-live" : "adding-turns"} aria-label="What the cube reported">
      <h2>The cube reported {many(turns.count, "turn")}</h2>
      <div className="adding-reported">
        <p>{turns.text}</p>
      </div>
    </section>
  );
}

/** After a Done that was too early, this is what tells him. */
export function TurnedSince() {
  return <p className="lab-warn">! The cube was turned after Done. Those turns are not in this. If they belong to it, do it again.</p>;
}

export function NextButtons({ pair, actions, practise }: { pair: AddPair; actions: AddingActions; practise: (pair: AddPair) => void }) {
  return (
    <div className="lab-actions">
      <button key="practise" type="button" onClick={() => practise(pair)}>
        Practise {pair.letters}
      </button>
      <button key="another" type="button" className="lab-primary" onClick={() => actions.start()}>
        Add another
      </button>
    </div>
  );
}
