(() => {
    const elements = {
        hostname: document.getElementById("hostname"),
        operatingSystem: document.getElementById("operating-system"),
        architecture: document.getElementById("architecture"),
        uptime: document.getElementById("uptime"),

        interfaceTableBody: document.getElementById("interface-table-body"),

        cpuCores: document.getElementById("cpu-cores"),
        memoryUsage: document.getElementById("memory-usage"),
        memoryProgress: document.getElementById("memory-progress"),
        memoryProgressTrack: document.getElementById("memory-progress-track"),
        memoryDetail: document.getElementById("memory-detail"),
        loadAverage: document.getElementById("load-average"),

        dashboardStatus: document.getElementById("dashboard-status"),
        refreshButton: document.getElementById("refresh-button")
    };

    let isLoading = false;

    // ==========================================
    // FORMAT BYTES
    // ==========================================

    function formatBytes(bytes) {
        if (!Number.isFinite(Number(bytes)) || Number(bytes) < 0) {
            return "-";
        }

        bytes = Number(bytes);

        if (bytes === 0) return "0 B";

        const units = ["B", "KB", "MB", "GB", "TB"];

        const index = Math.min(
            Math.floor(Math.log(bytes) / Math.log(1024)),
            units.length - 1
        );

        return `${(bytes / Math.pow(1024, index)).toFixed(2)} ${units[index]}`;
    }

    // ==========================================
    // CREATE TABLE CELL
    // ==========================================

    function createCell(value, className = "") {
        const cell = document.createElement("td");

        cell.textContent =
            value === undefined || value === null || value === ""
                ? "-"
                : String(value);

        if (className) {
            cell.className = className;
        }

        return cell;
    }

    // ==========================================
    // INTERFACE STATUS
    // ==========================================

    function getStatusClass(status) {
        switch (String(status).toLowerCase()) {
            case "up":
                return "up";

            case "down":
            case "lowerlayerdown":
                return "down";

            default:
                return "down";
        }
    }

    // ==========================================
    // RENDER INTERFACES
    // ==========================================

    function renderInterfaces(interfaces) {
        const rows = Array.isArray(interfaces)
            ? interfaces
            : [];

        elements.interfaceTableBody.replaceChildren();

        if (rows.length === 0) {
            const row = document.createElement("tr");
            const cell = createCell(
                "No physical interfaces detected.",
                "dashboard-empty"
            );

            cell.colSpan = 6;

            row.appendChild(cell);
            elements.interfaceTableBody.appendChild(row);

            return;
        }

        rows.forEach(item => {
            const row = document.createElement("tr");

            const name = item.name || item.interface || "Unknown";
            const status = item.status || "unknown";

            row.append(
                createCell(name, "interface-name"),

                createCell(
                    status,
                    `interface-status ${getStatusClass(status)}`
                ),

                createCell(
                    item.ipv4,
                    "interface-ipv4"
                ),

                createCell(
                    item.ipv6,
                    "interface-ipv6"
                ),

                createCell(item.macAddress || item.mac),

                createCell(item.mtu)
            );

            elements.interfaceTableBody.appendChild(row);
        });
    }

    // ==========================================
    // RENDER SYSTEM INFORMATION
    // ==========================================

    function renderSystem(system) {
        elements.hostname.textContent =
            system.hostname || "-";

        elements.operatingSystem.textContent =
            system.operatingSystem || "-";

        elements.architecture.textContent =
            system.architecture || "-";

        elements.uptime.textContent =
            system.uptime || "-";
    }

    // ==========================================
    // RENDER RESOURCES
    // ==========================================

    function renderResources(resources) {
        const usage = Math.min(
            100,
            Math.max(0, Number(resources.memoryUsage) || 0)
        );

        elements.cpuCores.textContent =
            resources.cpuCores ?? "-";

        elements.memoryUsage.textContent =
            `${usage.toFixed(1)}%`;

        elements.memoryProgress.style.width =
            `${usage}%`;

        elements.memoryProgressTrack.setAttribute(
            "aria-valuenow",
            String(usage)
        );

        elements.memoryDetail.textContent =
            `${formatBytes(resources.usedMemory)} used / ${formatBytes(resources.totalMemory)} total`;

        const load = Array.isArray(resources.loadAverage)
            ? resources.loadAverage
            : [];

        elements.loadAverage.textContent = load.length
            ? load.map(value => Number(value).toFixed(2)).join(" / ")
            : "Unavailable";
    }

    // ==========================================
    // LOAD DASHBOARD
    // ==========================================

    async function loadDashboard() {
        if (isLoading) return;

        if (!elements.refreshButton || !elements.interfaceTableBody) {
            console.error("Dashboard HTML elements not found.");
            return;
        }

        isLoading = true;

        elements.refreshButton.disabled = true;
        elements.refreshButton.classList.add("is-loading");

        if (elements.dashboardStatus) {
            elements.dashboardStatus.textContent =
                "Updating dashboard...";
        }

        try {
            const response = await fetch("/data", {
                method: "GET",
                cache: "no-store",
                headers: {
                    Accept: "application/json"
                }
            });

            if (!response.ok) {
                throw new Error(
                    `Server returned HTTP ${response.status}`
                );
            }

            const result = await response.json();

            if (!result.success || !result.data) {
                throw new Error(
                    result.message || "Invalid dashboard response"
                );
            }

            renderSystem(result.data.system || {});
            renderInterfaces(result.data.interfaces || []);
            renderResources(result.data.resources || {});

            if (elements.dashboardStatus) {
                elements.dashboardStatus.textContent =
                    `Last updated: ${new Date().toLocaleTimeString()}`;
            }

        } catch (error) {
            console.error("Dashboard error:", error);

            if (elements.dashboardStatus) {
                elements.dashboardStatus.textContent =
                    `Unable to update dashboard: ${error.message}`;
            }

        } finally {
            isLoading = false;

            elements.refreshButton.disabled = false;
            elements.refreshButton.classList.remove("is-loading");
        }
    }

    // ==========================================
    // EVENTS
    // ==========================================

    elements.refreshButton?.addEventListener(
        "click",
        loadDashboard
    );

    loadDashboard();

    window.setInterval(loadDashboard, 15000);

})();