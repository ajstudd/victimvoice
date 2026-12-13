import assert from "node:assert/strict";
import test from "node:test";
import { createSos } from "../src/lib/create-sos.ts";
import { originalSmsHandedOff, prepareSosClosure, recordSosClosure } from "../src/lib/sos-closure.ts";
import { sosResolutionText } from "../../shared/sos.ts";
import { responderPushPayload } from "../../shared/twilio.ts";
import type { Vault } from "../src/state/AppState.tsx";

const id = "10000000-0000-0000-0000-000000000001";
const contact = { id: "20000000-0000-0000-0000-000000000001", name: "Trusted person", phone: "+12025550111" };
const nextId = "30000000-0000-0000-0000-000000000001";
const create = () => createSos({
  alias: "Example person", callback: "", region: "bhopal", relay: true, volunteers: false, police: false,
}, [contact], null, () => id, 5000);

test("a closure waits for cloud sync only if creation could have reached the server", () => {
  assert.equal(prepareSosClosure(create(), "resolved", true, 6000, () => nextId).server, "device");
  const started = { ...create(), cloudRequested: true };
  const closure = prepareSosClosure(started, "resolved", true, 6000, () => nextId);
  assert.equal(closure.server, "pending");
  assert.equal(closure.mayUseRelay, true);
  assert.equal(closure.contacts[0].attemptId, nextId);
  assert.equal(closure.contacts[0].originalAttemptId, id);
  assert.equal(prepareSosClosure(started, "cancelled", true, 6000, () => nextId).contacts.length, 0);
});

test("a queued offline closure is kept when the next SOS is resolved", () => {
  const vault = {
    contacts: [], notes: [], plan: { safePlace: "", steps: "" }, locked: false, savedGuides: [],
    sos: { ...create(), cloudCreated: true },
  } as Vault;
  const closed = recordSosClosure(vault, id, "resolved", true, 6000, () => nextId);
  const newer = { ...closed, sos: { ...create(), id: nextId, cloudCreated: true } };
  const closedAgain = recordSosClosure(newer, nextId, "resolved", true, 7000, () => id);
  assert.deepEqual(closedAgain.sosClosures?.map(({ id }) => id), [id, nextId]);
  assert.equal(recordSosClosure(closedAgain, nextId, "cancelled", true, 7100, () => id), closedAgain);
});

test("follow-ups only target original handoffs and omit private details", () => {
  assert.equal(originalSmsHandedOff("unavailable"), false);
  assert.equal(originalSmsHandedOff("unknown"), false);
  assert.equal(originalSmsHandedOff("unknown", 1), true);
  assert.equal(originalSmsHandedOff("sent"), true);
  assert.equal(sosResolutionText(id, "Example\nperson"),
    "Victim Voice update: The safety request for Example person was marked resolved. Ref 10000000.");
  const push = responderPushPayload("device", id, true);
  assert.match(push.body, /was resolved/);
  assert.equal(push.data, undefined);
});
