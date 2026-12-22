document.addEventListener("DOMContentLoaded", () => {

    // ==================================================
    // CONFIGURATION
    // ==================================================

    const API = {
        overview: "/log/api/overview",
        firewall: "/log/api/firewall",
        system: "/log/api/system"
    };

    const REFRESH_INTERVAL = 3000;

    // ==================================================
    // DOM ELEMENTS
    // ==================================================

    const tabs = document.querySelectorAll(".log-tab");

    const logTableBody = document.getElementById("log-table-body");

    const pauseButton = document.getElementById("pause-button");
    const refreshButton = document.getElementById("refresh-button");

    const searchInput = document.getElementById("search-filter");
    const actionFilter = document.getElementById("action-filter");
    const interfaceFilter = document.getElementById("interface-filter");
    const protocolFilter = document.getElementById("protocol-filter");
    const severityFilter = document.getElementById("severity-filter");
    const limitFilter = document.getElementById("limit-filter");

    const interfaceFilterGroup =
        document.getElementById("interface-filter-group");

    const actionFilterGroup =
        document.getElementById("action-filter-group");

    const protocolFilterGroup =
        document.getElementById("protocol-filter-group");

    const severityFilterGroup =
        document.getElementById("severity-filter-group");

    const clearButton = document.getElementById("clear-filters");

    const statusText = document.getElementById("log-status");
    const logCount = document.getElementById("log-count");
    const lastUpdated = document.getElementById("last-updated");

    const previousButton = document.getElementById("previous-page");
    const nextButton = document.getElementById("next-page");
    const pageInfo = document.getElementById("page-info");

    // ==================================================
    // STATE
    // ==================================================

    let currentTab = "overview";

    let currentPage = 1;
    let totalPages = 1;
    let totalLogs = 0;

    let logs = [];

    let paused = false;

    let refreshTimer = null;

    let requestController = null;
    let requestId = 0;

    // ==================================================
    // HELPERS
    // ==================================================

    function getValue(element) {
        return element ? element.value.trim() : "";
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => {
            const entities = {
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#039;"
            };

            return entities[character];
        });
    }

    function normalizeValue(value) {
        if (value === undefined || value === null || value === "") {
            return "-";
        }

        return String(value);
    }

    function getLogTime(log) {
        return log.time || log.timestamp || log.datetime || "";
    }

    function formatTime(value) {
        if (!value) return "-";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return String(value);
        }

        return date.toLocaleString();
    }

    function getLogSeverity(log) {
        if (log.severityName) {
            return String(log.severityName).toLowerCase();
        }

        if (log.severity !== undefined && log.severity !== null) {
            const priorities = {
                0: "emergency",
                1: "alert",
                2: "critical",
                3: "error",
                4: "warning",
                5: "notice",
                6: "info",
                7: "debug"
            };

            return priorities[Number(log.severity)] || String(log.severity);
        }

        return log.priority || "-";
    }

    function getLogAction(log) {
        return String(log.action || "").toLowerCase();
    }

    function getLogProtocol(log) {
        return String(log.protocol || "").toLowerCase();
    }

    function getLogInterface(log) {
        return (
            log.interface ||
            log.inputInterface ||
            log.outputInterface ||
            "-"
        );
    }

    function getLogType(log) {
        return String(log.type || "-").toLowerCase();
    }

    function getLogMessage(log) {
        return log.message || log.msg || "-";
    }

    function setStatus(message, type = "normal") {
        if (!statusText) return;

        statusText.textContent = message;
        statusText.className = `log-status ${type}`;
    }

    // ==================================================
    // BUILD API QUERY
    // ==================================================

    function buildQuery() {
        const params = new URLSearchParams();

        params.set("page", String(currentPage));
        params.set("limit", getValue(limitFilter) || "100");

        const search = getValue(searchInput);
        const action = getValue(actionFilter);
        const interfaceName = getValue(interfaceFilter);
        const protocol = getValue(protocolFilter);
        const severity = getValue(severityFilter);

        if (search) {
            params.set("search", search);
        }

        if (action && currentTab !== "system") {
            params.set("action", action);
        }

        if (interfaceName && currentTab !== "system") {
            params.set("interface", interfaceName);
        }

        if (protocol && currentTab !== "system") {
            params.set("protocol", protocol);
        }

        if (severity && currentTab !== "firewall") {
            params.set("severity", severity);
        }

        return params.toString();
    }

    // ==================================================
    // PAGINATION
    // ==================================================

    function updatePagination() {
        if (pageInfo) {
            pageInfo.textContent =
                `Page ${currentPage} of ${totalPages}`;
        }

        if (previousButton) {
            previousButton.disabled = currentPage <= 1;
        }

        if (nextButton) {
            nextButton.disabled = currentPage >= totalPages;
        }
    }

    // ==================================================
    // FETCH LOGS
    // ==================================================

    async function fetchLogs() {
        const endpoint = API[currentTab];

        if (!endpoint) return;

        // Cancel previous request
        if (requestController) {
            requestController.abort();
        }

        requestController = new AbortController();

        const controller = requestController;
        const thisRequestId = ++requestId;

        const query = buildQuery();

        setStatus("Loading logs...", "loading");

        try {
            const response = await fetch(
                `${endpoint}?${query}`,
                {
                    method: "GET",
                    headers: {
                        "Accept": "application/json"
                    },
                    signal: controller.signal
                }
            );

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const result = await response.json();

            // Ignore outdated responses
            if (thisRequestId !== requestId) {
                return;
            }

            if (!result.success) {
                throw new Error(
                    result.message || "Failed to load logs"
                );
            }

            logs = Array.isArray(result.logs)
                ? result.logs
                : [];

            currentPage = Math.max(
                1,
                Number(result.page) || 1
            );

            totalPages = Math.max(
                1,
                Number(result.totalPages) || 1
            );

            totalLogs = Number(result.total) || 0;

            renderLogs();

            if (logCount) {
                logCount.textContent = totalLogs;
            }

            if (lastUpdated) {
                lastUpdated.textContent =
                    new Date().toLocaleTimeString();
            }

            setStatus("Connected", "success");

        } catch (error) {
            if (error.name === "AbortError") {
                return;
            }

            if (thisRequestId !== requestId) {
                return;
            }

            console.error("[LOG ERROR]", error);

            setStatus("Failed to load logs", "error");

        } finally {
            if (thisRequestId === requestId) {
                updatePagination();
            }
        }
    }

    // ==================================================
    // RENDER LOGS
    // ==================================================

    function renderLogs() {
        if (!logTableBody) return;

        logTableBody.innerHTML = "";

        if (!logs.length) {
            logTableBody.innerHTML = `
                <tr>
                    <td colspan="9" class="empty-state">
                        No logs found.
                    </td>
                </tr>
            `;

            return;
        }

        logs.forEach(log => {
            const row = document.createElement("tr");

            const time = formatTime(getLogTime(log));
            const type = normalizeValue(getLogType(log));
            const severity = normalizeValue(getLogSeverity(log));

            const interfaceName = normalizeValue(
                getLogInterface(log)
            );

            const source = normalizeValue(
                log.source || log.src
            );

            const destination = normalizeValue(
                log.destination || log.dst
            );

            const protocol = normalizeValue(
                getLogProtocol(log)
            );

            const action = normalizeValue(
                getLogAction(log)
            );

            const message = normalizeValue(
                getLogMessage(log)
            );

            row.innerHTML = `
                <td>${escapeHTML(time)}</td>

                <td>
                    <span class="log-type">
                        ${escapeHTML(type)}
                    </span>
                </td>

                <td>
                    <span class="severity-badge severity-${escapeHTML(severity)}">
                        ${escapeHTML(severity)}
                    </span>
                </td>

                <td>${escapeHTML(interfaceName)}</td>

                <td>${escapeHTML(source)}</td>

                <td>${escapeHTML(destination)}</td>

                <td>${escapeHTML(protocol)}</td>

                <td>
                    <span class="action-badge action-${escapeHTML(action)}">
                        ${escapeHTML(action)}
                    </span>
                </td>

                <td class="log-message">
                    ${escapeHTML(message)}
                </td>
            `;

            logTableBody.appendChild(row);
        });
    }

    // ==================================================
    // PAGE NAVIGATION
    // ==================================================

    function goToPreviousPage(event) {
        if (event) {
            event.preventDefault();
        }

        if (currentPage <= 1) return;

        currentPage--;

        updatePagination();
        fetchLogs();
    }

    function goToNextPage(event) {
        if (event) {
            event.preventDefault();
        }

        if (currentPage >= totalPages) return;

        currentPage++;

        updatePagination();
        fetchLogs();
    }

    // ==================================================
    // FILTER VISIBILITY
    // ==================================================

    function updateFilterVisibility() {
        const isSystem = currentTab === "system";
        const isFirewall = currentTab === "firewall";

        if (interfaceFilterGroup) {
            interfaceFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (actionFilterGroup) {
            actionFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (protocolFilterGroup) {
            protocolFilterGroup.style.display =
                isSystem ? "none" : "";
        }

        if (severityFilterGroup) {
            severityFilterGroup.style.display =
                isFirewall ? "none" : "";
        }
    }

    // ==================================================
    // TAB SWITCHING
    // ==================================================

    function switchTab(tab) {
        if (!API[tab]) return;

        currentTab = tab;
        currentPage = 1;

        tabs.forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.tab === currentTab
            );
        });

        updateFilterVisibility();
        updatePagination();

        fetchLogs();
    }

    // ==================================================
    // FILTER EVENTS
    // ==================================================

    function applyFilters() {
        currentPage = 1;

        updatePagination();
        fetchLogs();
    }

    function clearFilters() {
        if (searchInput) searchInput.value = "";
        if (actionFilter) actionFilter.value = "";
        if (interfaceFilter) interfaceFilter.value = "";
        if (protocolFilter) protocolFilter.value = "";
        if (severityFilter) severityFilter.value = "";

        if (limitFilter) {
            limitFilter.value = "100";
        }

        currentPage = 1;

        updatePagination();
        fetchLogs();
    }

    // ==================================================
    // AUTO REFRESH
    // ==================================================

    function startAutoRefresh() {
        stopAutoRefresh();

        refreshTimer = setInterval(() => {
            if (!paused) {
                fetchLogs();
            }
        }, REFRESH_INTERVAL);
    }

    function stopAutoRefresh() {
        if (refreshTimer) {
            clearInterval(refreshTimer);
            refreshTimer = null;
        }
    }

    function togglePause() {
        paused = !paused;

        if (pauseButton) {
            pauseButton.textContent = paused
                ? "Resume"
                : "Pause";

            pauseButton.classList.toggle(
                "paused",
                paused
            );
        }

        if (paused) {
            setStatus("Auto refresh paused", "warning");
        } else {
            fetchLogs();
        }
    }

    // ==================================================
    // EVENT LISTENERS
    // ==================================================

    tabs.forEach(button => {
        button.addEventListener("click", () => {
            switchTab(button.dataset.tab);
        });
    });

    if (pauseButton) {
        pauseButton.addEventListener(
            "click",
            togglePause
        );
    }

    if (refreshButton) {
        refreshButton.addEventListener("click", () => {
            fetchLogs();
        });
    }

    if (searchInput) {
        searchInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                applyFilters();
            }
        });
    }

    [
        actionFilter,
        interfaceFilter,
        protocolFilter,
        severityFilter,
        limitFilter
    ].forEach(element => {
        if (element) {
            element.addEventListener("change", applyFilters);
        }
    });

    if (clearButton) {
        clearButton.addEventListener("click", clearFilters);
    }

    if (previousButton) {
        previousButton.type = "button";

        previousButton.addEventListener(
            "click",
            goToPreviousPage
        );
    }

    if (nextButton) {
        nextButton.type = "button";

        nextButton.addEventListener(
            "click",
            goToNextPage
        );
    }

    // ==================================================
    // INITIALIZATION
    // ==================================================

    updateFilterVisibility();
    updatePagination();

    fetchLogs();

    startAutoRefresh();

});