const LAKE_BUNDLES_URL = "fisheries/";
const lakeBundlePromises = new Map();
function escapeHTML(value) {
    return String(value ?? "N/A").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function portageTooltip(p) {
    const name = p.name || (p.portage_number != null ? `Portage ${p.portage_number}` : "Unnamed portage");
    const rods = Number.isFinite(p.length_rods) ? Number(p.length_rods.toFixed(1)) : null;
    const length = rods == null ? "Rods unavailable" : `${rods} ${rods === 1 ? "rod" : "rods"}`;
    return `${escapeHTML(name)} · ${length}`;
}
function campsiteReportHTML(match) {
    if (!Array.isArray(match) || !Number.isSafeInteger(match[0]) || match[0] <= 0 ||
        !/^\d+$/.test(match[1])) return "";
    const [entity, number] = match;
    return `<p><a href="https://bwca.com/index.cfm?fuseaction=maps.camp_info&amp;entityid=${entity}" target="_blank" rel="noopener noreferrer">BWCA.com campsite #${escapeHTML(number)} · Details and reports →</a>
        <br><small>Matched by location. Site numbers may differ.</small></p>`;
}

function fetchLakeBundle(unique_guid) {
    if (!lakeBundlePromises.has(unique_guid)) {
        const promise = fetch(`${LAKE_BUNDLES_URL}${encodeURIComponent(unique_guid)}.json`)
            .then(response => {
                if (response.status === 404) { lakeBundlePromises.delete(unique_guid); return null; }
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.json();
            }).then(bundle => {
                if (bundle && bundle.unique_guid !== unique_guid) throw new Error("Lake bundle GUID mismatch");
                return bundle;
            }).catch(error => { lakeBundlePromises.delete(unique_guid); throw error; });
        lakeBundlePromises.set(unique_guid, promise);
    }
    return lakeBundlePromises.get(unique_guid);
}
function lakeBundleHTML(bundle) {
    if (!bundle) return "No lake data is available for this polygon.";
    const info = bundle.lake_info || {};
    const lengths = bundle.fish_lengths;
    const catches = bundle.fish_catches;
    const species = [...new Set([...lengths, ...catches].map(row => row.species))].sort();
    const clarity = [...bundle.clarity].sort((a,b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))[0];
    const fish = species.map(code => {
        const sampled = lengths.filter(row => row.species === code).map(row => row.length_inches);
        const observations = catches.filter(row => row.species === code && typeof row.cpue === "number")
            .sort((a,b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
        const catchText = observations.map(row => {
            const sameGear = catches.filter(other => other.survey_id === row.survey_id && other.date === row.date && other.gear === row.gear);
            const denominator = sameGear.reduce((sum, other) => sum + (typeof other.totalCatch === "number" ? other.totalCatch : 0), 0);
            const share = typeof row.totalCatch === "number" && denominator ? `${(row.totalCatch / denominator * 100).toFixed(1)}% of same-gear catch; ` : "";
            const count = typeof row.totalCatch === "number" ? `${escapeHTML(row.totalCatch)} caught; ` : "";
            return `${count}${escapeHTML(share)}CPUE ${escapeHTML(row.cpue)} (${escapeHTML(row.gear)}, ${escapeHTML(row.date)})`;
        });
        return `<li>${escapeHTML(code)}: max sampled ${escapeHTML(sampled.length ? Math.max(...sampled) : null)} in; ${catchText.join("; ") || "no catch-rate record"}</li>`;
    }).join("");
    const latestClarity = clarity ? Object.entries(clarity).map(([k,v]) => `${escapeHTML(k)}: ${escapeHTML(v)}`).join(", ") : "N/A";
    return `<div><h2>${escapeHTML(bundle.name)}</h2>
      DOW: ${escapeHTML(bundle.dowlknum)}<br>Area: ${escapeHTML(info.areaAcres ?? bundle.project.area_acres)} acres<br>
      Maximum depth: ${escapeHTML(info.maxDepthFeet)} ft<br>Latest clarity: ${latestClarity}<br>
      Detailed surveys: ${escapeHTML(bundle.surveys.length)}; inventory surveys: ${escapeHTML(bundle.survey_inventory.length)}<br>
      MPCA assessments: ${escapeHTML(bundle.assessments.length)}${bundle.incomplete ? " (source collection incomplete)" : ""}<br>
      <details><summary>Fish observations</summary><ul>${fish || "<li>No fish observations available.</li>"}</ul></details>
      <a href="${escapeHTML(LAKE_BUNDLES_URL + encodeURIComponent(bundle.unique_guid) + ".json")}" target="_blank" rel="noopener">Complete normalized JSON bundle</a></div>`;
}
const LAKES_URL = "bwca_graph_map_lakes.json";
    const CAMPSITES_URL = "bwca_graph_map_campsites.json";
    const PORTAGES_URL = "bwca_graph_map_portages.json";
    const RIVERS_URL = "bwca_graph_map_rivers.json";
    const ENTRY_POINTS_URL = "bwca_graph_map_entry_points.json";
    const BOUNDARY_URL = "bwca_graph_map_boundary.json";
    const FIRES_URL = "bwca_graph_map_fires.json";
    const PADDLE_EDGES_URL = "bwca_graph_map_paddle_edges.json";

    async function fetchGeoJSON(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        const manifest = await response.json();
        if (!Array.isArray(manifest.shards) || !manifest.shards.length) return manifest;
        const slash = url.lastIndexOf("/");
        const base = slash >= 0 ? url.slice(0, slash + 1) : "";
        const parts = await Promise.all(manifest.shards.map(async (shard) => {
            const shardResponse = await fetch(base + shard);
            if (!shardResponse.ok) throw new Error(`HTTP ${shardResponse.status} for ${shard}`);
            return shardResponse.json();
        }));
        const features = parts.flatMap((part) => part.features || []);
        if (manifest.feature_count !== undefined && features.length !== manifest.feature_count) {
            throw new Error(`Expected ${manifest.feature_count} lake features, loaded ${features.length}`);
        }
        return {type: manifest.type || "FeatureCollection", features};
    }

    function init(lakes, campsites, portages, rivers, entryPoints, boundary, fires) {
    const map = L.map("map", { maxBoundsViscosity: 1.0 });
    const streetMap = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors"
    }).addTo(map);
    const topoMap = L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}", {
        maxNativeZoom: 16,
        maxZoom: 19,
        attribution: "Tiles courtesy of the U.S. Geological Survey"
    });

    const boundaryOutline = L.geoJSON(boundary, {
        interactive: false,
        style: { color: "#6aa6bf", weight: 1.5, opacity: 0.8, fillOpacity: 0 }
    });
    const boundaryBounds = boundaryOutline.getBounds();
    if (boundaryBounds.isValid()) {
        const padded = boundaryBounds.pad(0.14);
        map.setMaxBounds(padded);
        map.fitBounds(boundaryBounds);
        // maxBounds keeps the center nearby; minZoom prevents zooming out far
        // enough to see the whole planet around it.
        map.setMinZoom(map.getZoom());
    }

    let mode = "route", selectedLayer = null, selectionRequest = 0;
    const content = document.getElementById("lake-content");
    const closeDetails = document.getElementById("close-details");
    const lakeDetailsEnabled = document.getElementById("lake-details-enabled");
    function showInfo(html) { content.innerHTML = html; closeDetails.hidden = false; }
    function resetSelection() {
        selectionRequest++;
        if (selectedLayer) lakesLayer.resetStyle(selectedLayer);
        selectedLayer = null;
        content.innerHTML = "<p>Select a lake to explore its details.</p>";
        closeDetails.hidden = true;
    }
    closeDetails.addEventListener("click", resetSelection);
    lakeDetailsEnabled.addEventListener("change", () => {
        if (!lakeDetailsEnabled.checked) resetSelection();
    });
    function bindFeatureInfo(layer, html) {
        layer.on("click", () => { if (mode === "explore") { resetSelection(); showInfo(html); } });
    }
    function bwcaLink(query, label) {
        return `<a href="https://bwca.com/index.cfm?${escapeHTML(query)}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)}</a>`;
    }
    function lakeReportLinks(place) {
        if (!place) return "";
        const items = place.reports.map(([id, category]) =>
            `<li>${bwcaLink("fuseaction=maps.point_info&scode=N&pt_id=" + id, category + " · " + id)}</li>`
        ).join("");
        return `<h3>BWCA.com points of interest</h3><ul>${items}</ul>`;
    }

    function placeLayer(places, color) {
        const group = L.markerClusterGroup({disableClusteringAtZoom: 13});
        for (const place of places) {
            const [lon, lat] = place.coords;
            const marker = L.circleMarker([lat, lon], {
                radius: 6, color, fillColor: color, fillOpacity: 0.9, bubblingMouseEvents: true
            });
            let details;
            if (place.business) {
                details = `<p>${escapeHTML(place.address)}</p><p>Approximate street address</p>` +
                    bwcaLink("fuseaction=outfitting.ofdetails&buslink=1&busid=" + place.business, "Outfitter details on BWCA.com");
            } else if (place.guid) {
                details = "<p>This marker groups reports on or near the lake. Open a report for its location.</p>" + lakeReportLinks(place);
            } else {
                details = `<p>${escapeHTML(place.kind)}</p><a href="https://edits.nationalmap.gov/apps/gaz-domestic/public/summary/${encodeURIComponent(place.gnis)}" target="_blank" rel="noopener noreferrer">USGS place record</a>`;
            }
            marker.bindTooltip(escapeHTML(place.name + (place.guid ? " · lake reports" : "")));
            bindFeatureInfo(marker, `<h2>${escapeHTML(place.name)}</h2>` + details);
            group.addLayer(marker);
        }
        return group;
    }

    // Keep optional map content independent of route network loading.
    const directoryReady = fetch("trip_directory.json").then(response => {
        if (!response.ok) throw Error("Trip directory unavailable");
        return response.json();
    }).then(directory => ({
        ...directory,
        reportsByLake: new Map(directory.places.filter(p => p.guid).map(p => [p.guid, p]))
    })).catch(error => {
        console.warn("Could not load optional trip directory", error);
        return null;
    });
    const lakeLayersByGuid = new Map();
    async function openLakeData(layer, guid) {
        resetSelection();
        selectedLayer = layer;
        layer.setStyle({color: "#d48a29", weight: 3, fillOpacity: 0.3});
        const request = selectionRequest;
        const name = escapeHTML(layer.feature.properties.name || "Unnamed lake");
        showInfo(`<h2>${name}</h2><p>Loading lake details…</p>`);
        try {
            const bundle = await fetchLakeBundle(guid);
            if (request === selectionRequest) showInfo(lakeBundleHTML(bundle));
        } catch (error) {
            if (request === selectionRequest) showInfo(`<h2>${name}</h2><p>Could not load lake data. Select this lake again to retry.</p>`);
        }
        const directory = await directoryReady;
        if (request === selectionRequest && directory) {
            content.insertAdjacentHTML("beforeend", lakeReportLinks(directory.reportsByLake.get(guid)));
        }
    }
    const lakesLayer = L.geoJSON(lakes, {
        style: {
            color: "#4c8e99",
            weight: 1,
            fillColor: "#8bc3c8",
            fillOpacity: 0.28
        },
        onEachFeature: function (feature, layer) {
            const p = feature.properties;
            lakeLayersByGuid.set(p.unique_guid, layer);
            layer.bindTooltip(escapeHTML(p.name || "Unnamed lake"), {sticky: true});
            layer.on("click", () => {
                if (mode === "explore" && lakeDetailsEnabled.checked) {
                    openLakeData(layer, p.unique_guid);
                }
            });
        }
    }).addTo(map);


    const PORTAGE_STYLE = { color: "#0f5c2e", weight: 3, opacity: 0.9 };

    const portagesLayer = L.geoJSON(portages, {
        style: (feature) =>
            feature.properties.routing_status === "review"
                ? { color: "#c2410c", weight: 3, opacity: 0.9, dashArray: "2 5" }
                : (feature.properties.start_snapped || feature.properties.end_snapped)
                ? { color: "#7c3aed", weight: 3, opacity: 0.9, dashArray: "4 2" }
                : PORTAGE_STYLE,
        onEachFeature: function (feature, layer) {
            const p = feature.properties;
            const label = escapeHTML(p.name || "(unnamed)");
            const rods = p.length_rods == null ? "N/A" : `${p.length_rods.toFixed(1)} rods`;
            layer.bindTooltip(portageTooltip(p), {sticky: true});
            const snappedNote = (p.start_snapped || p.end_snapped)
                ? '<span style="color:#7c3aed;font-size:11px;">Endpoint adjusted &mdash; not surveyed</span><br>'
                : "";
            let routingNote = "";
            if (p.routing_length_ok === false) {
                routingNote += '<span style="color:#c2410c;font-size:11px;"><b>Length review needed:</b> recorded rods and mapped trail geometry disagree; routing uses the longer value.</span><br>';
            }
            if (p.routing_type_a === "unresolved" || p.routing_type_b === "unresolved") {
                routingNote += '<span style="color:#c2410c;font-size:11px;"><b>Routing review needed:</b> at least one landing lacks a confirmed water connection.</span><br>';
            }
            if (p.usfs_id === 5213 && p.lake_a === "Moose" && p.lake_b === "Flash" && p.routing_type_a === "unresolved") {
                routingNote += "The map uses an approximate 41 m approach to Moose Lake. Verify the landing before travel.<br>";
            }
            if (!routingNote && p.routing_status === "review") routingNote = "<b>Routing review needed.</b><br>";
            if (p.estimated_approach) routingNote += `Estimated access to ${escapeHTML(p.estimated_approach.water)}. ${escapeHTML(p.estimated_approach.basis)}<br>`;
            bindFeatureInfo(layer,
                `<b>Portage #${escapeHTML(p.portage_number ?? "N/A")}</b> (USFS ID ${escapeHTML(p.usfs_id ?? "N/A")})<br>` +
                `${label} &mdash; ${rods}<br>` +
                `${escapeHTML(p.lake_a || "N/A")} &rarr; ${escapeHTML(p.lake_b || "N/A")}<br>` +
                snappedNote +
                routingNote +
                `<span style="font-size:11px; color:#555;">` +
                `unique_guid_a=${escapeHTML(p.unique_guid_a ?? "N/A")} &middot; ` +
                `unique_guid_b=${escapeHTML(p.unique_guid_b ?? "N/A")}</span>`
            );
        }
    }).addTo(map);

    // ADDED: burn area rendering
    const FIRE_STYLE = { color: "#9a3412", weight: 1.5, fillColor: "#ea580c", fillOpacity: 0.28, dashArray: "4 3" };
    const firesLayer = L.geoJSON(fires, {
        style: FIRE_STYLE,
        onEachFeature: function (feature, layer) {
            const p = feature.properties || {};
            const label = escapeHTML(p.incident_name || p.name || "Burn area");
            layer.bindTooltip(label);
        }
    }).addTo(map);

    const legend = L.control({ position: "bottomright" });
    legend.onAdd = function () {
        const div = L.DomUtil.create("div", "legend");
        div.innerHTML = `
            <details><summary>Map legend</summary><b>Portages</b><br>
            <span style="display:inline-block;width:20px;border-top:3px solid #0f5c2e;margin-right:4px;"></span>Portage (surveyed)<br>
            <span style="display:inline-block;width:20px;border-top:3px dashed #7c3aed;margin-right:4px;"></span>Portage (endpoint adjusted)<br>
            <span style="display:inline-block;width:20px;border-top:3px dotted #c2410c;margin-right:4px;"></span>Portage (routing review needed)<br>
            <b>Rivers &amp; streams</b><br>
            <span style="display:inline-block;width:20px;border-top:2px solid #0891b2;margin-right:4px;"></span>Mapped routable river/stream<br>
            <span style="display:inline-block;width:20px;border-top:2px dashed #0e7490;margin-right:4px;"></span>Additional perennial stream (unverified)<br>
            <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#f59e0b;border:2px solid white;box-shadow:0 0 2px rgba(0,0,0,0.5);margin-right:4px;vertical-align:middle;"></span>Entry point<br>
            <span style="display:inline-block;width:14px;height:10px;background:#ea580c;opacity:0.5;border:1px dashed #9a3412;margin-right:4px;vertical-align:middle;"></span>Burn area</details>
        `;
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
    };
    legend.addTo(map);

    const extraStream = p => !p.routable && p.strm_type === "Stream (Perennial)";
    const riversLayer = L.geoJSON(rivers, {
        style: (feature) => ({
            color: extraStream(feature.properties) ? "#0e7490" : "#0891b2",
            weight: feature.properties.routable ? 2 : 1.5,
            opacity: feature.properties.routable ? 0.85 : 0.6,
            dashArray: feature.properties.routable ? null : extraStream(feature.properties) ? "5 4" : "1 4"
        }),
        onEachFeature: function (feature, layer) {
            const p = feature.properties;
            const note = extraStream(p) ? " (paddling unverified)" : "";
            layer.bindTooltip(`${escapeHTML(p.name || "Unnamed stream")} &mdash; ${escapeHTML(p.strm_type || "Unknown type")}${note}`);
        }
    }).addTo(map);

    // Keep portages selectable where they overlap streams and burn polygons.
    portagesLayer.bringToFront();
    const campsitesLayer = L.markerClusterGroup();
    L.geoJSON(campsites, {
        pointToLayer: function (feature, latlng) {
            return L.circleMarker(latlng, {
                radius: 4,
                color: "#c53030",
                fillColor: "#c53030",
                fillOpacity: 1
            });
        },
        onEachFeature: function (feature, layer) {
            const p = feature.properties;
            const dist = p.distance_to_lake == null ? "N/A" : `${p.distance_to_lake.toFixed(1)} m`;
            const [lon, lat] = feature.geometry.coordinates;
            layer.on("click", async () => {
                if (mode !== "explore") return;
                resetSelection();
                const request = selectionRequest;
                showInfo(
                    `<b>Campsite:</b> ${escapeHTML(p.camp_id ?? "N/A")}<br>` +
                    `<b>Lake:</b> ${escapeHTML(p.lake_name || "N/A")}<br>` +
                    `<b>Status:</b> ${escapeHTML(p.status || "N/A")}<br>` +
                    `<b>District:</b> ${escapeHTML(p.district || "N/A")}<br>` +
                    `<b>Location:</b> ${lat.toFixed(5)}, ${lon.toFixed(5)}<br>` +
                    `<b>Distance to matched lake:</b> ${dist}`
                );
                const directory = await directoryReady;
                if (request === selectionRequest) {
                    content.insertAdjacentHTML("beforeend", campsiteReportHTML(directory?.campsites?.[p.camp_id]));
                }
            });
        }
    }).addTo(campsitesLayer);
    campsitesLayer.addTo(map);

    const entryPointsLayer = L.geoJSON(entryPoints, {
        pointToLayer: function (feature, latlng) {
            return L.marker(latlng, {
                icon: L.divIcon({
                    className: "entry-point-icon",
                    html: '<div style="background:#f59e0b;border:2px solid white;' +
                          'border-radius:50%;width:14px;height:14px;' +
                          'box-shadow:0 0 3px rgba(0,0,0,0.5);"></div>',
                    iconSize: [14, 14],
                    iconAnchor: [7, 7]
                })
            });
        },
        onEachFeature: function (feature, layer) {
            const p = feature.properties;
            const locationNote = p.location_count > 1
                ? `<br><span style="font-size:11px; color:#555;">Official location ${escapeHTML(p.location_index)} of ${escapeHTML(p.location_count)}</span>`
                : "";
            const attachment = (p.attachments || [])[0];
            let routingNote = "No routing attachment";
            if (attachment) {
                const distance = attachment.connector_distance_m >= 1000
                    ? `${(attachment.connector_distance_m / 1000).toFixed(2)} km`
                    : `${attachment.connector_distance_m.toFixed(0)} m`;
                const rods = attachment.initial_rods > 0
                    ? `; ${attachment.initial_rods.toFixed(0)} recorded rods from marker`
                    : "";
                routingNote = `${escapeHTML(attachment.label)}; ${distance} connector${rods}; ` +
                    `${escapeHTML(attachment.confidence)} confidence`;
            }
            if (p.routing_status === "review") {
                routingNote += '<br><span style="color:#c2410c;"><b>Review needed:</b> no verified route from this attachment to a mapped lake.</span>';
            } else if (p.routing_status === "regional") {
                routingNote += "<br>Routes from this entry stay within its regional network.";
            } else if (p.routing_issue === "review_grade_attachment") {
                routingNote += '<br><span style="color:#c2410c;"><b>Review recommended:</b> this inferred connector is usable for planning but should be verified.</span>';
            }
            const lon = feature.geometry.coordinates[0].toFixed(6);
            const lat = feature.geometry.coordinates[1].toFixed(6);
            bindFeatureInfo(layer,
                `<b>Entry Point ${escapeHTML(p.code ?? "")}</b><br>` +
                `${escapeHTML(p.name || "(unnamed)")}<br>` +
                `<span style="font-size:11px; color:#555;">` +
                `Official Forest Service point: ${lat}, ${lon}<br>` +
                `Routing attachment: ${routingNote}</span>${locationNote}`
            );
        }
    }).addTo(map);

    // Add the non-interactive outline last so the soft boundary stays legible.
    boundaryOutline.addTo(map);

    const layerControl = L.control.layers(
        { "Street map": streetMap, "Topographic": topoMap },
        {
            "Lakes": lakesLayer,
            "Campsites": campsitesLayer,
            "Portages": portagesLayer,
            "Rivers & streams": riversLayer,
            "Entry points": entryPointsLayer,
            "Burn areas": firesLayer,
            "BWCA boundary": boundaryOutline,
        },
        { collapsed: true }
    ).addTo(map);

    directoryReady.then(directory => {
        if (!directory) return;
        const {places, outfitters} = directory;
        layerControl.addOverlay(placeLayer(places.filter(p => p.guid), "#73419a"), "Points of interest");
        layerControl.addOverlay(placeLayer(places.filter(p => p.gnis), "#006a89"), "Landmarks");
        layerControl.addOverlay(placeLayer(outfitters, "#ae5813"), "Outfitters");
    });

    if (!boundaryBounds.isValid()) map.fitBounds(lakesLayer.getBounds());
    function zoomToLakeFromHash() {
  try {
        const guid = new URLSearchParams(location.hash.slice(1)).get("lake");
        if (!guid) return;
        const layer = lakeLayersByGuid.get(guid);
        if (!layer) return;
        map.fitBounds(layer.getBounds(), { maxZoom: 14 });
        if (mode === "explore" && lakeDetailsEnabled.checked) openLakeData(layer, guid);
      } catch (err) { console.error("lake hash zoom failed", err); }
    }
    zoomToLakeFromHash();
    window.addEventListener("hashchange", zoomToLakeFromHash);

    const engine = GraphEngine.createGraphEngine(turf, lakes, rivers, fires);
    const {
        nodes, adjacency, addNode, removeNode, addEdge,
        ensurePaddleAttachment, wireRiverSnapEdges, clearRiverSnapEdges
    } = engine;
    let graphLoaded = false;
    let graphLoadPromise = null;

    // A checked-in precomputed dump can lag a corrected portage layer.  Fill
    // only absent portage nodes/edges here so a data-only portage fix cannot
    // leave an official entry isolated. A full APP.py rebuild makes this loop
    // a no-op because all segments are already in the dump.
    function fillMissingPortages() {
        for (const feature of portages.features) {
            const p = feature.properties;
            const coords = feature.geometry.coordinates;
            const nodeA = `portage:${p.portage_number}:a`;
            const nodeB = `portage:${p.portage_number}:b`;
            const lakeA = Object.prototype.hasOwnProperty.call(p, "routing_lake_guid_a")
                ? p.routing_lake_guid_a : p.unique_guid_a;
            const lakeB = Object.prototype.hasOwnProperty.call(p, "routing_lake_guid_b")
                ? p.routing_lake_guid_b : p.unique_guid_b;
            if (!nodes.has(nodeA)) addNode(nodeA, lakeA, coords[0]);
            if (!nodes.has(nodeB)) addNode(nodeB, lakeB, coords[coords.length - 1]);
            const alreadyLoaded = (adjacency.get(nodeA) || []).some(
                edge => edge.to === nodeB && edge.kind === "portage"
            );
            if (!alreadyLoaded) {
                addEdge(
                    nodeA, nodeB,
                    p.routing_length_m ?? p.length_rods * GraphEngine.ROD_TO_METERS,
                    "portage", feature.geometry
                );
            }
        }
    }

    function ensureGraphLoaded() {
        if (graphLoaded) return Promise.resolve();
        if (!graphLoadPromise) {
            setStatus("Loading the route network…");
            graphLoadPromise = fetch(PADDLE_EDGES_URL)
                .then(response => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.json();
                })
                .then(data => {
                    GraphEngine.loadPrecomputed(engine, data, portages);
                    fillMissingPortages();
                    graphLoaded = true;
                    setStatus("Click a point on a lake to start a route.");
                })
                .catch(error => {
                    graphLoadPromise = null;
                    setStatus("Could not load the route network. Try route mode again.");
                    throw error;
                });
        }
        return graphLoadPromise;
    }

    const lakeSearchRows = lakes.features.map(feature => ({
        feature,
        bbox: turf.bbox(feature),
        boundary: null,
    }));

    function bboxContains(bbox, coord) {
        return coord[0] >= bbox[0] && coord[0] <= bbox[2] &&
            coord[1] >= bbox[1] && coord[1] <= bbox[3];
    }

    function findLakeAtPoint(coord) {
        for (const row of lakeSearchRows) {
            if (!bboxContains(row.bbox, coord)) continue;
            if (turf.booleanPointInPolygon(coord, row.feature)) return row.feature;
        }
        return null;
    }

    function nearestLake(coord) {
        let best = null;
        let bestDist = Infinity;
        let bestCoord = coord;
        const nearbyBox = turf.bbox(turf.buffer(turf.point(coord), 0.2, {units: "kilometers"}));
        for (const row of lakeSearchRows) {
            if (!(row.bbox[0] <= nearbyBox[2] && row.bbox[2] >= nearbyBox[0] &&
                    row.bbox[1] <= nearbyBox[3] && row.bbox[3] >= nearbyBox[1])) continue;
            if (!row.boundary) row.boundary = turf.polygonToLine(row.feature);
            const nearest = turf.nearestPointOnLine(row.boundary, coord, { units: "meters" });
            if (nearest.properties.pointDistance < bestDist) {
                bestDist = nearest.properties.pointDistance;
                best = row.feature;
                bestCoord = nearest.geometry.coordinates;
            }
        }
        return { feature: best, coord: bestCoord, distance: bestDist };
    }

    // ADDED: burn-area avoidance state - the checkbox below sets this
    let avoidBurnAreas = false;

    let routeLayer = null;
    let markerStart = null;
    let markerEnd = null;
    const entryAnchorNodes = new Set();

    function setStatus(text) {
        document.getElementById("route-status-text").textContent = text;
    }

    function clearRoute() {
        if (markerStart) map.removeLayer(markerStart);
        if (markerEnd) map.removeLayer(markerEnd);
        if (routeLayer) map.removeLayer(routeLayer);
        clearRiverSnapEdges();
        removeNode("start");
        removeNode("end");
        for (const nodeId of entryAnchorNodes) removeNode(nodeId);
        entryAnchorNodes.clear();
        markerStart = null;
        markerEnd = null;
        routeLayer = null;
        setStatus("Click a point on a lake to start a route.");
    }

    const reviewPortages = new Set(portages.features
        .filter(f => f.properties.routing_status === "review")
        .map(f => String(f.properties.portage_number)));

    function computeAndDrawRoute() {
        const algorithm = document.getElementById("route-algorithm").value;
        const streamMode = document.getElementById("stream-mode").value;
        const started = performance.now();
        const result = GraphEngine.shortestPath(engine, "start", "end", {
            algorithm, streamMode,
            avoidBurnAreas,
            allowEstimatedApproaches: document.getElementById("estimated-approaches").checked,
            carries: Number(document.getElementById("route-carries").value),
            geographicFloor: true,
        });
        const elapsedMs = performance.now() - started;
        if (routeLayer) map.removeLayer(routeLayer);

        if (!result) {
            const components = GraphEngine.componentLabels(engine);
            const disconnected = components.get("start") !== components.get("end");
            setStatus(disconnected
                ? "The current map data does not yet connect these areas. This is a data limitation, not a statement that travel is impossible."
                : streamMode === "off"
                    ? "No route with these settings. Try allowing additional perennial streams or estimated approaches."
                    : "This route requires an unverified connection. Enable estimated approaches to preview it.");
            return;
        }

        const segments = result.edges;

        const ROUTE_COLORS = { portage: "#7c2d12", paddle: "#1d4ed8", river: "#0891b2", approach: "#d97706" };

        routeLayer = L.geoJSON(
            segments.map((s) => ({ type: "Feature", properties: { kind: s.kind, perennial: s.perennial }, geometry: s.geometry })),
            {
                interactive: false,
                style: (feature) => ({
                    color: feature.properties.perennial && feature.properties.kind === "river" ? "#0e7490" : ROUTE_COLORS[feature.properties.kind],
                    smoothFactor: 0, // Keep shoreline bends when zooming out.
                    weight: 5,
                    opacity: 0.9,
                    dashArray: feature.properties.kind === "portage" ? "2 6" :
                        (feature.properties.kind === "approach" || feature.properties.perennial ? "8 6" : null)
                })
            }
        ).addTo(map);

        const rods = segments
            .filter((s) => s.kind === "portage")
            .reduce((sum, s) => sum + s.routeDistance / GraphEngine.ROD_TO_METERS, 0);
        const paddleKm = segments
            .filter((s) => s.kind === "paddle")
            .reduce((sum, s) => sum + s.routeDistance, 0) / 1000;
        const riverKm = segments
            .filter((s) => s.kind === "river")
            .reduce((sum, s) => sum + s.routeDistance, 0) / 1000;
        const approachKm = segments
            .filter((s) => s.kind === "approach")
            .reduce((sum, s) => sum + s.routeDistance, 0) / 1000;
        const hours = Math.floor(result.estimatedMinutes / 60);
        const minutes = Math.round(result.estimatedMinutes % 60);
        const timeText = hours ? `${hours} hr ${minutes} min` : `${minutes} min`;

        const reviewNumbers = new Set();
        for (const id of result.path) {
            const match = /^portage:(\d+):/.exec(id);
            if (match && reviewPortages.has(match[1])) reviewNumbers.add(match[1]);
        }
        const reviewNote = reviewNumbers.size
            ? ` Routing review needed for portage ${[...reviewNumbers].join(", ")}.` : "";

        const streamNote = segments.some(edge => edge.perennial)
            ? " Includes unverified perennial streams (dashed). Check passability and portages before travel." : "";
        const algorithmName = algorithm === "astar" ? "A*" : "Dijkstra";
        setStatus(
            `${algorithmName} route: ${(result.distance / 1000).toFixed(2)} km total ` +
            `(${rods.toFixed(0)} rods of portaging, ${paddleKm.toFixed(2)} km paddling, ` +
            `${riverKm.toFixed(2)} km river` +
            `${approachKm ? `, ${approachKm.toFixed(2)} km approximate approach` : ""}); ` +
            `estimated travel time ${timeText}. ` +
            `Searched ${result.expanded.toLocaleString()} graph nodes in ${elapsedMs.toFixed(1)} ms.${streamNote}${reviewNote}${segments.some((edge, i) => edge.kind === "approach" && (result.path[i].includes(":estimate") || edge.to.includes(":estimate"))) ? " This route includes an unverified connection. Check landing access and water conditions." : ""}`
        );
    }

    function makeRouteControls() {
        const div = L.DomUtil.create("div", "legend");
        div.style.minWidth = "220px";
        div.innerHTML = `
            <b>Route finder</b><br>
            <span id="route-status-text">Click a point on a lake to start a route.</span>
            <div style="margin-top:8px; padding-top:8px; border-top:1px solid #e5e7eb;">
                <label for="route-algorithm" style="display:block; margin-bottom:4px;">Routing algorithm</label>
                <select id="route-algorithm" style="width:100%; margin-bottom:8px; padding:5px; border:1px solid #d1d5db; border-radius:4px; background:white;">
                    <option value="astar">A* (faster shortest route)</option>
                    <option value="dijkstra">Dijkstra (baseline)</option>
                </select>
                <label style="display:block;margin-bottom:8px;"><input type="checkbox" id="estimated-approaches"> Include estimated approaches (unverified)</label>
                <label for="stream-mode">Additional perennial streams (unverified)</label>
                <select id="stream-mode" style="width:100%; margin-bottom:8px; padding:5px;">
                    <option value="auto">Use if otherwise disconnected</option>
                    <option value="include">Include in every search</option>
                    <option value="off">Exclude</option>
                </select>
                <label for="route-carries" style="display:block; margin-bottom:4px;">Portage carry</label>
                <select id="route-carries" style="width:100%; margin-bottom:8px; padding:5px; border:1px solid #d1d5db; border-radius:4px; background:white;">
                    <option value="1">Single carry</option>
                    <option value="3">Double carry</option>
                </select>
                <label style="display:flex; align-items:center; gap:6px; cursor:pointer; user-select:none;">
                    <input type="checkbox" id="avoid-burn-checkbox" style="accent-color:#ea580c; width:15px; height:15px;" />
                    <span>Prefer unburned portages</span>
                </label>
            </div>
            <button id="route-clear-btn" style="margin-top:8px; width:100%; padding:5px 0; border:1px solid #d1d5db; border-radius:4px; background:#f9fafb; cursor:pointer;">Clear route</button>
        `;
        L.DomEvent.disableClickPropagation(div);
        return div;
    };
    document.getElementById("route-controls").appendChild(makeRouteControls());
    function setMode(next) {
        mode = next;
        if (mode === "route") {
            resetSelection();
            ensureGraphLoaded().catch(error => console.error("route graph load failed", error));
        }
        document.getElementById("explore-mode").setAttribute("aria-pressed", String(mode === "explore"));
        document.getElementById("route-mode").setAttribute("aria-pressed", String(mode === "route"));
        lakeDetailsEnabled.closest("label").hidden = mode === "route";
        document.getElementById("lake-details").hidden = mode === "route";
        document.getElementById("route-controls").hidden = mode !== "route";
        document.getElementById("mode-help").textContent = mode === "route" ? "Click your start, then your destination. Lake details stay closed while you plan." : "Click a lake to explore its details. Your map stays clear.";
    }
    setMode(mode);
    document.getElementById("explore-mode").addEventListener("click", () => setMode("explore"));
    document.getElementById("route-mode").addEventListener("click", () => setMode("route"));
    document.getElementById("route-clear-btn").addEventListener("click", clearRoute);
    document.getElementById("route-algorithm").addEventListener("change", () => {
        if (nodes.has("start") && nodes.has("end")) computeAndDrawRoute();
    });
    document.getElementById("estimated-approaches").addEventListener("change", () => {
        if (nodes.has("start") && nodes.has("end")) computeAndDrawRoute();
    });
    document.getElementById("stream-mode").addEventListener("change", () => {
        if (nodes.has("start") && nodes.has("end")) computeAndDrawRoute();
    });
    document.getElementById("route-carries").addEventListener("change", () => {
        if (nodes.has("start") && nodes.has("end")) computeAndDrawRoute();
    });
    // ADDED: toggling the checkbox re-runs the search immediately if a route is already showing
    document.getElementById("avoid-burn-checkbox").addEventListener("change", (e) => {
        avoidBurnAreas = e.target.checked;
        if (nodes.has("start") && nodes.has("end")) computeAndDrawRoute();
    });

    function handleRouteClick(latlng, stream) {
        if (stream && document.getElementById("stream-mode").value === "off") {
            setStatus("Additional perennial streams are excluded. Change the stream setting to route from here.");
            return;
        }
        if (nodes.has("start") && nodes.has("end")) clearRoute();

        const clickCoord = [latlng.lng, latlng.lat];
        const role = nodes.has("start") ? "end" : "start";
        let lakeFeature = stream ? null : findLakeAtPoint(clickCoord);
        let snappedCoord = clickCoord;

        if (stream) {
            snappedCoord = engine.attachStreamClick(role, stream, clickCoord);
            if (!snappedCoord) {
                setStatus("This stream is missing from the routing network.");
                return;
            }
        } else if (!lakeFeature) {
            const nearest = nearestLake(clickCoord);
            if (!nearest.feature || nearest.distance > 200) {
                setStatus("That's too far from any lake - click closer to the water.");
                return;
            }
            lakeFeature = nearest.feature;
            snappedCoord = nearest.coord;
        }

        if (!stream) {
            addNode(role, lakeFeature.properties.unique_guid, snappedCoord);
            ensurePaddleAttachment(role);
            wireRiverSnapEdges(role, lakeFeature.properties.unique_guid, snappedCoord);
        }
        if (!(adjacency.get(role) || []).length) {
            removeNode(role);
            setStatus("Couldn't attach that point to this lake's route network. Try nearer a portage or the shore.");
            return;
        }
        const marker = L.marker([snappedCoord[1], snappedCoord[0]], {
            title: role === "start" ? "Start" : "End"
        }).addTo(map);

        if (role === "start") {
            markerStart = marker;
            setStatus("Click a second point to find a route.");
        } else {
            markerEnd = marker;
            computeAndDrawRoute();
        }
    }

    function handleEntryPointClick(feature, latlng) {
        if (feature.properties.routing_status === "review") {
            setStatus("This entry still needs a reviewed connection to the mapped lake network.");
            return;
        }
        const candidates = feature.properties.attachments || [];
        const preferred = candidates.filter(a => a.confidence !== "review");
        const attachments = preferred.length ? preferred : candidates;
        const usesReviewAttachment = attachments.some(
            attachment => attachment.confidence === "review"
        );
        if (!attachments.length) {
            setStatus("This official entry location still needs a reviewed routing attachment.");
            return;
        }
        if (nodes.has("start") && nodes.has("end")) clearRoute();

        const coord = [latlng.lng, latlng.lat];
        const role = nodes.has("start") ? "end" : "start";
        nodes.set(role, { lakeId: null, coord });
        adjacency.set(role, []);
        let connected = 0;
        attachments.forEach((attachment, index) => {
            const targetCoord = attachment.route_coordinates;
            let targetNode = attachment.node_id;
            if (targetNode && !nodes.has(targetNode)) targetNode = null;
            if (!targetNode && attachment.lake_guid && Array.isArray(targetCoord)) {
                targetNode = `${role}:entry:${index}`;
                addNode(targetNode, attachment.lake_guid, targetCoord);
                ensurePaddleAttachment(targetNode);
                wireRiverSnapEdges(targetNode, attachment.lake_guid, targetCoord);
                entryAnchorNodes.add(targetNode);
            }
            if (!targetNode) return;
            const geometry = attachment.connector_geometry ||
                turf.lineString([coord, targetCoord]).geometry;
            const weight = attachment.edge_kind === "portage"
                ? attachment.initial_rods * GraphEngine.ROD_TO_METERS
                : attachment.connector_distance_m;
            addEdge(role, targetNode, weight, attachment.edge_kind || "approach", geometry);
            connected++;
        });
        if (!connected) {
            removeNode(role);
            setStatus("This entry's routing attachment is missing from the current graph. Rebuild the map data.");
            return;
        }
        const marker = L.marker(latlng, { title: role === "start" ? "Start" : "End" }).addTo(map);

        if (role === "start") {
            markerStart = marker;
            setStatus(usesReviewAttachment
                ? "Review-grade entry connector: verify the marked approach. Click a second point to find a route."
                : "Click a second point to find a route.");
        } else {
            markerEnd = marker;
            computeAndDrawRoute();
        }
    }

    const handledClicks = new WeakSet();
    async function routeClick(e, layerType = "water") {
        if (mode !== "route") return;
        if (e.originalEvent) {
            if (handledClicks.has(e.originalEvent)) return;
            handledClicks.add(e.originalEvent);
        }
        try {
            await ensureGraphLoaded();
            if (layerType === "portage") {
                if (nodes.has("start") && nodes.has("end")) clearRoute();
                const role = nodes.has("start") ? "end" : "start";
                const feature = e.layer.feature;
                const coord = engine.attachPortageLanding(role, feature, [e.latlng.lng, e.latlng.lat]);
                if (!coord) {
                    setStatus("This portage landing is missing from the routing graph.");
                    return;
                }
                const marker = L.marker([coord[1], coord[0]]).addTo(map);
                if (role === "start") {
                    markerStart = marker;
                    setStatus(`Starting at the nearer landing of portage ${feature.properties.portage_number}. Click your destination.`);
                } else {
                    markerEnd = marker;
                    computeAndDrawRoute();
                }
            } else if (layerType === "entry") handleEntryPointClick(e.layer.feature, e.latlng);
            else handleRouteClick(e.latlng, layerType === "stream" ? e.layer.feature : null);
        } catch (error) {
            console.error("route graph unavailable", error);
        }
    }
    map.on("click", e => routeClick(e));
    portagesLayer.on("click", e => routeClick(e, "portage"));
    campsitesLayer.on("click", e => routeClick(e));
    riversLayer.on("click", e => routeClick(e, extraStream(e.layer.feature.properties) ? "stream" : "water"));
    entryPointsLayer.on("click", e => routeClick(e, "entry"));
    }

    Promise.all([
        fetchGeoJSON(LAKES_URL),
        fetch(CAMPSITES_URL).then((r) => r.json()),
        fetch(PORTAGES_URL).then((r) => r.json()),
        fetch(RIVERS_URL).then((r) => r.json()),
        fetch(ENTRY_POINTS_URL).then((r) => r.json()),
        fetch(BOUNDARY_URL).then((r) => r.json()),
        fetch(FIRES_URL).then((r) => r.json()),
    ])
        .then(([lakes, campsites, portages, rivers, entryPoints, boundary, fires]) =>
            init(lakes, campsites, portages, rivers, entryPoints, boundary, fires))
        .catch((err) => {
            console.error("Failed to load map data:", err);
            document.getElementById("map").textContent = `Could not load the map: ${err.message}. Check that the server is running and rebuild with APP.py if needed.`;
        });
