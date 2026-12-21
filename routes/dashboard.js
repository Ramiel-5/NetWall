const express = require("express");
const os = require("os");
const fs = require("fs");
const path = require("path");

const {
    getInterfaces,
    getInterfaceConfig
} = require("../services/interfaceService");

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
// Read Linux interface information
// --------------------------------------------------

function readSysfs(name, file, fallback = "-") {
    if (process.platform !== "linux" || !name) {
        return fallback;
    }

    try {
        return fs.readFileSync(
            path.join("/sys/class/net", name, file),
            "utf8"
        ).trim();
    } catch {
        return fallback;
    }
}

function getInterfaceStatus(name) {
    return readSysfs(name, "operstate", "unknown").toLowerCase();
}

function getInterfaceMac(name) {
    return readSysfs(name, "address", "-").toLowerCase();
}

function getInterfaceMtu(name) {
    return readSysfs(name, "mtu", "-");
}

// --------------------------------------------------
// Normalize physical interfaces
// --------------------------------------------------

async function getPhysicalInterfaces() {
    const result = await getInterfaces();

    if (!Array.isArray(result)) {
        return [];
    }

    return result
        .map(item => {
            if (typeof item === "string") {
                return item;
            }

            return item?.name || item?.interface || "";
        })
        .filter(Boolean);
}

// --------------------------------------------------
// Normalize interface config
// --------------------------------------------------

function normalizeConfig(result) {
    if (!result) return null;

    // Support both direct config and { config: ... } response.
    return result.config || result;
}

function normalizeType(type) {
    return String(type || "none").trim().toLowerCase();
}

// --------------------------------------------------
// Format static address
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
// Get DHCP addresses
// --------------------------------------------------

function getDhcpAddresses(name, family) {
    const interfaces = os.networkInterfaces() || {};
    const addresses = interfaces[name] || [];

    return addresses
        .filter(item => {
            if (item.internal || item.family !== family) {
                return false;
            }

            // Exclude IPv6 link-local addresses.
            if (
                family === "IPv6" &&
                item.address.toLowerCase().startsWith("fe80:")
            ) {
                return false;
            }

            return true;
        })
        .map(item => {
            return item.cidr || item.address;
        });
}

// --------------------------------------------------
// Get NetWall-managed IP addresses
// --------------------------------------------------

function getManagedAddresses(config, name) {
    const ipv4Type = normalizeType(config?.ipv4?.type);
    const ipv6Type = normalizeType(config?.ipv6?.type);

    let ipv4 = "-";
    let ipv6 = "-";

    // IPv4
    if (ipv4Type === "static") {
        ipv4 = formatStaticAddress(config.ipv4);
    } else if (ipv4Type === "dhcp") {
        const addresses = getDhcpAddresses(name, "IPv4");
        ipv4 = addresses.length ? addresses.join("<br>") : "-";
    }

    // IPv6
    if (ipv6Type === "static") {
        ipv6 = formatStaticAddress(config.ipv6);
    } else if (
        ["dhcp", "dhcp6", "dhcpv6"].includes(ipv6Type)
    ) {
        const addresses = getDhcpAddresses(name, "IPv6");
        ipv6 = addresses.length ? addresses.join("<br>") : "-";
    }

    return { ipv4, ipv6 };
}

// --------------------------------------------------
// Dashboard data
// --------------------------------------------------

async function getDashboardData() {
    const physicalInterfaces = await getPhysicalInterfaces();

    const interfaceList = await Promise.all(
        physicalInterfaces.map(async name => {
            let config = null;

            try {
                config = normalizeConfig(
                    await getInterfaceConfig(name)
                );
            } catch (error) {
                console.error(
                    `Unable to read config for ${name}:`,
                    error.message
                );
            }

            const addresses = config
                ? getManagedAddresses(config, name)
                : { ipv4: "-", ipv6: "-" };

            return {
                name,
                status: getInterfaceStatus(name),
                ipv4: addresses.ipv4,
                ipv6: addresses.ipv6,
                macAddress: getInterfaceMac(name),
                mtu: getInterfaceMtu(name)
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

router.get("/", (req, res) => {
    res.render("dashboard", {
        activePage: "dashboard"
    });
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