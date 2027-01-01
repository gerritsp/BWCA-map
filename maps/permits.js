(() => {
    const byId = id => document.getElementById(id);
    const trip = byId("trip"), date = byId("date"), entry = byId("entry");
    const official = "https://www.recreation.gov/permits/233396";
    const today = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    date.min = today;
    date.value = today;
    const entries = new Map();

    function update() {
        const valid = date.value && date.validity.valid;
        const month = Number(date.value.slice(5, 7));
        const quota = trip.value !== "day" && month >= 5 && month <= 9;
        const button = byId("calendar");
        button.href = official;
        button.textContent = "View official permit rules →";
        byId("note").textContent = "";
        byId("selection").textContent = "";
        if (!valid) {
            byId("title").textContent = "Choose an entry date";
            byId("advice").textContent = "Select today or a future date to check the permit requirement.";
            return;
        }
        if (!quota) {
            byId("title").textContent = "Self-issued permit";
            byId("advice").textContent = "No reservation needed. Pick up a self-issued permit at a BWCA entry kiosk or Forest Service office.";
            return;
        }
        byId("title").textContent = "Quota permit required";
        byId("advice").textContent = "Check the calendar for remaining permits. Confirm the trip type and date, then find your entry point.";
        const day = new Date(date.value + "T12:00:00Z").toLocaleDateString("en-US", {dateStyle:"long", timeZone:"UTC"});
        byId("selection").textContent = [trip.selectedOptions[0].text, day,
            entry.value ? entry.selectedOptions[0].text : ""].filter(Boolean).join(" · ");
        const url = new URL(official + "/registration/detailed-availability");
        if (trip.value === "paddle") {
            url.searchParams.set("type", "OvernightPaddle");
            url.searchParams.set("date", date.value + "T00:00:00.000Z");
        }
        button.href = trip.value === "paddle" ? url.href : official;
        button.textContent = "Check availability on Recreation.gov →";
        byId("note").textContent = "Live counts are on Recreation.gov. Select the entry there and reselect the date if needed.";
    }

    function listEntries(code = "") {
        entry.replaceChildren(new Option("All entry points", ""));
        for (const [key, point] of entries) {
            if (trip.value === "motor" ? point.access_type !== "day use motor" : point.access_type === "day use motor") continue;
            entry.add(new Option("#" + key + " · " + point.name, key));
        }
        byId("entry-label").hidden = entries.size === 0 || !["motor", "paddle"].includes(trip.value);
        if (code && entries.has(code)) entry.value = code;
        update();
    }

    trip.addEventListener("change", () => listEntries());
    date.addEventListener("input", update);
    entry.addEventListener("change", update);
    document.querySelector(".fields").hidden = false;
    update();
    fetch("bwca_graph_map_entry_points.json").then(response => {
        if (!response.ok) throw Error("Entry points unavailable");
        return response.json();
    }).then(data => {
        for (const {properties: point} of data.features) entries.set(String(point.code), point);
        const code = new URLSearchParams(location.search).get("entry");
        if (entries.get(code)?.access_type === "day use motor") trip.value = "motor";
        listEntries(code);
    }).catch(() => {
        byId("entry-label").hidden = true;
        // The official link and season check work even when the map data is offline.
    });
})();
