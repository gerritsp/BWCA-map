(() => {
    const key = "bwca.firstTrip.v1";
    const list = document.querySelector("#packing");
    const items = [...list.querySelectorAll('input[type="checkbox"]')];
    const overnight = list.querySelector('[value="overnight"]');
    const storage = list.querySelector("#storage");
    const unavailable = "Storage unavailable. Print your list before leaving this page.";

    function render() {
        for (const section of list.querySelectorAll("[data-overnight]")) {
            section.hidden = !overnight.checked;
        }
        const visible = items.filter(item => !item.closest("[hidden]"));
        const packed = visible.filter(item => item.checked).length;
        const trip = overnight.checked ? "Overnight" : "Day trip";
        list.querySelector("#progress").textContent = trip + " · " + packed + " of " + visible.length + " packed";
    }

    try {
        const saved = JSON.parse(localStorage.getItem(key));
        if (saved && Array.isArray(saved.packed)) {
            list.querySelector(saved.day ? '[value="day"]' : '[value="overnight"]').checked = true;
            for (const item of items) item.checked = saved.packed.includes(item.id);
        }
        storage.textContent = "Your checklist saves in this browser. Switch trips without losing checked items.";
    } catch {
        storage.textContent = unavailable;
    }

    list.addEventListener("change", () => {
        render();
        try {
            const packed = items.filter(item => item.checked).map(item => item.id);
            localStorage.setItem(key, JSON.stringify({ day: !overnight.checked, packed }));
        } catch {
            storage.textContent = unavailable;
        }
    });
    list.querySelector("#print").addEventListener("click", () => window.print());
    list.querySelector(".tools").hidden = false;
    render();
})();
