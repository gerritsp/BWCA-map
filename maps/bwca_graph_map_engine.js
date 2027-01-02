// Shared routing-graph construction logic - see docs/graph_map_design.md for
// the full build-time/runtime split. Portage and approach edges carry a
// `crossesBurn` flag; open-water paddle and river edges do not. Fixed land
// edges are checked at build time, while the few click-time approach edges are
// checked in the browser.
//
// IDENTITY NOTE: lakes are keyed by `unique_guid`, not `fw_id` - see the
// rest of this file's history. fw_id collides across real lakes and is
// unsafe as a lookup key.
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.GraphEngine = factory();
    }
})(typeof self !== "undefined" ? self : this, function () {

    const ROD_TO_METERS = 5.0292;
    const LAKE_MATCH_BUFFER_METERS = 25;
    // Coordinates in the site data are rounded to six decimal places.
    const LANDING_ROUNDING_METERS = 0.15;
    const MAX_LAKE_VERTICES = 24;
    const SIMPLIFY_TOLERANCE_DEG = 0.00015;
    const EARTH_RADIUS_METERS = 6371008.8;
    const HEURISTIC_EDGE_EPSILON_METERS = 0.001;
    const SPEED_METERS_PER_MINUTE = Object.freeze({
        paddle: 75,
        river: 75,
        approach: 60,
        portage: 50,
    });
    const DEFAULT_PORTAGE_OVERHEAD_MINUTES = 5;
    const DEFAULT_BURN_PENALTY = 3;

    function greatCircleMeters(coordA, coordB) {
        if (!Array.isArray(coordA) || !Array.isArray(coordB)) return Infinity;
        const toRadians = value => value * Math.PI / 180;
        const lonA = toRadians(coordA[0]), latA = toRadians(coordA[1]);
        const lonB = toRadians(coordB[0]), latB = toRadians(coordB[1]);
        const deltaLat = latB - latA, deltaLon = lonB - lonA;
        const a = Math.sin(deltaLat / 2) ** 2 +
            Math.cos(latA) * Math.cos(latB) * Math.sin(deltaLon / 2) ** 2;
        return EARTH_RADIUS_METERS * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    function sphereVector(coord) {
        const lon = coord[0] * Math.PI / 180;
        const lat = coord[1] * Math.PI / 180;
        const cosLat = Math.cos(lat);
        return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
    }

    function chordLowerBoundMeters(vectorA, vectorB) {
        // A 3-D chord never exceeds its spherical arc, so this remains an
        // admissible lower bound without doing per-node spherical trigonometry.
        return EARTH_RADIUS_METERS * Math.hypot(
            vectorA[0] - vectorB[0],
            vectorA[1] - vectorB[1],
            vectorA[2] - vectorB[2]
        );
    }

    class MinPriorityQueue {
        constructor() {
            this.items = [];
            this.sequence = 0;
        }
        get length() { return this.items.length; }
        push(priority, cost, node) {
            const item = { priority, cost, node, sequence: this.sequence++ };
            this.items.push(item);
            let index = this.items.length - 1;
            while (index > 0) {
                const parent = Math.floor((index - 1) / 2);
                if (!this.less(item, this.items[parent])) break;
                this.items[index] = this.items[parent];
                index = parent;
            }
            this.items[index] = item;
        }
        pop() {
            if (!this.items.length) return null;
            const first = this.items[0];
            const last = this.items.pop();
            if (this.items.length) {
                let index = 0;
                while (true) {
                    const left = index * 2 + 1, right = left + 1;
                    if (left >= this.items.length) break;
                    let child = left;
                    if (right < this.items.length && this.less(this.items[right], this.items[left])) child = right;
                    if (!this.less(this.items[child], last)) break;
                    this.items[index] = this.items[child];
                    index = child;
                }
                this.items[index] = last;
            }
            return first;
        }
        less(a, b) {
            return a.priority < b.priority ||
                (a.priority === b.priority && a.sequence < b.sequence);
        }
    }

    function shortestPath(engine, startNode, endNode, options = {}) {
        // Try the established network first so an unverified creek cannot
        // silently replace a mapped carry. "include" compares both at once.
        if (engine.hasStreams() && (options.streamMode ?? "auto") === "auto") {
            return shortestPath(engine, startNode, endNode, {...options, streamMode: "off"}) ||
                shortestPath(engine, startNode, endNode, {...options, streamMode: "include"});
        }
        // Validate saved lake geometry lazily. Every retry permanently resolves
        // at least one previously unchecked edge in both directions.
        for (;;) {
            const route = search(engine, startNode, endNode, options);
            if (!route || !engine.checkPaddles || !engine.checkPaddles(route)) return route;
        }
    }

    function search(engine, startNode, endNode, options) {
        const algorithm = options.algorithm || "dijkstra";
        if (!new Set(["dijkstra", "astar"]).has(algorithm)) {
            throw new Error(`Unknown routing algorithm: ${algorithm}`);
        }
        if (!engine.nodes.has(startNode) || !engine.nodes.has(endNode)) return null;

        const avoidBurnAreas = Boolean(options.avoidBurnAreas);
        const geographicFloor = Boolean(options.geographicFloor);
        const speeds = { ...SPEED_METERS_PER_MINUTE, ...(options.speeds || {}) };
        const fastestSpeed = Math.max(...Object.values(speeds));
        const carries = options.carries ?? 1;
        const portageOverhead = options.portageOverheadMin ?? DEFAULT_PORTAGE_OVERHEAD_MINUTES;
        const burnPenalty = options.burnPenalty ?? DEFAULT_BURN_PENALTY;
        const goalNode = engine.nodes.get(endNode);
        const goalVector = goalNode.vector || sphereVector(goalNode.coord);
        const heuristic = nodeId => {
            if (algorithm !== "astar") return 0;
            const node = engine.nodes.get(nodeId);
            const vector = node.vector || sphereVector(node.coord);
            return chordLowerBoundMeters(vector, goalVector) / fastestSpeed;
        };

        const cost = new Map([[startNode, 0]]);
        const trueDistance = new Map([[startNode, 0]]);
        const previous = new Map();
        const queue = new MinPriorityQueue();
        queue.push(heuristic(startNode), 0, startNode);
        let expanded = 0;

        while (queue.length) {
            const current = queue.pop();
            if (current.cost !== cost.get(current.node)) continue;
            expanded++;
            if (current.node === endNode) break;

            for (const edge of engine.adjacency.get(current.node) || []) {
                if (options.streamMode === "off" && (edge.perennial || engine.streamNodes.has(edge.to))) continue;
                if (!options.allowEstimatedApproaches && edge.kind === "approach" &&
                    (current.node.includes(":estimate") || edge.to.includes(":estimate"))) continue;
                const routeDistance = geographicFloor
                    ? Math.max(edge.weight, edge.directDistance || 0) : edge.weight;
                const speed = speeds[edge.kind] || speeds.paddle;
                let edgeCost = routeDistance / speed;
                if (edge.kind === "approach" && edge.geometry?.carryContinuation) {
                    edgeCost = routeDistance * carries / speeds.portage;
                }
                if (edge.kind === "portage") {
                    edgeCost = edgeCost * carries + portageOverhead;
                }
                if (avoidBurnAreas && edge.crossesBurn) edgeCost *= burnPenalty;
                if (!Number.isFinite(edgeCost) || edgeCost < 0) continue;
                const alternate = current.cost + edgeCost;
                if (alternate < (cost.get(edge.to) ?? Infinity)) {
                    cost.set(edge.to, alternate);
                    trueDistance.set(edge.to, trueDistance.get(current.node) + routeDistance);
                    previous.set(edge.to, { node: current.node, edge, routeDistance });
                    queue.push(alternate + heuristic(edge.to), alternate, edge.to);
                }
            }
        }

        if (!cost.has(endNode)) return null;
        const path = [endNode], edges = [];
        let current = endNode;
        while (current !== startNode) {
            const step = previous.get(current);
            if (!step) return null;
            edges.push({ ...step.edge, routeDistance: step.routeDistance });
            current = step.node;
            path.push(current);
        }
        path.reverse();
        edges.reverse();
        return {
            algorithm,
            cost: cost.get(endNode),
            estimatedMinutes: cost.get(endNode),
            distance: trueDistance.get(endNode),
            expanded,
            path,
            edges,
        };
    }

    function createGraphEngine(turf, lakes, rivers, fires, options = {}) {
        const lakesById = new Map(lakes.features.map((f) => [f.properties.unique_guid, f]));
        const nodes = new Map();
        const adjacency = new Map();
        const accessPointsByLake = new Map();
        const buildMode = Boolean(options.buildMode);
        let safeHeuristicScale = 1;

        const simplifiedLakeCache = new Map();
        function simplifiedLake(lakeId) {
            if (!simplifiedLakeCache.has(lakeId)) {
                const feature = lakesById.get(lakeId);
                let simplified = null;
                if (feature) {
                    try {
                        simplified = turf.simplify(feature, { tolerance: SIMPLIFY_TOLERANCE_DEG, highQuality: false });
                    } catch {
                        simplified = feature;
                    }
                }
                simplifiedLakeCache.set(lakeId, simplified);
            }
            return simplifiedLakeCache.get(lakeId);
        }

        const preparedLakeCache = new Map();
        function preparedLake(lakeId) {
            if (!preparedLakeCache.has(lakeId)) {
                const simplified = simplifiedLake(lakeId);
                if (!simplified) {
                    preparedLakeCache.set(lakeId, null);
                } else {
                    const polygon = turf.buffer(simplified, LAKE_MATCH_BUFFER_METERS / 1000, { units: "kilometers" });
                    preparedLakeCache.set(lakeId, { polygon });
                }
            }
            return preparedLakeCache.get(lakeId);
        }

        function nearestShore(lake, coord) {
            let distance = Infinity, point;
            const scale = Math.cos(coord[1] * Math.PI / 180);
            for (const [a, b] of boundary(lake)) {
                const dx = (b[0] - a[0]) * scale, dy = b[1] - a[1];
                const t = Math.max(0, Math.min(1, ((coord[0] - a[0]) * scale * dx +
                    (coord[1] - a[1]) * dy) / (dx * dx + dy * dy)));
                const candidate = [a[0] + t * (b[0] - a[0]), a[1] + t * dy];
                const d = ((coord[0] - candidate[0]) * scale) ** 2 + (coord[1] - candidate[1]) ** 2;
                if (d < distance) {
                    distance = d;
                    point = candidate;
                }
            }
            return {point, distance: greatCircleMeters(coord, point)};
        }

        // Split a straight map segment at every shoreline intersection, including
        // island rings and collinear vertices. Each open interval is entirely
        // water or entirely land. The buffered lake is only for river discovery.
        const boundaries = new WeakMap();
        function boundary(lake) {
            if (!boundaries.has(lake)) {
                const sides = [];
                const geometry = lake.geometry;
                const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates.flat();
                for (const ring of rings) {
                    for (let i = 1; i < ring.length; i++) sides.push([ring[i - 1], ring[i]]);
                }
                boundaries.set(lake, sides);
            }
            return boundaries.get(lake);
        }

        function lineStaysInLake(a, b, lakeId) {
            return waterSegment(a, b, lakesById.get(lakeId));
        }

        function waterSegment(a, b, lake) {
            if (!lake) return false;
            const dx = b[0] - a[0], dy = b[1] - a[1];
            if (!dx && !dy) return turf.booleanPointInPolygon(a, lake);
            const cuts = [0, 1];
            const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]);
            const minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
            for (const [p, q] of boundary(lake)) {
                if (Math.max(p[0], q[0]) < minX || Math.min(p[0], q[0]) > maxX ||
                    Math.max(p[1], q[1]) < minY || Math.min(p[1], q[1]) > maxY) continue;
                const ex = q[0] - p[0], ey = q[1] - p[1];
                const x = p[0] - a[0], y = p[1] - a[1];
                // Include partial sides. A projected landing can be between
                // vertices, and its midpoint may round just outside the ring.
                const epsilon = 1e-12;
                if (minX >= Math.min(p[0], q[0]) - epsilon && maxX <= Math.max(p[0], q[0]) + epsilon &&
                    minY >= Math.min(p[1], q[1]) - epsilon && maxY <= Math.max(p[1], q[1]) + epsilon &&
                    Math.max(Math.abs(x * ey - y * ex), Math.abs((x - dx) * ey - (y - dy) * ex)) <=
                        epsilon * (Math.abs(ex) + Math.abs(ey))) return true;
                const det = dx * ey - dy * ex;
                if (!det) {
                    if (x * dy === y * dx) {
                        for (const v of [p, q]) {
                            const t = dx ? (v[0] - a[0]) / dx : (v[1] - a[1]) / dy;
                            if (t > 0 && t < 1) cuts.push(t);
                        }
                    }
                    continue;
                }
                const t = (x * ey - y * ex) / det, u = (x * dy - y * dx) / det;
                if (t > 0 && t < 1 && u >= -1e-10 && u <= 1 + 1e-10) cuts.push(t);
            }
            cuts.sort((x, y) => x - y);
            const length = greatCircleMeters(a, b);
            for (let i = 1; i < cuts.length; i++) {
                const lo = cuts[i - 1], hi = cuts[i];
                if (hi - lo < 1e-10) continue;
                const t = (lo + hi) / 2;
                if (turf.booleanPointInPolygon([a[0] + t * dx, a[1] + t * dy], lake)) continue;
                // Allow rounding only at a wet/dry transition at an endpoint.
                if (cuts.length > 2 && ((lo === 0 && hi * length <= LANDING_ROUNDING_METERS) ||
                    (hi === 1 && (1 - lo) * length <= LANDING_ROUNDING_METERS))) continue;
                return false;
            }
            return true;
        }

        const vertexGraphBuilt = new Set();

        function lakeBoundaryPoints(lakeId) {
            const simplified = simplifiedLake(lakeId);
            if (!simplified) return [];
            const rings = simplified.geometry.type === "Polygon"
                ? simplified.geometry.coordinates
                : simplified.geometry.coordinates.flat();
            let points = rings.flatMap((ring) => ring.slice(0, -1));
            if (points.length > MAX_LAKE_VERTICES) {
                const step = Math.ceil(points.length / MAX_LAKE_VERTICES);
                points = points.filter((_, i) => i % step === 0);
            }
            return points;
        }

        function buildLakeVertexGraph(lakeId) {
            if (vertexGraphBuilt.has(lakeId)) return;
            vertexGraphBuilt.add(lakeId);
            lakeBoundaryPoints(lakeId).forEach((coord, i) => {
                addNode(`vertex:${lakeId}:${i}`, lakeId, coord);
            });
        }

        function wirePaddleEdges(nodeId, lakeId, coord) {
            if (!lakesById.get(lakeId)) return;
            const accessPoints = accessPointsByLake.get(lakeId) || [];
            for (const otherId of accessPoints) {
                if (otherId === nodeId) continue;
                const otherCoord = nodes.get(otherId).coord;
                if (lineStaysInLake(coord, otherCoord, lakeId)) {
                    const distance = turf.distance(coord, otherCoord, { units: "meters" });
                    addEdge(nodeId, otherId, distance, "paddle", turf.lineString([coord, otherCoord]).geometry);
                }
            }
        }

        // Some lake outlines overlap separately mapped bays. If the first
        // feature has no fixed routing nodes, prefer an overlapping feature
        // with real access. Never join lake IDs based on names or proximity.
        function clickLake(lakeId, coord) {
            const hasAccess = id => (accessPointsByLake.get(id) || []).some(n =>
                fixedLakeNodes.has(n) && !streamNodes.has(n));
            if (!lakeId || hasAccess(lakeId)) return lakeId;
            for (const [id, lake] of lakesById) {
                if (hasAccess(id) && turf.booleanPointInPolygon(coord, lake)) return id;
            }
            return lakeId;
        }

        function addNode(nodeId, lakeId, coord) {
            if (nodes.has(nodeId)) return;
            if (nodeId === "start" || nodeId === "end") lakeId = clickLake(lakeId, coord);
            nodes.set(nodeId, { lakeId, coord, vector: sphereVector(coord) });
            adjacency.set(nodeId, []);
            if (!buildMode) wirePaddleEdges(nodeId, lakeId, coord);
            if (!accessPointsByLake.has(lakeId)) accessPointsByLake.set(lakeId, []);
            accessPointsByLake.get(lakeId).push(nodeId);
        }

        // Triangulate only the polygon part that was clicked. Shared triangle sides
        // are portals through open water; holes and separate parts have no portals.
        const lakeMeshes = new Map();
        const fixedLakeNodes = new Set();
        function navigationMesh(key, polygon) {
            if (lakeMeshes.has(key)) return lakeMeshes.get(key);
            const triangles = turf.tesselate(polygon).features;
            const neighbors = triangles.map(() => []);
            const owners = new Map();
            triangles.forEach((triangle, index) => {
                const ring = triangle.geometry.coordinates[0];
                for (let i = 0; i < 3; i++) {
                    const a = ring[i], b = ring[i + 1];
                    const side = [a.join(","), b.join(",")].sort().join("|");
                    if (!owners.has(side)) {
                        owners.set(side, index);
                        continue;
                    }
                    const other = owners.get(side);
                    const c = ring[(i + 2) % 3];
                    const [left, right] = turn(a, b, c) > 0 ? [b, a] : [a, b];
                    neighbors[index].push({other, portal: [left, right]});
                    neighbors[other].push({other: index, portal: [right, left]});
                }
            });
            const centers = triangles.map(t => turf.centroid(t).geometry.coordinates);
            for (const [i, links] of neighbors.entries()) {
                for (const link of links) link.distance = greatCircleMeters(centers[i], centers[link.other]);
            }
            const mesh = {triangles, neighbors, locations: new Map()};
            // Long trips can touch dozens of large lakes. Bound browser memory.
            if (lakeMeshes.size >= 12) lakeMeshes.delete(lakeMeshes.keys().next().value);
            lakeMeshes.set(key, mesh);
            return mesh;
        }

        function turn(a, b, c) {
            return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        }

        // Pull a taut path through the ordered triangle portals. Emit a corner
        // only when the opposite side closes the visible wedge.
        function funnel(start, portals, end) {
            const path = [start];
            let apex = start, left = start, right = start, li = 0, ri = 0;
            const same = (a, b) => a[0] === b[0] && a[1] === b[1];
            portals.push([end, end]);
            for (let i = 0; i < portals.length; i++) {
                const [l, r] = portals[i];
                if (turn(apex, right, r) >= 0) {
                    if (same(apex, right) || turn(apex, left, r) < 0) {
                        right = r;
                        ri = i;
                    } else {
                        if (!same(apex, left)) path.push(left);
                        apex = right = left;
                        i = ri = li;
                        continue;
                    }
                }
                if (turn(apex, left, l) <= 0) {
                    if (same(apex, left) || turn(apex, right, l) > 0) {
                        left = l;
                        li = i;
                    } else {
                        if (!same(apex, right)) path.push(right);
                        apex = left = right;
                        i = li = ri;
                    }
                }
            }
            if (!same(apex, end) || path.length === 1) path.push(end);
            return path;
        }

        // A rounded landing may lie just outside the last triangle. Locate it
        // on its own polygon part only, without changing the stored GUID or pin.
        function locate(mesh, coord) {
            const key = coord.join(",");
            if (mesh.locations.has(key)) return mesh.locations.get(key);
            let index = mesh.triangles.findIndex(t => turf.booleanPointInPolygon(coord, t));
            if (index < 0) {
                let best = LANDING_ROUNDING_METERS;
                mesh.triangles.forEach((triangle, i) => {
                    const ring = triangle.geometry.coordinates[0];
                    for (let j = 0; j < 3; j++) {
                        const a = ring[j], b = ring[j + 1];
                        const dx = b[0] - a[0], dy = b[1] - a[1];
                        const t = Math.max(0, Math.min(1, ((coord[0] - a[0]) * dx +
                            (coord[1] - a[1]) * dy) / (dx * dx + dy * dy)));
                        const distance = greatCircleMeters(coord, [a[0] + t * dx, a[1] + t * dy]);
                        if (distance <= best) {
                            best = distance;
                            index = i;
                        }
                    }
                });
            }
            mesh.locations.set(key, index);
            return index;
        }

        function attachThroughLake(nodeId, node, targets) {
            const geometry = lakesById.get(node.lakeId).geometry;
            const parts = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
            let mesh, source;
            for (let i = 0; i < parts.length; i++) {
                mesh = navigationMesh(node.lakeId + ":" + i, turf.polygon(parts[i]));
                source = locate(mesh, node.coord);
                if (source >= 0) break;
            }
            if (source == null || source < 0) return;

            // Triangle counts bias routes toward sparsely mapped shorelines.
            // Compare the physical distances around islands instead.
            const previous = new Map([[source, null]]);
            const distances = new Map([[source, 0]]);
            const queue = new MinPriorityQueue();
            queue.push(0, 0, source);
            while (queue.length) {
                const {node: here, cost} = queue.pop();
                if (cost !== distances.get(here)) continue;
                for (const {other, portal, distance} of mesh.neighbors[here]) {
                    const next = cost + distance;
                    if (next >= (distances.get(other) ?? Infinity)) continue;
                    previous.set(other, {here, portal});
                    distances.set(other, next);
                    queue.push(next, next, other);
                }
            }
            // Let the route search choose the exit. The closest landing can
            // require doubling back across this lake to reach the next one.
            for (const id of targets) {
                const coord = nodes.get(id).coord;
                const dest = locate(mesh, coord);
                if (!previous.has(dest)) continue;
                const portals = [];
                for (let at = dest; at !== source;) {
                    const {here, portal} = previous.get(at);
                    portals.push(portal);
                    at = here;
                }
                portals.reverse();
                const path = funnel(node.coord, portals, coord);
                if (!path.every((p, i) => !i || lineStaysInLake(path[i - 1], p, node.lakeId))) continue;
                const line = turf.lineString(path);
                if (path.length >= 4 && turf.kinks(line).features.length) continue;
                checkedPaddles.add(line.geometry);
                addEdge(nodeId, id, turf.length(line, {units: "meters"}), "paddle", line.geometry);
            }
        }

        const checkedPaddles = new WeakSet();
        function checkPaddles(route) {
            let changed = false;
            for (const [i, edge] of route.edges.entries()) {
                if (edge.kind !== "paddle" || checkedPaddles.has(edge.geometry)) continue;
                const a = route.path[i], b = edge.to, node = nodes.get(a);
                let lake = lakesById.get(node.lakeId);
                const other = nodes.get(b).lakeId;
                if (!lake || !lakesById.has(other)) continue;
                // A mapped channel can span two adjoining lake GUIDs.
                if (other !== node.lakeId) {
                    lake = turf.multiPolygon([lake, lakesById.get(other)].flatMap(({geometry: g}) =>
                        g.type === "Polygon" ? [g.coordinates] : g.coordinates));
                }
                checkedPaddles.add(edge.geometry);
                const path = edge.geometry.coordinates;
                if (path.every((p, j) => !j || waterSegment(path[j - 1], p, lake)) &&
                    (path.length < 4 || !turf.kinks(edge.geometry).features.length)) continue;
                for (const id of [a, b]) {
                    adjacency.set(id, adjacency.get(id).filter(e => e.geometry !== edge.geometry));
                }
                if (other === node.lakeId) attachThroughLake(a, node, [b]);
                changed = true;
            }
            return changed;
        }

        function ensurePaddleAttachment(nodeId) {
            const node = nodes.get(nodeId);
            if (!node || !node.lakeId || !lakesById.has(node.lakeId)) return;
            const edges = adjacency.get(nodeId) || [];
            const linked = new Set(edges.map(edge => edge.to));
            const targets = (accessPointsByLake.get(node.lakeId) || []).filter(id =>
                id !== nodeId && !linked.has(id) && (fixedLakeNodes.has(id) || id === "start" || id === "end"));
            if (targets.length) attachThroughLake(nodeId, node, targets);
            if (!edges.length) buildLakeVertexGraph(node.lakeId);
        }

        function attachPortageLanding(role, feature, clickCoord) {
            const point = turf.nearestPointOnLine(feature, clickCoord, {units: "meters"});
            const length = turf.length(feature, {units: "meters"});
            const side = point.properties.totalDistance <= length / 2 ? "a" : "b";
            const id = `portage:${feature.properties.portage_number}:${side}`;
            const landing = nodes.get(id);
            if (!landing) return null;
            addNode(role, null, landing.coord);
            addEdge(role, id, 0, "approach",
                turf.lineString([landing.coord, landing.coord]).geometry, false);
            return landing.coord;
        }

        function removeNode(nodeId) {
            if (!nodes.has(nodeId)) return;
            const node = nodes.get(nodeId);
            liveStops.delete(nodeId);
            for (const edge of adjacency.get(nodeId)) {
                const neighborEdges = adjacency.get(edge.to);
                const idx = neighborEdges.findIndex((e) => e.to === nodeId);
                if (idx !== -1) neighborEdges.splice(idx, 1);
            }
            adjacency.delete(nodeId);
            nodes.delete(nodeId);
            const lakePoints = accessPointsByLake.get(node.lakeId);
            if (lakePoints) {
                const idx = lakePoints.indexOf(nodeId);
                if (idx !== -1) lakePoints.splice(idx, 1);
            }
        }

        // ---- Burn-area awareness ----
        const burnFeatures = fires && fires.features ? fires.features : [];
        const burnBBoxes = burnFeatures.map((burn) => turf.bbox(burn));

        function edgeCrossesBurn(geometry, kind) {
            if (kind !== "portage" && kind !== "approach") return false;
            if (burnFeatures.length === 0) return false;
            let line;
            try {
                line = turf.feature(geometry);
            } catch {
                return false;
            }
            const lineBbox = turf.bbox(line);
            return burnFeatures.some((burn, index) => {
                if (!bboxesOverlap(lineBbox, burnBBoxes[index])) return false;
                try {
                    return turf.booleanIntersects(line, burn);
                } catch {
                    return false;
                }
            });
        }

        // precomputedCrossesBurn: pass the already-known value (from a
        // dumped/loaded precomputed graph) to skip recomputing it here -
        // that's the whole point of precomputing. Leave undefined/null for
        // a brand-new edge (click-time wiring, or the build-time script's
        // first-ever pass over the data) and it'll be computed fresh.
        function addEdge(a, b, weight, kind, geometry, precomputedCrossesBurn, perennial = false) {
            const isLandEdge = kind === "portage" || kind === "approach";
            const crossesBurn = isLandEdge && (
                (precomputedCrossesBurn === undefined || precomputedCrossesBurn === null)
                    ? edgeCrossesBurn(geometry, kind)
                    : Boolean(precomputedCrossesBurn)
            );
            const nodeA = nodes.get(a), nodeB = nodes.get(b);
            if (nodeA && !nodeA.vector) nodeA.vector = sphereVector(nodeA.coord);
            if (nodeB && !nodeB.vector) nodeB.vector = sphereVector(nodeB.coord);
            // Unit-sphere chord distance is a true lower bound and metric. It
            // lets A* stay optimal even when a reported portage length is
            // shorter than the displacement between its mapped endpoints.
            const directDistance = nodeA && nodeB
                ? chordLowerBoundMeters(nodeA.vector, nodeB.vector) : Infinity;
            if (Number.isFinite(directDistance) && directDistance > HEURISTIC_EDGE_EPSILON_METERS) {
                const ratio = Number.isFinite(weight) && weight >= 0 ? weight / directDistance : 0;
                safeHeuristicScale = Math.min(safeHeuristicScale, ratio);
            }
            const edge = { weight, kind, geometry, crossesBurn, directDistance, perennial };
            adjacency.get(a).push({ to: b, ...edge });
            adjacency.get(b).push({ to: a, ...edge });
        }

        // Extend the saved graph in memory. Keep the source layers intact so
        // additional stream reaches can be excluded from a search independently.
        const streamNodes = new Set();
        const streamStops = new Map();
        const liveStops = new Map();
        // These centerlines run through documented carries. Suppress them for
        // both saved edges and click-time snapping. See docs/portage-sources.md.
        const carryRivers = new Map((rivers?.features || [])
            .filter(f => (f.properties.river_id === 336 && f.properties.name === "Little Indian Sioux River") ||
                         (f.properties.river_id === 2400 && f.properties.name === "Phoebe River"))
            .map(f => [f.properties.river_id, f]));
        const hazelJunction = "river-junction:4166:a:2400";
        const bypasses = new Map();
        for (const {properties: r} of carryRivers.values()) {
            const ends = new Set([r.node_b]);
            if (r.river_id === 2400) ends.add(hazelJunction);
            bypasses.set(r.node_a, ends);
        }

        function extendNetwork(data, portages) {
            const streams = (rivers?.features || []).filter(f =>
                !f.properties.routable && f.properties.strm_type === "Stream (Perennial)");
            if (!streams.length && !portages && !bypasses.size) return data;
            const rows = data.nodes.slice();
            const edges = data.edges.filter(([a, b, , kind]) =>
                kind !== "river" || (!bypasses.get(a)?.has(b) && !bypasses.get(b)?.has(a)));
            const byId = new Map(rows.map(row => [row[0], row]));
            const access = new Map();
            const attached = new Set();
            for (const [a, b, , kind] of edges) {
                if (kind !== "portage") {
                    attached.add(a);
                    attached.add(b);
                }
            }
            for (const [id, guid] of rows) {
                if (!guid || !attached.has(id)) continue;
                if (!access.has(guid)) access.set(guid, []);
                access.get(guid).push(id);
            }
            function insert(id, guid, coord) {
                if (byId.has(id)) return;
                const row = [id, guid, coord];
                rows.push(row);
                byId.set(id, row);
                if (!guid) return;
                if (!access.has(guid)) access.set(guid, []);
                // These are lower bounds only. checkPaddles validates every
                // selected chord or replaces it via the mesh before display.
                for (const other of access.get(guid)) {
                    edges.push([id, other, greatCircleMeters(coord, byId.get(other)[2]), "paddle", null, false]);
                }
                access.get(guid).push(id);
            }
            function approach(a, b, stream = false) {
                edges.push([a, b, greatCircleMeters(byId.get(a)[2], byId.get(b)[2]),
                    "approach", null, undefined, stream]);
            }

            function carryWalk(a, b, rods) {
                // Schematic only. The renderer omits the unsurveyed line.
                const coordinates = [byId.get(a)[2], byId.get(b)[2]];
                edges.push([a, b, rods * ROD_TO_METERS, "approach",
                    {type: "LineString", coordinates, carryContinuation: true}]);
            }
            const boxes = streams.map(f => turf.bbox(f));
            const stops = new Map();
            for (const {properties: p} of portages?.features || []) {
                if (p.routing_status !== "review" || !p.routing_geometry_valid) continue;
                for (const side of ["a", "b"]) {
                    const id = `portage:${p.portage_number}:${side}`;
                    if (attached.has(id) || !byId.has(id) || p["routing_type_" + side] !== "unresolved") continue;
                    const coord = byId.get(id)[2];
                    const [x, y] = coord;
                    const guid = p["unique_guid_" + side];
                    const lake = lakesById.get(guid);
                    // Use the public Moose landing, not the nearest bit of shore.
                    // The road walk is additional to the trail from the parking lot.
                    if (id === "portage:879:a" && p.usfs_id === 5213 && lake &&
                            p.lake_a === "Moose" && p.lake_b === "Flash") {
                        const entry = "entry:25:1:lake";
                        const landing = byId.get(entry);
                        const i = edges.findIndex(([a,b,,kind]) => kind === "portage" &&
                            a === id && b === "portage:879:b");
                        if (i >= 0 && landing && landing[1] === guid &&
                                greatCircleMeters(coord, landing[2]) < 510) {
                            edges[i] = edges[i].slice();
                            edges[i][2] = 260 * ROD_TO_METERS;
                            carryWalk(id, entry, 100);
                        }
                        continue;
                    }
                    // The recorded Devil's Cascade segment stops before the falls.
                    // The remaining walk to the Loon side is only a planning estimate.
                    if (id === "portage:261:a" && p.usfs_id === 6064) {
                        const end = carryRivers.get(336)?.properties.node_a;
                        const landing = byId.get(end);
                        if (guid && landing && landing[1] === guid && p.length_rods > 50 && p.length_rods < 60 &&
                                greatCircleMeters(coord, landing[2]) < 230) {
                            const anchor = id + ":estimate";
                            insert(anchor, null, landing[2]);
                            carryWalk(id, anchor, 150 - p.length_rods);
                            approach(anchor, end);
                        }
                        continue;
                    }
                    // Connect the Hazel carry only toward Knight. Reuse the
                    // existing Welp Creek junction and keep the river bends.
                    if (id === "portage:643:b" && p.usfs_id === 7145) {
                        const river = carryRivers.get(2400);
                        const end = hazelJunction;
                        if (!river || !byId.has(end)) continue;
                        const snap = turf.nearestPointOnLine(river, coord, {units: "meters"});
                        const junction = turf.nearestPointOnLine(river, byId.get(end)[2], {units: "meters"});
                        if (snap.properties.pointDistance > 46 || junction.properties.pointDistance > 1 ||
                                snap.properties.totalDistance >= junction.properties.totalDistance) continue;
                        const anchor = id + ":estimate";
                        insert(anchor, null, snap.geometry.coordinates);
                        approach(id, anchor);
                        const reach = turf.lineSliceAlong(river, snap.properties.totalDistance,
                            junction.properties.totalDistance, {units: "meters"});
                        edges.push([anchor, end, turf.length(reach, {units:"meters"}), "river", reach.geometry, false]);
                        continue;
                    }
                    // A stale lake assignment can leave a landing inside a
                    // different mapped lake. Only attach at the actual point.
                    const containing = lakeIndex().find(({box, feature}) =>
                        x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] &&
                        turf.booleanPointInPolygon(coord, feature));
                    if (containing) {
                        insert(id + ":water-match", containing.feature.properties.unique_guid, coord);
                        approach(id, id + ":water-match");
                        continue;
                    }
                    let best = null;
                    for (let i = 0; i < streams.length; i++) {
                        if (!bboxesOverlap(boxes[i], [x - 0.0004, y - 0.0003, x + 0.0004, y + 0.0003])) continue;
                        const snap = turf.nearestPointOnLine(streams[i], coord, {units: "meters"});
                        const distance = snap.properties.pointDistance;
                        if (distance <= LAKE_MATCH_BUFFER_METERS && (!best || distance < best.distance)) {
                            best = {feature: streams[i], distance, snap};
                        }
                    }
                    if (!best) continue;
                    const {feature, snap} = best;
                    const anchor = id + ":stream";
                    insert(anchor, null, snap.geometry.coordinates);
                    approach(id, anchor, true);
                    if (!stops.has(feature)) stops.set(feature, []);
                    stops.get(feature).push({id: anchor, at: snap.properties.totalDistance});
                }
            }

            for (const feature of streams) {
                const p = feature.properties;
                const coords = feature.geometry.coordinates;
                for (const side of ["a", "b"]) {
                    const id = p["node_" + side], guid = p["unique_guid_" + side];
                    const coord = side === "a" ? coords[0] : coords[coords.length - 1];
                    const lake = lakesById.get(guid);
                    const near = lake && (turf.booleanPointInPolygon(coord, lake) ||
                        nearestShore(lake, coord).distance <= LAKE_MATCH_BUFFER_METERS);
                    if (!byId.has(id)) streamNodes.add(id);
                    insert(id, near ? guid : null, coord);
                }
                const length = turf.length(feature, {units: "meters"});
                const points = [{id: p.node_a, at: 0}, ...(stops.get(feature) || []), {id: p.node_b, at: length}];
                points.sort((a, b) => a.at - b.at);
                streamStops.set(feature, points);
                for (let j = 1; j < points.length; j++) {
                    const a = points[j - 1], b = points[j];
                    const geometry = points.length === 2 ? feature.geometry : sliceStream(feature, a, b);
                    edges.push([a.id, b.id, b.at - a.at, "river", geometry, false, true]);
                }
            }
            return {...data, nodes: rows, edges};
        }

        let lakeBoxes;
        function lakeIndex() {
            if (!lakeBoxes) lakeBoxes = lakes.features.map(feature => ({feature, box: turf.bbox(feature)}));
            return lakeBoxes;
        }

        function sliceStream(feature, a, b) {
            if (b.at - a.at < 0.001) return null;
            return turf.lineSliceAlong(feature, a.at, b.at, {units: "meters"}).geometry;
        }

        // Split at a live click without changing the permanent stream edges.
        function attachStreamClick(role, feature, coord) {
            const points = streamStops.get(feature);
            if (!points) return null;
            const snap = turf.nearestPointOnLine(feature, coord, {units: "meters"});
            const point = {id: role, at: snap.properties.totalDistance};
            addNode(role, null, snap.geometry.coordinates);
            const clicks = [...liveStops.values()].filter(p => p.feature === feature);
            const ordered = [...points, ...clicks, point].sort((a, b) => a.at - b.at);
            const i = ordered.indexOf(point);
            for (const neighbor of [ordered[i - 1], ordered[i + 1]]) {
                if (!neighbor) continue;
                const [a, b] = neighbor.at < point.at ? [neighbor, point] : [point, neighbor];
                const geometry = sliceStream(feature, a, b) ||
                    turf.lineString([nodes.get(a.id).coord, nodes.get(b.id).coord]).geometry;
                addEdge(a.id, b.id, b.at - a.at, "river", geometry, false, true);
            }
            liveStops.set(role, {...point, feature});
            return snap.geometry.coordinates;
        }

        // ---- River-snap routing (click-time only) ----
        const riverSnapNodes = new Set();
        const riverSnapBySegment = new Map();
        const lakeBboxCache = new Map();

        const routableRivers = rivers ? rivers.features.filter(f => f.properties.routable && !carryRivers.has(f.properties.river_id)) : [];
        const riverBBoxes = routableRivers.map((f) => turf.bbox(f));

        function bboxesOverlap(a, b) {
            return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
        }

        function lakeBbox(lakeId) {
            if (!lakeBboxCache.has(lakeId)) {
                const prepared = preparedLake(lakeId);
                lakeBboxCache.set(lakeId, prepared ? turf.bbox(prepared.polygon) : null);
            }
            return lakeBboxCache.get(lakeId);
        }

        function wireRiverSnapEdges(nodeId, lakeId, coord) {
            lakeId = nodes.get(nodeId)?.lakeId ?? lakeId;
            if (!lakesById.get(lakeId) || routableRivers.length === 0) return;
            const prepared = preparedLake(lakeId);
            if (!prepared) return;
            const bbox = lakeBbox(lakeId);
            if (!bbox) return;

            for (let riverIdx = 0; riverIdx < routableRivers.length; riverIdx++) {
                if (!bboxesOverlap(bbox, riverBBoxes[riverIdx])) continue;
                const feature = routableRivers[riverIdx];
                if (!turf.booleanIntersects(feature, prepared.polygon)) continue;

                const nearest = turf.nearestPointOnLine(feature, coord, { units: "meters" });
                const snapCoord = nearest.geometry.coordinates;
                if (!lineStaysInLake(coord, snapCoord, lakeId)) continue;

                const snapNodeId = `river-snap:${riverIdx}:${nodeId}`;
                nodes.set(snapNodeId, { lakeId, coord: snapCoord });
                adjacency.set(snapNodeId, []);
                riverSnapNodes.add(snapNodeId);

                const reachDist = turf.distance(coord, snapCoord, { units: "meters" });
                addEdge(nodeId, snapNodeId, reachDist, "paddle", turf.lineString([coord, snapCoord]).geometry);

                if (!riverSnapBySegment.has(riverIdx)) {
                    const anchors = [];
                    const nodeAId = feature.properties.node_a;
                    const nodeBId = feature.properties.node_b;
                    const nodeAInfo = nodeAId != null ? nodes.get(nodeAId) : null;
                    const nodeBInfo = nodeBId != null ? nodes.get(nodeBId) : null;
                    if (nodeAInfo) anchors.push({ snapNodeId: nodeAId, location: 0, coord: nodeAInfo.coord });
                    if (nodeBInfo) {
                        const fullLength = turf.length(feature, { units: "meters" });
                        anchors.push({ snapNodeId: nodeBId, location: fullLength, coord: nodeBInfo.coord });
                    }
                    riverSnapBySegment.set(riverIdx, anchors);
                }
                const points = riverSnapBySegment.get(riverIdx);
                points.push({ snapNodeId, location: nearest.properties.totalDistance, coord: snapCoord });
                points.sort((a, b) => a.location - b.location);

                for (let i = 0; i < points.length - 1; i++) {
                    const a = points[i];
                    const b = points[i + 1];
                    const sliceLine = turf.lineSlice(a.coord, b.coord, feature);
                    const sliceDist = turf.length(sliceLine, { units: "meters" });
                    addEdge(a.snapNodeId, b.snapNodeId, sliceDist, "river", sliceLine.geometry);
                }
            }
        }

        function clearRiverSnapEdges() {
            for (const snapNodeId of riverSnapNodes) {
                removeNode(snapNodeId);
            }
            riverSnapNodes.clear();
            riverSnapBySegment.clear();
        }

        return {
            lakesById, nodes, adjacency, accessPointsByLake, vertexGraphBuilt, fixedLakeNodes,
            nearestShore, contains: turf.booleanPointInPolygon,
            simplifiedLake, preparedLake, lineStaysInLake, lakeBoundaryPoints, checkPaddles,
            buildLakeVertexGraph, wirePaddleEdges, ensurePaddleAttachment, attachPortageLanding,
            addNode, removeNode, addEdge,
            wireRiverSnapEdges, clearRiverSnapEdges, edgeCrossesBurn, extendNetwork, attachStreamClick,
            streamNodes, hasStreams: () => streamStops.size > 0,
            heuristicScale: () => safeHeuristicScale,
        };
    }

    // crossesBurn now travels with every dumped edge, so a fresh page load
    // never has to recompute a single turf.booleanIntersects call for the
    // fixed graph - only click-time edges do that live.
    function dumpPrecomputed(engine) {
        const nodes = [...engine.nodes.entries()].map(([id, n]) => [id, n.lakeId, n.coord]);
        const edges = [];
        for (const [a, edgeList] of engine.adjacency.entries()) {
            for (const edge of edgeList) {
                if (a < edge.to) {
                    let geometry = edge.geometry;
                    if (edge.kind === "paddle" && geometry && geometry.type === "LineString" &&
                            geometry.coordinates && geometry.coordinates.length === 2) {
                        geometry = null;
                    }
                    edges.push([a, edge.to, edge.weight, edge.kind, geometry, edge.crossesBurn]);
                }
            }
        }
        return { nodes, edges, vertexGraphLakes: [...engine.vertexGraphBuilt] };
    }

    function loadPrecomputed(engine, data, portages) {
        data = engine.extendNetwork(data, portages);
        for (const [id, lakeId, coord] of data.nodes) {
            engine.nodes.set(id, { lakeId, coord, vector: sphereVector(coord) });
            engine.adjacency.set(id, []);
            if (!engine.accessPointsByLake.has(lakeId)) engine.accessPointsByLake.set(lakeId, []);
            engine.accessPointsByLake.get(lakeId).push(id);
        }
        // Some saved paddles include the short walk from a landing to the
        // shoreline. Preserve the actual landing and show that gap as approach.
        const shoreline = new Map();
        function waterNode(id) {
            if (shoreline.has(id)) return shoreline.get(id);
            const {coord, lakeId} = engine.nodes.get(id);
            const lake = engine.lakesById.get(lakeId);
            shoreline.set(id, id);
            if (!lake || engine.contains(coord, lake)) return id;
            const {point, distance} = engine.nearestShore(lake, coord);
            if (distance > LAKE_MATCH_BUFFER_METERS) return id;
            if (distance <= LANDING_ROUNDING_METERS) {
                const node = engine.nodes.get(id);
                node.coord = point;
                node.vector = sphereVector(point);
                return id;
            }
            const shore = id + ":landing-shore";
            if (engine.streamNodes.has(id)) engine.streamNodes.add(shore);
            engine.nodes.set(shore, {lakeId, coord: point, vector: sphereVector(point)});
            engine.adjacency.set(shore, []);
            engine.accessPointsByLake.get(lakeId).push(shore);
            engine.fixedLakeNodes.add(shore);
            engine.addEdge(id, shore, distance, "approach", {type: "LineString", coordinates: [coord, point]});
            shoreline.set(id, shore);
            return shore;
        }
        for (let [a, b, weight, kind, geometry, crossesBurn, perennial] of data.edges) {
            // Review connectors with an unmapped shore cannot be certified as water.
            if (kind === "paddle" && (!engine.nodes.get(a).lakeId || !engine.nodes.get(b).lakeId)) {
                kind = "approach";
                crossesBurn = undefined;
            }
            if (kind === "paddle" && engine.nodes.get(a).lakeId === engine.nodes.get(b).lakeId) {
                const left = waterNode(a), right = waterNode(b);
                if (left !== a || right !== b || (geometry && (
                    geometry.coordinates[0].join() !== engine.nodes.get(left).coord.join() ||
                    geometry.coordinates.at(-1).join() !== engine.nodes.get(right).coord.join()))) {
                    const start = engine.nodes.get(left).coord, end = engine.nodes.get(right).coord;
                    const middle = geometry ? geometry.coordinates.slice(1, -1) : [];
                    const coords = [start, ...middle, end];
                    geometry = {type: "LineString", coordinates: coords};
                    weight = coords.reduce((sum, c, i) => i ? sum + greatCircleMeters(coords[i - 1], c) : 0, 0);
                    a = left;
                    b = right;
                }
            }
            // pass the stored crossesBurn through - addEdge skips recomputing
            // it when a value is already provided (see addEdge above).
            const resolvedGeometry = geometry || {
                type: "LineString",
                coordinates: [engine.nodes.get(a).coord, engine.nodes.get(b).coord],
            };
            engine.addEdge(a, b, weight, kind, resolvedGeometry, crossesBurn, perennial);
        }
        for (const [id, lakeId] of data.nodes) {
            if (lakeId && (!shoreline.has(id) || shoreline.get(id) === id) && !id.startsWith("vertex:") && engine.adjacency.get(id).length) {
                engine.fixedLakeNodes.add(id);
            }
        }
        for (const lakeId of data.vertexGraphLakes || []) {
            engine.vertexGraphBuilt.add(lakeId);
        }
    }

    function componentLabels(engine) {
        const labels = new Map();
        for (const nodeId of engine.nodes.keys()) {
            if (labels.has(nodeId)) continue;
            labels.set(nodeId, nodeId);
            const queue = [nodeId];
            for (let index = 0; index < queue.length; index++) {
                for (const edge of engine.adjacency.get(queue[index]) || []) {
                    if (labels.has(edge.to)) continue;
                    labels.set(edge.to, nodeId);
                    queue.push(edge.to);
                }
            }
        }
        return labels;
    }

    return {
        createGraphEngine, ROD_TO_METERS, SPEED_METERS_PER_MINUTE,
        dumpPrecomputed, loadPrecomputed, componentLabels,
        shortestPath, greatCircleMeters,
    };
});
