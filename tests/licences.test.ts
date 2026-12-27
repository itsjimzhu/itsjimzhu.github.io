// The scheduler's licences ask to be shipped with it: public/ is copied into the build as it is.
import { expect, test } from "vitest";
import lockfile from "../package-lock.json";
import ours from "../public/licences.txt?raw";
import srsKit from "../node_modules/@open-spaced-repetition/srs-kit/LICENSE?raw";
import tsFsrs from "../node_modules/ts-fsrs/LICENSE?raw";

test("the scheduler's licences are shipped, for the versions that are used", () => {
  for (const [name, licence] of [["ts-fsrs", tsFsrs], ["@open-spaced-repetition/srs-kit", srsKit]] as const) {
    expect(licence.length).toBeGreaterThan(500);
    expect(ours).toContain(licence.trim());
    expect(ours).toContain(`${name} ${lockfile.packages[`node_modules/${name}`].version}`);
  }
});
