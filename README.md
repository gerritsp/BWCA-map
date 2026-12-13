# BWCA site finder

## Run the current map

From the project root:

```sh
python -m pip install -r requirements-app.txt
npm ci
python APP.py
python -m http.server 8000 --directory maps
```

Open http://localhost:8000/lake_search.html or
http://localhost:8000/bwca_graph_map.html. APP.py generates the interactive map
and precomputes its routing graph. Keep the HTTP server running while browsing.
Use the layers button in the map's upper-right corner to switch to USGS Topo or
hide map overlays. Lake search can also limit results from an entry point by
cumulative portage rods, portage count and lake-to-lake transitions. It can
rank a selected fish species by its latest survey catch rate and
filter by CPUE, same-gear catch share and survey year. Walleye comparisons use
standard gill-net records; survey catches are evidence of relative abundance,
not an estimate of the lake's total population. Entry
markers use the checked-in 2026 Forest Service layer; routing connectors leave
the official point in place and show how it was attached to the local graph.
Portages needing a reviewed water connection are orange and dotted. River
segments that end exactly on another river's interior are joined as real
confluences, so entry 75 (Little Isabella River) and entry 84 (Snake River)
route into the Isabella River network without moving their official markers.
The route planner offers A* and Dijkstra over the same estimated-time cost.
Paddling, rivers, approaches and portages use separate speeds; portages include
a five-minute transition and a selectable single- or double-carry cost. Burned
land routes receive a preference penalty instead of becoming impossible. A* is
the default goal-directed option, and its result reports distance, estimated
time, graph nodes searched and browser time.

The interactive planner adds perennial streams from the river layer at load
time. By default it tries those extra reaches only when the base route fails.
Select **Include in every search** to compare both networks, or **Exclude** to
omit those reaches. Dashed stream routes are unverified. The lake search
access index still describes the precomputed network. The routing coverage
test checks each landing with its own carry temporarily disabled and reports
the specific sides still missing onward access.

The checked-in `maps/` directory is the static website artifact. Its root page
links to the map, lake search, current coverage, known limitations, and legal
notices. See `deploy/README.md` for a hardened Caddy deployment example.

## Project layout

| Location | Purpose |
| --- | --- |
| APP.py | Current map builder |
| models/ | Active data models and lake identifiers |
| Templates/ | Editable map HTML, JavaScript, and routing engine |
| Scripts/ | Lake-data synchronization, source reconciliation, search/access indexes, routing build |
| Data/entry_points/ | Checked-in official Forest Service entry-point snapshot |
| Data/processed/ | Active input datasets; preserve names and paths |
| Data/SOURCES.md | Data provenance and refresh details |
| maps/ | Generated map assets, lake bundles, and search page |
| processing/ | Data preparation scripts; retained at existing paths |
| tests/ | Automated checks |
| archive/ | Historical map and graph experiments |

Edit map templates rather than generated bwca_graph_map files, then rebuild.
Some older preparation scripts require datasets that are not tracked by Git.
Run `python Scripts/sync_entry_points.py` only when intentionally refreshing the
official entry snapshot, then review changed coordinates and routing confidence
before rebuilding with `python APP.py`.

The route graph is downloaded only when route mode is opened. Fixed lake paths
are generated against the actual lake polygons; the browser creates a small
fallback shoreline mesh only for an otherwise-isolated live click. See
`docs/graph_map_design.md` for the build/runtime split and graph schema.

## Validation

```sh
python -m unittest discover -s tests -v
python Scripts/validate_lake_bundles.py
python Scripts/compare_stealing_fish.py ../Stealing-fish
npm test
npm run audit:prod
```
