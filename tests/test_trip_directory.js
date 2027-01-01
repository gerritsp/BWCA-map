const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const context = vm.createContext({});
vm.runInContext(fs.readFileSync("Templates/js_template.js", "utf8").split("    function init(")[0], context);
const directory = require("../maps/trip_directory.json");
const sites = require("../maps/bwca_graph_map_campsites.json").features;
const entities = new Set();
for (const {properties: site} of sites) {
    const match = directory.campsites[site.camp_id];
    const html = context.campsiteReportHTML(match);
    if (!match) {
        assert.equal(html, "");
        continue;
    }
    assert(!entities.has(match[0]));
    entities.add(match[0]);
    assert(html.includes("maps.camp_info&amp;entityid=" + match[0]));
    assert(html.includes("#" + match[1]));
    assert.equal(html.match(/<a /g).length, 1);
    assert(html.includes('rel="noopener noreferrer"'));
}
assert.equal(entities.size, Object.keys(directory.campsites).length);
for (const invalid of [null, [-1, "3"], [1, "<script>"], ["bad", "1"]]) {
    assert.equal(context.campsiteReportHTML(invalid), "");
}
const lakes = new Set(require("../maps/bwca_graph_map_lakes.json").shards.flatMap(file =>
    require("../maps/" + file).features.map(f => f.properties.unique_guid)));
let reports = 0;
for (const place of [...directory.places, ...directory.outfitters]) {
    assert(place.coords.length === 2 && place.coords.every(Number.isFinite));
    if (place.guid) {
        assert(lakes.has(place.guid), place.name);
        for (const [id, kind] of place.reports) {
            assert(Number.isSafeInteger(id) && kind);
            reports++;
        }
    } else assert(Number.isSafeInteger(place.gnis ?? place.business));
}
console.log(entities.size, "direct links,", sites.length - entities.size, "without links,", reports, "place reports");
