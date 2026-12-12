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

    // --------------------------------------------------
    // Format bytes
    // --------------------------------------------------

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes < 0) return "-";
        if (bytes === 0) return "0 B";

        const units = ["B", "KB", "MB", "GB", "TB"];

        const index = Math.min(
            Math.floor(Math.log(bytes) / Math.log(1024)),
            units.length - 1
        );

        return `${(bytes / Math.pow(1024, index)).toFixed(2)} ${units[index]}`;
    }

    // --------------------------------------------------
    // Create table cell
    // --------------------------------------------------

    function createCell(text, className = "") {
        const cell = document.createElement("td");

        cell.textContent = text;

        if (className) {
            cell.className = className;
        }

        return cell;
    }

    // --------------------------------------------------
    // Format IP addresses
    // --------------------------------------------------

    function formatAddresses(addresses) {
        if (!Array.isArray(addresses) || addresses.length === 0) {
            return "No IP address";
        }

        const ipv4 = [];
        const ipv6 = [];

        addresses.forEach(item => {
            if (!item || !item.address) return;

            const family = String(item.family).toLowerCase();

            // Prefer cidr from OS data.
            let address = item.cidr || item.address;

            // If cidr is numeric, append it to address.
            if (
                item.cidr !== null &&
                item.cidr !== undefined &&
                String(item.cidr).match(/^\d+$/)
            ) {
                address = `${item.address}/${item.cidr}`;
            }

            if (family === "ipv4" || family === "4") {
                ipv4.push(address);
            } else if (family === "ipv6" || family === "6") {
                ipv6.push(address);
            }
        });

        const result = [];

        if (ipv4.length) {
            result.push(`IPv4: ${ipv4.join(", ")}`);
        }

        if (ipv6.length) {
            result.push(`IPv6: ${ipv6.join(", ")}`);
        }

        return result.length
            ? result.join(" | ")
            : "No IP address";
    }

    // --------------------------------------------------
    // Interface status
    // --------------------------------------------------

    function getStatusClass(status) {
        switch (String(status).toLowerCase()) {
            case "up":
                return "up";

            case "unassigned":
                return "unassigned";

            case "down":
            case "lowerlayerdown":
                return "down";

            default:
                return "down";
        }
    }

    // --------------------------------------------------
    // Render interfaces
    // --------------------------------------------------

    function renderInterfaces(interfaces) {
        const rows = Array.isArray(interfaces)
            ? interfaces
            : [];

        elements.interfaceTableBody.replaceChildren();

        if (rows.length === 0) {
            const row = document.createElement("tr");

            const cell = createCell(
                "No logical interfaces configured.",
                "dashboard-empty"
            );

            cell.colSpan = 5;

            row.appendChild(cell);
            elements.interfaceTableBody.appendChild(row);

            return;
        }

        rows.forEach(item => {
            const row = document.createElement("tr");

            const physical = item.physical || "";
            const addressText = physical
                ? formatAddresses(item.addresses)
                : "Not assigned";

            const status = item.status || "unknown";

            row.append(
                createCell(item.logical || item.id || "Unknown"),
                createCell(physical || "Not assigned"),
                createCell(addressText, "interface-addresses"),
                createCell(item.mac || "-"),
                createCell(
                    status,
                    `interface-status ${getStatusClass(status)}`
                )
            );

            elements.interfaceTableBody.appendChild(row);
        });
    }

    // --------------------------------------------------
    // Render system information
    // --------------------------------------------------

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

    // --------------------------------------------------
    // Render resources
    // --------------------------------------------------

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

    // --------------------------------------------------
    // Load dashboard
    // --------------------------------------------------

    async function loadDashboard() {
        if (isLoading) return;

        if (!elements.refreshButton || !elements.interfaceTableBody) {
            console.error("Dashboard HTML elements not found.");
            return;
        }

        isLoading = true;

        elements.refreshButton.disabled = true;
        elements.refreshButton.classList.add("is-loading");

        elements.dashboardStatus.textContent =
            "Updating dashboard...";

        try {
            // If dashboard router is mounted at /dashboard:
            const response = await fetch("/dashboard/data", {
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

            elements.dashboardStatus.textContent =
                `Last updated: ${new Date().toLocaleTimeString()}`;

        } catch (error) {
            console.error("Dashboard error:", error);

            elements.dashboardStatus.textContent =
                `Unable to update dashboard: ${error.message}`;

        } finally {
            isLoading = false;

            elements.refreshButton.disabled = false;
            elements.refreshButton.classList.remove("is-loading");
        }
    }

    // --------------------------------------------------
    // Events
    // --------------------------------------------------

    if (elements.refreshButton) {
        elements.refreshButton.addEventListener(
            "click",
            loadDashboard
        );
    }

    loadDashboard();

    window.setInterval(loadDashboard, 15000);

})();