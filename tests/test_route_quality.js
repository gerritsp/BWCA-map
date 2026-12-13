const assert = require("node:assert/strict");
const fs = require("node:fs");
const turf = require("@turf/turf");
const Graph = require("../maps/bwca_graph_map_engine");

const read = file => JSON.parse(fs.readFileSync("maps/" + file, "utf8"));
const layer = name => read("bwca_graph_map_" + name + ".json");
const lakes = turf.featureCollection(layer("lakes").shards.flatMap(file => read(file).features));
const rivers = layer("rivers"), fires = layer("fires"), graph = layer("paddle_edges");
const engine = Graph.createGraphEngine(turf, lakes, rivers, fires);
Graph.loadPrecomputed(engine, graph);

// Deterministic clicks spread across the entire lake, including bays.
function points(name) {
    const lake = lakes.features.find(l => l.properties.name === name);
    const [x, y, X, Y] = turf.bbox(lake);
    let seed = 417;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const result = [];
    for (let i = 0; i < 10000 && result.length < 12; i++) {
        const p = [x + random() * (X - x), y + random() * (Y - y)];
        if (turf.booleanPointInPolygon(p, lake)) result.push([lake.properties.unique_guid, p]);
    }
    assert.equal(result.length, 12);
    return result;
}

const fire = points("Fire"), hudson = points("Hudson");
let distance = 0;
for (const a of fire) for (const b of hudson) {
    for (const [role, [id, p]] of [["start", a], ["end", b]]) {
        engine.addNode(role, id, p);
        engine.ensurePaddleAttachment(role);
        engine.wireRiverSnapEdges(role, id, p);
    }
    const route = Graph.shortestPath(engine, "start", "end", {algorithm: "astar", geographicFloor: true});
    assert.deepEqual(route?.path, ["start", "portage:892:a", "portage:892:b", "end"]);
    assert.deepEqual(route.edges.map(edge => edge.kind), ["paddle", "portage", "paddle"]);
    const reverse = Graph.shortestPath(engine, "end", "start", {algorithm: "dijkstra", geographicFloor: true});
    assert(Math.abs(reverse.distance - route.distance) < 1e-6);
    for (const [index, lake] of [[0, a[0]], [2, b[0]]]) {
        const line = route.edges[index].geometry;
        assert.equal(turf.kinks(line).features.length, 0, "self-intersecting paddle");
        line.coordinates.forEach((p, i, path) => {
            if (i) assert(engine.lineStaysInLake(path[i - 1], p, lake));
        });
    }
    distance += route.distance;
    engine.clearRiverSnapEdges();
    engine.removeNode("start");
    engine.removeNode("end");
}
console.log("144 Fire–Hudson pairs via 892 in both directions, mean meters", Math.round(distance / 144));

// A saved shortcut through a narrow island must be rebuilt around the hole.
// The separate eastern pond shares the GUID but has no water connection.
const island = [[0.00499, 0.003], [0.00501, 0.003], [0.00501, 0.007], [0.00499, 0.007], [0.00499, 0.003]];
const testLake = turf.multiPolygon([
    [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]], island],
    [[[0.02, 0], [0.03, 0], [0.03, 0.01], [0.02, 0.01], [0.02, 0]]],
], {unique_guid: "lake"});
const empty = turf.featureCollection([]);
const test = Graph.createGraphEngine(turf, turf.featureCollection([testLake]), empty, empty);
const west = [0.001, 0.005], east = [0.009, 0.005], pond = [0.025, 0.005];
assert(!test.lineStaysInLake(west, east, "lake"));
assert(!test.lineStaysInLake([0.00498, 0.005], [0.00502, 0.005], "lake"));
Graph.loadPrecomputed(test, {
    nodes: [["a", "lake", west], ["b", "lake", east], ["c", "lake", pond]],
    edges: [["a", "b", 890, "paddle"], ["b", "c", 1780, "paddle"]],
});
const around = Graph.shortestPath(test, "a", "b");
assert(around && around.distance > Graph.greatCircleMeters(west, east));
const path = around.edges[0].geometry.coordinates;
assert(path.length >= 4);
for (let i = 1; i < path.length; i++) {
    for (let j = 1; j < 100; j++) {
        const p = path[i].map((v, k) => v + (path[i - 1][k] - v) * j / 100);
        assert(turf.booleanPointInPolygon(p, testLake), "route crosses island");
    }
}
assert.equal(Graph.shortestPath(test, "a", "c"), null);
assert.equal(Graph.shortestPath(test, "c", "b"), null);

// Match the UI's first-containing-polygon selection. The general Jenny
// outline is first in the layer, but only the two bays have landing nodes.
for (const [start, end, bay] of [
    [[-91.12136441488398, 48.094653835937656], [-91.10690238502028, 48.087424994746506], "West"],
    [[-91.10621320052066, 48.08752831917854], [-91.11416328309555, 48.08223905848627], "West"],
    [[-91.10241184518507, 48.08540024256544], [-91.10011296259066, 48.08295800288999], "East"],
]) {
    for (const [role, coord] of [["start", start], ["end", end]]) {
        const lake = lakes.features.find(f => turf.booleanPointInPolygon(coord, f));
        engine.addNode(role, lake.properties.unique_guid, coord);
        engine.ensurePaddleAttachment(role);
        engine.wireRiverSnapEdges(role, lake.properties.unique_guid, coord);
        if (lake.properties.name === "Jenny") {
            const chosen = engine.lakesById.get(engine.nodes.get(role).lakeId);
            assert.equal(chosen.properties.name, `Jenny (${bay} Bay)`);
        }
    }
    assert(Graph.shortestPath(engine, "start", "end", {algorithm: "astar", geographicFloor: true}));
    engine.clearRiverSnapEdges();
    engine.removeNode("start");
    engine.removeNode("end");
}
console.log("Island, disjoint water and three overlapping Jenny Bay click regressions passed.");
