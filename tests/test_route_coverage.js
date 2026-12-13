const assert = require("node:assert/strict");
const fs = require("node:fs");
const turf = require("@turf/turf");
const Graph = require("../Templates/graph_engine");

const read = name => JSON.parse(fs.readFileSync(`maps/bwca_graph_map_${name}.json`, "utf8"));
const empty = {type: "FeatureCollection", features: []};
const lakes = turf.featureCollection(read("lakes").shards.flatMap(file =>
    JSON.parse(fs.readFileSync("maps/" + file, "utf8")).features));
const engine = Graph.createGraphEngine(turf, lakes, read("rivers"), empty);
const graph = read("paddle_edges");
Graph.loadPrecomputed(engine, graph, read("portages"));
const options = {algorithm: "astar", geographicFloor: true};
// Find a nearby destination reached by traveling on actual mapped water.
function routeToWater(start, allowEstimatedApproaches = false) {
    const queue = [start];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
        for (const edge of engine.adjacency.get(queue[i]) || []) {
            if (!allowEstimatedApproaches && edge.kind === "approach" &&
                (queue[i].includes(":estimate") || edge.to.includes(":estimate"))) continue;
            if ((edge.kind === "paddle" || edge.kind === "river") && edge.weight > 1 && edge.to !== start) {
                const route = Graph.shortestPath(engine, start, edge.to, {...options, allowEstimatedApproaches});
                if (route && route.edges.some(e => ["paddle", "river"].includes(e.kind) && e.weight > 1)) return route;
            }
            if (!seen.has(edge.to)) {
                queue.push(edge.to);
                seen.add(edge.to);
            }
        }
    }
    return null;
}

const estimated = new Set();
const missing = [], needsEstimate = [];
const portages = read("portages").features;
assert.equal(portages.length, 905);
for (const feature of portages) {
    const number = feature.properties.portage_number;
    const coords = feature.geometry.coordinates;
    for (const [i, side] of [[0, "a"], [coords.length - 1, "b"]]) {
        const landing = `portage:${number}:${side}`;
        const opposite = `portage:${number}:${side === "a" ? "b" : "a"}`;
        assert(engine.attachPortageLanding("click", feature, coords[i]), `missing ${landing}`);
        assert.equal(engine.adjacency.get("click")[0].to, landing, `click on ${landing}`);
        assert(Graph.shortestPath(engine, "click", opposite, options), `carry ${landing}`);
        if (!routeToWater("click")) {
            estimated.add(number);
            assert.equal(feature.properties.routing_status, "review");
            assert(routeToWater("click", true), `no onward route from ${landing}`);
        }
        engine.removeNode("click");

        // With the carry removed, the opposite landing cannot mask a dead end.
        const edges = engine.adjacency.get(landing);
        const carry = edges.find(e => e.kind === "portage" && e.to === opposite);
        assert(carry);
        edges.splice(edges.indexOf(carry), 1);
        if (!routeToWater(landing)) {
            assert.equal(feature.properties.routing_status, "review", landing);
            if (routeToWater(landing, true)) needsEstimate.push(landing);
            else missing.push(landing);
        }
        engine.adjacency.get(landing).push(carry);
    }

}

const entries = read("entry_points").features;
assert.equal(entries.length, 71);
for (const feature of entries) {
    const p = feature.properties;
    assert.notEqual(p.routing_status, "review", feature.id);
    const preferred = p.attachments.filter(a => a.confidence !== "review");
    const choices = preferred.length ? preferred : p.attachments;
    engine.addNode("entry-click", null, feature.geometry.coordinates);
    for (const a of choices) {
        assert(engine.nodes.has(a.node_id), `missing attachment for ${feature.id}`);
        engine.addEdge("entry-click", a.node_id, a.connector_distance_m, a.edge_kind || "approach",
            a.connector_geometry || turf.lineString([feature.geometry.coordinates, a.route_coordinates]).geometry);
    }
    assert(routeToWater("entry-click"), `entry ${feature.id} has no onward route`);
    engine.removeNode("entry-click");
}
console.log("Still missing independent water access", missing.length, missing);
console.log("Estimate to reach water", needsEstimate);
// Pin the specific gaps so fixing one cannot hide a regression elsewhere.
const knownGaps = new Set([
    "5:b", "62:a", "110:b", "120:b", "123:b", "164:a", "171:a", "261:a",
    "262:b", "276:a", "348:b", "385:b", "455:b", "463:a", "479:b", "578:a",
    "605:b", "612:a", "643:b", "676:a", "679:a", "680:b", "697:a", "701:b",
    "705:b", "710:a", "716:a", "717:b", "721:b", "722:b", "726:b", "727:a",
    "728:b", "740:b", "743:a", "793:b", "813:b", "814:b", "819:b", "821:b",
    "838:b", "860:a", "866:a", "869:b", "870:a", "887:a", "888:a", "889:a",
    "899:a", "906:b",
]);
for (const id of missing) assert(knownGaps.has(id.slice("portage:".length)), id);
assert.deepEqual(needsEstimate.map(id => id.slice(8)), ["123:a", "385:a", "676:b", "814:a", "819:a", "887:b", "888:b"]);
for (const id of ["portage:879:a", "portage:879:b", "portage:602:b", "portage:607:a"]) {
    assert(!missing.includes(id) && !needsEstimate.includes(id), id);
}
assert.deepEqual([...estimated].sort((a, b) => a - b), [123, 385, 676, 814, 819, 887, 888]);
console.log(`Tested ${portages.length * 2} landing sides with their own carry removed. All ${entries.length} entries route onward with default settings.`);
