document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // CONFIGURATION
    // ==========================================

    const API = {
        overview: "/log/api/overview",
        firewall: "/log/api/firewall",
        system: "/log/api/system"
    };

    const REFRESH_INTERVAL = 3000;

    // ==========================================
    // DOM ELEMENTS
    // ==========================================

    const elements = {
        tabs: document.querySelectorAll(".log-tab"),

        tableBody: document.getElementById("log-table-body"),

        pauseButton: document.getElementById("pause-button"),
        refreshButton: document.getElementById("refresh-button"),

        searchInput: document.getElementById("search-input"),
        actionFilter: document.getElementById("action-filter"),
        severityFilter: document.getElementById("severity-filter"),
        limitFilter: document.getElementById("limit-filter"),

        actionFilterGroup: document.getElementById("action-filter-group"),
        severityFilterGroup: document.getElementById("severity-filter-group"),

        clearFilterButton: document.getElementById("clear-filter-button"),

        logCount: document.getElementById("log-count"),
        lastUpdated: document.getElementById("last-updated"),
        statusText: document.getElementById("log-status-text"),

        previousButton: document.getElementById("previous-button"),
        nextButton: document.getElementById("next-button"),
        pageInfo: document.getElementById("page-info")
    };

    // ==========================================
    // STATE
    // ==========================================

    let currentTab = "overview";
    let currentPage = 1;

    let logs = [];

    let paused = false;
    let loading = false;

    let refreshTimer = null;

    // ==========================================
    // UTILITIES
    // ==========================================

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[character]);
    }

    function formatTime(timestamp) {
        if (!timestamp) return "-";

        const date = new Date(timestamp);

        if (Number.isNaN(date.getTime())) return "-";

        return date.toLocaleString();
    }

    function getValue(value) {
        return value === undefined || value === null || value === ""
            ? "-"
            : escapeHTML(value);
    }

    // ==========================================
    // FILTER VISIBILITY
    // ==========================================

    function updateFilterVisibility() {

        elements.actionFilterGroup.style.display =
            currentTab === "system" ? "none" : "";

        elements.severityFilterGroup.style.display =
            currentTab === "firewall" ? "none" : "";
    }

    // ==========================================
    // FETCH LOGS
    // ==========================================

    async function fetchLogs() {

        if (loading) return;

        loading = true;

        try {

            const params = new URLSearchParams();

            const search = elements.searchInput.value.trim();
            const action = elements.actionFilter.value;
            const severity = elements.severityFilter.value;

            params.set("limit", elements.limitFilter.value);

            if (search) {
                params.set("search", search);
            }

            if (action && currentTab !== "system") {
                params.set("action", action);
            }

            if (severity && currentTab !== "firewall") {
                params.set("severity", severity);
            }

            const response = await fetch(
                `${API[currentTab]}?${params.toString()}`,
                {
                    headers: {
                        "Accept": "application/json"
                    }
                }
            );

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const result = await response.json();

            if (!result.success || !Array.isArray(result.logs)) {
                throw new Error("Invalid log response");
            }

            logs = result.logs;

            currentPage = 1;

            renderLogs();

            elements.lastUpdated.textContent =
                new Date().toLocaleTimeString();

            elements.statusText.textContent =
                paused ? "Paused" : "Live";

        } catch (error) {

            console.error("[LOG]", error);

            elements.tableBody.innerHTML = `
                <tr>
                    <td colspan="9" class="empty-log">
                        Unable to load logs.
                    </td>
                </tr>
            `;

        } finally {

            loading = false;

        }
    }

    // ==========================================
    // RENDER LOGS
    // ==========================================

    function renderLogs() {

        const limit = Number(elements.limitFilter.value);

        const totalPages = Math.max(
            1,
            Math.ceil(logs.length / limit)
        );

        if (currentPage > totalPages) {
            currentPage = totalPages;
        }

        const start = (currentPage - 1) * limit;

        const pageLogs = logs.slice(start, start + limit);

        elements.logCount.textContent = logs.length;

        elements.pageInfo.textContent =
            `Page ${currentPage} / ${totalPages}`;

        elements.previousButton.disabled = currentPage <= 1;
        elements.nextButton.disabled = currentPage >= totalPages;

        if (pageLogs.length === 0) {

            elements.tableBody.innerHTML = `
                <tr>
                    <td colspan="9" class="empty-log">
                        No logs found.
                    </td>
                </tr>
            `;

            return;
        }

        elements.tableBody.innerHTML = pageLogs.map(log => {

            const type = log.type || "-";

            const severity = log.severity || "-";

            const action = log.action || "-";

            return `
                <tr>

                    <td>${formatTime(log.timestamp)}</td>

                    <td>
                        <span class="log-type ${escapeHTML(type)}">
                            ${escapeHTML(type)}
                        </span>
                    </td>

                    <td>
                        <span class="severity ${escapeHTML(severity)}">
                            ${escapeHTML(severity)}
                        </span>
                    </td>

                    <td>${getValue(log.interface)}</td>

                    <td>${getValue(log.source)}</td>

                    <td>${getValue(log.destination)}</td>

                    <td>${getValue(log.protocol)}</td>

                    <td>
                        <span class="log-action ${escapeHTML(action)}">
                            ${escapeHTML(action)}
                        </span>
                    </td>

                    <td>${getValue(log.message)}</td>

                </tr>
            `;

        }).join("");
    }

    // ==========================================
    // TAB SWITCHING
    // ==========================================

    function switchTab(tab) {

        if (!API[tab]) return;

        currentTab = tab;
        currentPage = 1;

        elements.tabs.forEach(button => {

            button.classList.toggle(
                "active",
                button.dataset.tab === tab
            );

        });

        updateFilterVisibility();

        fetchLogs();
    }

    elements.tabs.forEach(button => {

        button.addEventListener("click", () => {
            switchTab(button.dataset.tab);
        });

    });

    // ==========================================
    // PAUSE / RESUME
    // ==========================================

    elements.pauseButton.addEventListener("click", () => {

        paused = !paused;

        elements.pauseButton.textContent =
            paused ? "Resume" : "Pause";

        elements.statusText.textContent =
            paused ? "Paused" : "Live";

    });

    // ==========================================
    // MANUAL REFRESH
    // ==========================================

    elements.refreshButton.addEventListener("click", fetchLogs);

    // ==========================================
    // FILTER EVENTS
    // ==========================================

    let searchTimeout = null;

    elements.searchInput.addEventListener("input", () => {

        clearTimeout(searchTimeout);

        searchTimeout = setTimeout(() => {
            fetchLogs();
        }, 400);

    });

    elements.actionFilter.addEventListener("change", fetchLogs);

    elements.severityFilter.addEventListener("change", fetchLogs);

    elements.limitFilter.addEventListener("change", () => {
        currentPage = 1;
        fetchLogs();
    });

    elements.clearFilterButton.addEventListener("click", () => {

        elements.searchInput.value = "";
        elements.actionFilter.value = "";
        elements.severityFilter.value = "";
        elements.limitFilter.value = "100";

        currentPage = 1;

        fetchLogs();

    });

    // ==========================================
    // PAGINATION
    // ==========================================

    elements.previousButton.addEventListener("click", () => {

        if (currentPage > 1) {
            currentPage--;
            renderLogs();
        }

    });

    elements.nextButton.addEventListener("click", () => {

        const limit = Number(elements.limitFilter.value);

        const totalPages = Math.ceil(logs.length / limit);

        if (currentPage < totalPages) {
            currentPage++;
            renderLogs();
        }

    });

    // ==========================================
    // AUTO REFRESH
    // ==========================================

    refreshTimer = setInterval(() => {

        if (!paused && !loading) {
            fetchLogs();
        }

    }, REFRESH_INTERVAL);

    // ==========================================
    // INITIALIZATION
    // ==========================================

    updateFilterVisibility();

    fetchLogs();

});