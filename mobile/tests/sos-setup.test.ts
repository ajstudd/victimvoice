import assert from "node:assert/strict";
import { test } from "node:test";
import { availableSosDelivery } from "../src/lib/create-sos.ts";

const ready = { supported: true, permission: true, defaultSim: true };
const denied = { ...ready, permission: false };
const missingSim = { ...ready, defaultSim: false };

test("direct SOS texts work with SIM permission and a default SIM with or without cloud access", () => {
  assert.equal(availableSosDelivery(ready, false, false, false), "sim");
  assert.equal(availableSosDelivery(ready, true, true, true), "sim");
});

test("when SIM is unavailable, Backup SMS requires opt-in, sign-in and an available service", () => {
  for (const sim of [null, denied, missingSim, { ...ready, supported: false }]) {
    assert.equal(availableSosDelivery(sim, true, true, true), "backup");
    assert.equal(availableSosDelivery(sim, false, true, true), null);
    assert.equal(availableSosDelivery(sim, true, false, true), null);
    assert.equal(availableSosDelivery(sim, true, true, false), null);
  }
});
