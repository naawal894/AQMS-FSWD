import assert from "node:assert/strict";
import test from "node:test";
import {groupCityPoints} from "../frontend/src/analytics/map-groups.ts";

const cities = [{id: 1, x: 12, y: 0}, {id: 2, x: 24, y: 0}, {id: 3, x: 40, y: 0}];
test("large catalogues retain every location exactly once", () => {
  const points = Array.from({length: 1000}, (_, id) => ({id, x:id % 50, y:Math.floor(id / 50)}));
  const groups = groupCityPoints(points);
  assert.deepEqual(groups.flatMap(group => group.ids).sort((a,b)=>a-b), points.map(p=>p.id));
  assert.equal(groupCityPoints(points, 0).length, points.length);
});
test("zoom splits nearby cities without dropping or duplicating IDs", () => {
  const at = scale => groupCityPoints(cities.map(p => ({...p, x:p.x * scale}))).map(g => g.ids);
  assert.deepEqual(at(1), [[1,2,3]]);
  assert.deepEqual(at(3), [[1,2],[3]]);
  assert.deepEqual(at(5), [[1],[2],[3]]);
  assert.deepEqual(at(1), [[1,2,3]]);
});
test("order and panning do not change groups, including near grid edges", () => {
  const moved = cities.toReversed().map(p => ({...p, x:p.x + 42, y: 33}));
  const [group] = groupCityPoints(moved);
  assert.deepEqual(group.ids,[1,2,3]);
  assert.equal(group.y,33);
  assert.ok(Math.abs(group.x - (42+76/3)) < 1e-6);
  assert.deepEqual(groupCityPoints([]),[]);
  assert.deepEqual(groupCityPoints(moved,0).map(g=>g.ids),[[1],[2],[3]]);
});
