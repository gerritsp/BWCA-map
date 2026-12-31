// Local nickname only. Keep the survey records and graph keyed by their original GUID.
function lakeDisplayName(guid, name) {
    if (guid === "{27A50AEB-EE78-4D3A-A4BE-B1D3DA289BAB}" && (!name || name === "Unnamed")) {
        return "Gerrits Lake";
    }
    return name || "Unnamed lake";
}
