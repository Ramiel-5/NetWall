const express = require("express");
const os = require("os");
const fs = require("fs");
const path = require("path");

const {
    readAssignments
} = require("../services/interfaceService");

const {
    getInterfaceConfig
} = require("../services/interfaceConfigService");

const router = express.Router();

// --------------------------------------------------
// Format uptime
// --------------------------------------------------

function formatUptime(seconds) {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    return `${days}d ${hours}h ${minutes}m`;
}

// --------------------------------------------------
// Interface status
// --------------------------------------------------

function getInterfaceStatus(name) {
    if (process.platform !== "linux" || !name) {
        return "unknown";
    }

    try {
        const statusPath = path.join(
            "/sys/class/net",
            name,
            "operstate"
        );

        return fs.readFileSync(statusPath, "utf8")
            .trim()
            .toLowerCase();

    } catch {
        return "unknown";
    }
}

// --------------------------------------------------
// Interface MAC
// --------------------------------------------------

function getInterfaceMac(name) {
    if (process.platform !== "linux" || !name) {
        return "-";
    }

    try {
        const macPath = path.join(
            "/sys/class/net",
            name,
            "address"
        );

        return fs.readFileSync(macPath, "utf8")
            .trim()
            .toLowerCase();

    } catch {
        return "-";
    }
}

// --------------------------------------------------
// Normalize assignments
// --------------------------------------------------

async function getAssignments() {
    const result = await readAssignments();

    if (Array.isArray(result)) {
        return result;
    }

    if (Array.isArray(result?.interfaces)) {
        return result.interfaces;
    }

    return [];
}

// --------------------------------------------------
// Normalize IP type
// --------------------------------------------------

function normalizeType(type) {
    return String(type || "none")
        .trim()
        .toLowerCase();
}

// --------------------------------------------------
// Build static IP address
// --------------------------------------------------

function formatStaticAddress(config) {
    if (!config?.address) {
        return "-";
    }

    const address = String(config.address).trim();

    if (address.includes("/")) {
        return address;
    }

    if (config.prefix === undefined || config.prefix === "") {
        return address;
    }

    return `${address}/${config.prefix}`;
}

// --------------------------------------------------
// Get DHCP addresses from Ubuntu
// --------------------------------------------------

function getDhcpAddress(physicalInterfaces, nic, family) {
    const addresses = physicalInterfaces[nic] || [];

    return addresses
        .filter(item => {
            if (item.internal) {
                return false;
            }

            if (item.family !== family) {
                return false;
            }

            // Exclude IPv6 Link-local
            if (
                family === "IPv6" &&
                item.address.toLowerCase().startsWith("fe80:")
            ) {
                return false;
            }

            return true;
        })
        .map(item => {
            return item.cidr
                ? `${item.address}/${item.cidr}`
                : item.address;
        });
}

// --------------------------------------------------
// Get NetWall-managed IP addresses
// --------------------------------------------------

function getManagedAddresses(config, physicalInterfaces, nic) {
    const ipv4Type = normalizeType(config?.ipv4?.type);
    const ipv6Type = normalizeType(config?.ipv6?.type);

    let ipv4 = "-";
    let ipv6 = "-";

    // IPv4
    if (ipv4Type === "static") {
        ipv4 = formatStaticAddress(config.ipv4);
    }

    else if (ipv4Type === "dhcp") {
        const addresses = getDhcpAddress(
            physicalInterfaces,
            nic,
            "IPv4"
        );

        ipv4 = addresses.length
            ? addresses.join("<br>")
            : "-";
    }

    // IPv6
    if (ipv6Type === "static") {
        ipv6 = formatStaticAddress(config.ipv6);
    }

    else if (
        ipv6Type === "dhcp6" ||
        ipv6Type === "dhcpv6" ||
        ipv6Type === "dhcp"
    ) {
        const addresses = getDhcpAddress(
            physicalInterfaces,
            nic,
            "IPv6"
        );

        ipv6 = addresses.length
            ? addresses.join("<br>")
            : "-";
    }

    return {
        ipv4,
        ipv6
    };
}

// --------------------------------------------------
// Dashboard data
// --------------------------------------------------

async function getDashboardData() {
    const physicalInterfaces = os.networkInterfaces() || {};
    const assignments = await getAssignments();

    const interfaceList = await Promise.all(
        assignments.map(async item => {
            const physical = typeof item.nic === "string"
                ? item.nic.trim()
                : "";

            let config = null;

            if (physical && item.id) {
                config = await getInterfaceConfig(item.id);
            }

            const addresses = physical && config
                ? getManagedAddresses(
                    config,
                    physicalInterfaces,
                    physical
                )
                : {
                    ipv4: "-",
                    ipv6: "-"
                };

            return {
                id: item.id || "",
                logical: item.name || item.id || "Unknown",
                physical,

                ipv4: addresses.ipv4,
                ipv6: addresses.ipv6,

                status: physical
                    ? getInterfaceStatus(physical)
                    : "unassigned",

                mac: physical
                    ? getInterfaceMac(physical)
                    : "-"
            };
        })
    );

    // System resources
    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();

    const usedMemory = Math.max(
        0,
        totalMemory - freeMemory
    );

    const cpuList = os.cpus();

    return {
        system: {
            hostname: os.hostname(),
            operatingSystem: `${os.type()} ${os.release()}`,
            architecture: os.arch(),
            uptime: formatUptime(os.uptime())
        },

        interfaces: interfaceList,

        resources: {
            cpuCores: cpuList.length,
            loadAverage: os.loadavg(),
            totalMemory,
            usedMemory,
            freeMemory,

            memoryUsage: totalMemory
                ? Number(
                    ((usedMemory / totalMemory) * 100).toFixed(1)
                )
                : 0
        }
    };
}

// --------------------------------------------------
// Dashboard page
// --------------------------------------------------

router.get("/", async (req, res) => {
    try {
        const assignments = await getAssignments();

        res.render("dashboard", {
            activePage: "dashboard",
            interfaces: assignments.filter(item => item.nic)
        });

    } catch (error) {
        console.error("Dashboard page error:", error);
        res.status(500).send("Unable to load dashboard");
    }
});

// --------------------------------------------------
// Dashboard API
// --------------------------------------------------

router.get("/data", async (req, res) => {
    try {
        const data = await getDashboardData();

        res.set("Cache-Control", "no-store");

        res.json({
            success: true,
            data
        });

    } catch (error) {
        console.error("Dashboard error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

module.exports = router;