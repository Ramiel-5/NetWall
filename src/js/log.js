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

        interfaceFilter: document.getElementById("interface-filter"),
        actionFilter: document.getElementById("action-filter"),
        protocolFilter: document.getElementById("protocol-filter"),
        severityFilter: document.getElementById("severity-filter"),
        limitFilter: document.getElementById("limit-filter"),

        interfaceFilterGroup:
            document.getElementById("interface-filter-group"),

        actionFilterGroup:
            document.getElementById("action-filter-group"),

        protocolFilterGroup:
            document.getElementById("protocol-filter-group"),

        severityFilterGroup:
            document.getElementById("severity-filter-group"),

        clearFilterButton:
            document.getElementById("clear-filter-button"),

        logCount: document.getElementById("log-count"),
        lastUpdated: document.getElementById("last-updated"),
        statusText: document.getElementById("log-status-text"),

        previousButton:
            document.getElementById("previous-button"),

        nextButton:
            document.getElementById("next-button"),

        pageInfo:
            document.getElementById("page-info")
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
    let searchTimeout = null;

    let requestController = null;
    let requestId = 0;

    // ==========================================
    // UTILITIES
    // ==========================================

    function escapeHTML(value) {

        return String(value ?? "").replace(
            /[&<>"']/g,
            character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#039;"
            })[character]
        );

    }

    function getValue(value) {

        if (
            value === undefined ||
            value === null ||
            value === ""
        ) {
            return "-";
        }

        return escapeHTML(value);

    }

    function formatTime(timestamp) {

        if (!timestamp) {
            return "-";
        }

        const date = new Date(timestamp);

        if (Number.isNaN(date.getTime())) {
            return "-";
        }

        return date.toLocaleString();

    }

    function normalizeValue(value) {

        return String(value ?? "")
            .trim()
            .toLowerCase();

    }

    function getLogTime(log) {

        return log.time || log.timestamp || null;

    }

    function getLogInterface(log) {

        return (
            log.interface ||
            log.inputInterface ||
            log.outputInterface ||
            ""
        );

    }

    function getLogSeverity(log) {

        return (
            log.severity ||
            log.priority ||
            ""
        );

    }

    function getLogAction(log) {

        return log.action || "";

    }

    function getLogProtocol(log) {

        return log.protocol || "";

    }

    // ==========================================
    // STATUS
    // ==========================================

    function updateStatus() {

        if (loading) {
            elements.statusText.textContent = "Loading";
            return;
        }

        elements.statusText.textContent =
            paused ? "Paused" : "Live";

    }

    // ==========================================
    // FILTER VISIBILITY
    // ==========================================

    function updateFilterVisibility() {

        const isFirewall = currentTab === "firewall";
        const isSystem = currentTab === "system";

        if (elements.interfaceFilterGroup) {
            elements.interfaceFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (elements.actionFilterGroup) {
            elements.actionFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (elements.protocolFilterGroup) {
            elements.protocolFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (elements.severityFilterGroup) {
            elements.severityFilterGroup.style.display =
                isFirewall ? "none" : "";
        }

    }

    // ==========================================
    // BUILD QUERY
    // ==========================================

    function buildQuery() {

        const params = new URLSearchParams();

        params.set(
            "limit",
            elements.limitFilter.value
        );

        const search =
            elements.searchInput.value.trim();

        const interfaceName =
            elements.interfaceFilter?.value || "";

        const action =
            elements.actionFilter.value;

        const protocol =
            elements.protocolFilter?.value || "";

        const severity =
            elements.severityFilter.value;

        if (search) {
            params.set("search", search);
        }

        if (
            interfaceName &&
            currentTab !== "system"
        ) {
            params.set("interface", interfaceName);
        }

        if (
            action &&
            currentTab !== "system"
        ) {
            params.set("action", action);
        }

        if (
            protocol &&
            currentTab !== "system"
        ) {
            params.set("protocol", protocol);
        }

        if (
            severity &&
            currentTab !== "firewall"
        ) {
            params.set("severity", severity);
        }

        return params;

    }

    // ==========================================
    // FETCH LOGS
    // ==========================================

    async function fetchLogs() {

        if (requestController) {
            requestController.abort();
        }

        const controller = new AbortController();

        requestController = controller;

        const currentRequestId = ++requestId;

        loading = true;

        updateStatus();

        elements.refreshButton.disabled = true;

        try {

            const params = buildQuery();

            const response = await fetch(
                `${API[currentTab]}?${params.toString()}`,
                {
                    method: "GET",

                    headers: {
                        "Accept": "application/json"
                    },

                    signal: controller.signal
                }
            );

            if (!response.ok) {
                throw new Error(
                    `HTTP ${response.status}`
                );
            }

            const result = await response.json();

            if (!result.success) {
                throw new Error(
                    result.message || "Unable to retrieve logs."
                );
            }

            if (!Array.isArray(result.logs)) {
                throw new Error("Invalid log response.");
            }

            if (currentRequestId !== requestId) {
                return;
            }

            logs = result.logs;

            currentPage = 1;

            renderLogs();

            elements.lastUpdated.textContent =
                new Date().toLocaleTimeString();

        } catch (error) {

            if (error.name === "AbortError") {
                return;
            }

            if (currentRequestId !== requestId) {
                return;
            }

            console.error("[NETWALL LOG]", error);

            elements.tableBody.innerHTML = `
                <tr>
                    <td colspan="9" class="empty-log">
                        Unable to load logs.
                    </td>
                </tr>
            `;

        } finally {

            if (currentRequestId === requestId) {

                loading = false;

                elements.refreshButton.disabled = false;

                updateStatus();

            }

        }

    }

    // ==========================================
    // RENDER LOGS
    // ==========================================

    function renderLogs() {

        const limit = Number(
            elements.limitFilter.value
        );

        const totalPages = Math.max(
            1,
            Math.ceil(logs.length / limit)
        );

        if (currentPage > totalPages) {
            currentPage = totalPages;
        }

        const start =
            (currentPage - 1) * limit;

        const pageLogs =
            logs.slice(start, start + limit);

        elements.logCount.textContent =
            logs.length;

        elements.pageInfo.textContent =
            `Page ${currentPage} / ${totalPages}`;

        elements.previousButton.disabled =
            currentPage <= 1;

        elements.nextButton.disabled =
            currentPage >= totalPages;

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

        elements.tableBody.innerHTML =
            pageLogs.map(log => {

                const type =
                    normalizeValue(log.type) || "-";

                const severity =
                    normalizeValue(getLogSeverity(log)) || "-";

                const action =
                    normalizeValue(getLogAction(log)) || "-";

                const interfaceName =
                    getLogInterface(log);

                const protocol =
                    normalizeValue(getLogProtocol(log)) || "-";

                const timestamp =
                    getLogTime(log);

                const source =
                    log.source || "";

                const destination =
                    log.destination || "";

                const message =
                    log.message || "";

                const safeType =
                    escapeHTML(type);

                const safeSeverity =
                    escapeHTML(severity);

                const safeAction =
                    escapeHTML(action);

                return `
                    <tr>

                        <td>
                            ${formatTime(timestamp)}
                        </td>

                        <td>
                            <span class="log-type ${safeType}">
                                ${safeType}
                            </span>
                        </td>

                        <td>
                            <span class="severity ${safeSeverity}">
                                ${safeSeverity}
                            </span>
                        </td>

                        <td>
                            ${getValue(interfaceName)}
                        </td>

                        <td>
                            ${getValue(source)}
                        </td>

                        <td>
                            ${getValue(destination)}
                        </td>

                        <td>
                            ${escapeHTML(protocol)}
                        </td>

                        <td>
                            <span class="log-action ${safeAction}">
                                ${safeAction}
                            </span>
                        </td>

                        <td>
                            ${getValue(message)}
                        </td>

                    </tr>
                `;

            }).join("");

    }

    // ==========================================
    // TAB SWITCHING
    // ==========================================

    function switchTab(tab) {

        if (!API[tab]) {
            return;
        }

        if (currentTab === tab) {
            return;
        }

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

    elements.pauseButton.addEventListener(
        "click",
        () => {

            paused = !paused;

            elements.pauseButton.textContent =
                paused ? "Resume" : "Pause";

            updateStatus();

        }
    );

    // ==========================================
    // MANUAL REFRESH
    // ==========================================

    elements.refreshButton.addEventListener(
        "click",
        () => {

            fetchLogs();

        }
    );

    // ==========================================
    // FILTER EVENTS
    // ==========================================

    elements.searchInput.addEventListener(
        "input",
        () => {

            clearTimeout(searchTimeout);

            searchTimeout = setTimeout(() => {

                fetchLogs();

            }, 400);

        }
    );

    if (elements.interfaceFilter) {

        elements.interfaceFilter.addEventListener(
            "change",
            () => {

                fetchLogs();

            }
        );

    }

    elements.actionFilter.addEventListener(
        "change",
        fetchLogs
    );

    if (elements.protocolFilter) {

        elements.protocolFilter.addEventListener(
            "change",
            fetchLogs
        );

    }

    elements.severityFilter.addEventListener(
        "change",
        fetchLogs
    );

    elements.limitFilter.addEventListener(
        "change",
        () => {

            currentPage = 1;

            fetchLogs();

        }
    );

    // ==========================================
    // CLEAR FILTERS
    // ==========================================

    elements.clearFilterButton.addEventListener(
        "click",
        () => {

            elements.searchInput.value = "";

            if (elements.interfaceFilter) {
                elements.interfaceFilter.value = "";
            }

            elements.actionFilter.value = "";

            if (elements.protocolFilter) {
                elements.protocolFilter.value = "";
            }

            elements.severityFilter.value = "";

            elements.limitFilter.value = "100";

            currentPage = 1;

            fetchLogs();

        }
    );

    // ==========================================
    // PAGINATION
    // ==========================================

    elements.previousButton.addEventListener(
        "click",
        () => {

            if (currentPage > 1) {

                currentPage--;

                renderLogs();

            }

        }
    );

    elements.nextButton.addEventListener(
        "click",
        () => {

            const limit = Number(
                elements.limitFilter.value
            );

            const totalPages = Math.ceil(
                logs.length / limit
            );

            if (currentPage < totalPages) {

                currentPage++;

                renderLogs();

            }

        }
    );

    // ==========================================
    // AUTO REFRESH
    // ==========================================

    refreshTimer = setInterval(() => {

        if (!paused && !loading) {

            fetchLogs();

        }

    }, REFRESH_INTERVAL);

    // ==========================================
    // CLEANUP
    // ==========================================

    window.addEventListener("beforeunload", () => {

        clearInterval(refreshTimer);

        clearTimeout(searchTimeout);

        if (requestController) {
            requestController.abort();
        }

    });

    // ==========================================
    // INITIALIZATION
    // ==========================================

    updateFilterVisibility();

    fetchLogs();

});