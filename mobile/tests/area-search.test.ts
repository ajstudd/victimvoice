import assert from "node:assert/strict";
import test from "node:test";
import { searchAreas } from "../../shared/area-search.ts";

test("area search matches place and parent, ignoring order, case and Latin accents", () => {
  const options = [
    { id: "1", name: "Sambálpur", detail: "India / Odisha" },
    { id: "2", name: "Sambalpur", detail: "India / Other area" },
    { id: "3", name: "भोपाल", detail: "India / Madhya Pradesh" },
  ];
  assert.deepEqual(searchAreas(options, " ODISHA  sambal ").map((area) => area.id), ["1"]);
  assert.deepEqual(searchAreas(options, "भोपाल").map((area) => area.id), ["3"]);
  assert.deepEqual(searchAreas(options, "   "), options);
  assert.deepEqual(searchAreas(options, "outside"), []);
});
