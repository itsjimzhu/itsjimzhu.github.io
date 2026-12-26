/** Shows the Lab screens with made-up states. Built only by vite.lab-preview.config.ts. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Lab } from "../Lab";
import { createFakeHold } from "./fakeHold";
import { createFakeLab, type FakeLab } from "./fakeLab";
import { gyroSample, scenarios, turnFacelets, type ScenarioName } from "./scenarios";

function Preview() {
  const [lab, setLab] = useState<FakeLab | null>(null);
  const [holding] = useState(() => createFakeHold({ top: "U", front: "L" }));
  if (lab) return <Lab lab={lab} holding={holding} />;
  const open = (name: ScenarioName) => setLab(createFakeLab(scenarios[name], { turn: turnFacelets }));
  const openMoving = () => {
    const fake = createFakeLab(scenarios.connected);
    let seq = 100;
    setInterval(() => {
      const gyro = gyroSample(seq++);
      fake.set({ gyro, log: { ...fake.getState().log, gyro: [...fake.getState().log.gyro.slice(-99), gyro] } });
    }, 20);
    setLab(fake);
  };
  return (
    <main>
      <h1>Lab preview, made-up data</h1>
      {(Object.keys(scenarios) as ScenarioName[]).map((name) => (
        <button key={name} id={name} type="button" onClick={() => open(name)}>
          {name}
        </button>
      ))}
      <button id="moving-gyro" type="button" onClick={openMoving}>
        moving-gyro
      </button>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
