// Exercise the real popup and request-cache helpers without browser globals.
const assert = require('assert/strict');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('Templates/js_template.js', 'utf8').split('    function init(')[0].replace('__LAKE_BUNDLES_URL__', 'fisheries/');
(async () => {
  let count = 0;
  const context = vm.createContext({fetch: async url => { count++; return {ok:true,json: async () => ({unique_guid:'{A}'})}; }});
  vm.runInContext(fs.readFileSync('maps/lake_names.js', 'utf8'), context);
  vm.runInContext(source, context);
  const guid = "{27A50AEB-EE78-4D3A-A4BE-B1D3DA289BAB}";
  const original = JSON.parse(fs.readFileSync(`maps/fisheries/${guid}.json`, "utf8"));
  assert.match(context.lakeBundleHTML(original), /<h2>Gerrits Lake<\/h2>/);
  assert.equal(original.name, "Unnamed");
  assert.equal(context.lakeDisplayName("{other}", "Unnamed"), "Unnamed");
  assert.equal(context.lakeDisplayName(guid, "Official name"), "Official name");
  assert.equal(context.travelTimeLabel(59.9), "1 hr 0 min");
  assert.equal(context.travelTimeLabel(126.4), "2 hr 6 min");
  assert.equal(context.travelTimeLabel(0.1), "< 1 min");
  assert.match(context.lakeAreaHTML(640), /640 acres<br>1.00 sq mi/);
  assert.match(context.lakeAreaHTML(0.5), /&lt; 0.001 sq mi/);
  assert.equal(context.lakeAreaHTML(null), "Area: N/A");
  assert.match(context.lakeBundleHTML(null, {acres:320}), /0.50 sq mi/);
  const reports = JSON.parse(fs.readFileSync("maps/campsite_reports.json", "utf8"));
  const sites = JSON.parse(fs.readFileSync("maps/bwca_graph_map_campsites.json", "utf8")).features;
  const siteIds = new Set(sites.map(site => site.properties.camp_id));
  const entities = new Set();
  for (const [id, match] of Object.entries(reports)) {
    assert(siteIds.has(id), id);
    assert(!entities.has(match[0]), id);
    entities.add(match[0]);
    const link = context.campsiteReportHTML(match);
    assert(link.includes("maps.camp_info&amp;entityid=" + match[0]));
    assert(link.includes("#" + match[1]));
    assert(link.includes('rel="noopener noreferrer"'));
  }
  assert(entities.size > 0);
  for (const invalid of [undefined, null, [-1, "1"], ['1" onclick="bad', "1"], [123, "<script>"]]) {
    const fallback = context.campsiteReportHTML(invalid);
    assert(fallback.includes("maps.camplookup"));
    assert(!fallback.includes("maps.camp_info"));
  }
  console.log(entities.size, "campsite report links verified against mapped IDs");
  const tooltip = context.portageTooltip;
  assert.equal(tooltip({name: 'Portage 876', length_rods: 377.4}), 'Portage 876 · 377.4 rods');
  assert.equal(tooltip({portage_number: 886, length_rods: 268}), 'Portage 886 · 268 rods');
  assert.equal(tooltip({name: '<test>', length_rods: 1}), '&lt;test&gt; · 1 rod');
  assert.equal(tooltip({}), 'Unnamed portage · Rods unavailable');
  const portages = JSON.parse(fs.readFileSync('maps/bwca_graph_map_portages.json', 'utf8'));
  for (const {properties} of portages.features) {
    assert.match(tooltip(properties), / · \d+(?:\.\d)? rods?$/);
  }
  await vm.runInContext('Promise.all([fetchLakeBundle("{A}"), fetchLakeBundle("{A}")])', context);
  assert.equal(count, 1);
  let bad = true;
  context.fetch = async () => ({ok:true,json:async()=>({unique_guid:bad?'wrong':'{B}'})});
  await assert.rejects(vm.runInContext('fetchLakeBundle("{B}")',context), /mismatch/);
  bad = false;
  assert.equal((await vm.runInContext('fetchLakeBundle("{B}")',context)).unique_guid,'{B}');
  context.bundle = {unique_guid:'{A}',name:'<img src=x onerror=alert(1)>',dowlknum:'04013500',
    lake_info:{maxDepthFeet:50}, project:{area_acres:10},clarity:[{date:'2020-01-01',clarity_ft:5},{date:'2024-01-01',clarity_ft:8}],
    fish_lengths:[{species:'WAE',length_inches:20}], fish_catches:[
      {species:'WAE',survey_id:'1',cpue:0,totalCatch:4,gearCount:2,gear:'<script>',date:'2024-01-01'},
      {species:'NOP',survey_id:'1',cpue:3,totalCatch:6,gearCount:2,gear:'<script>',date:'2024-01-01'}],
    surveys:[{}],survey_inventory:[{}],assessments:[{}]};
  const html=vm.runInContext('lakeBundleHTML(bundle)',context);
  assert(!html.includes('<img'));
  assert(!html.includes('<script>'));
  assert(html.includes('&lt;img'));
  assert(html.includes('2024-01-01'));
  assert(html.includes('clarity_ft: 8'));
  assert(html.includes('CPUE 0'));
  assert(html.includes('4 caught'));
  assert(html.includes('40.0% of same-gear catch'));
  assert(html.includes('fisheries/%7BA%7D.json'));
  context.bundle.lake_info = null;
  assert(vm.runInContext('lakeBundleHTML(bundle)',context).includes('Maximum depth: N/A'));
  assert(vm.runInContext('lakeBundleHTML(null)',context).includes('No lake data'));
  console.log('Popup escaping, latest clarity, zero CPUE, cache reuse, mismatch rejection and retry passed');
})().catch(e=>{console.error(e);process.exit(1);});
