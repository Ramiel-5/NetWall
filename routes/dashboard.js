const express = require("express");
const os = require("os");
const fs = require("fs");
const path = require("path");

const {
    getInterfaces,
    readAssignments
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
// Get interface status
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
// Get interface MAC address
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
// Dashboard data
// --------------------------------------------------

async function getDashboardData() {

    const physicalInterfaces = getInterfaces() || {};
    const assignments = await getAssignments();

    // Logical interfaces
    const interfaceList = assignments.map(item => {

        const physical = typeof item.nic === "string"
            ? item.nic.trim()
            : "";

        const addresses = physical
            ? physicalInterfaces[physical] || []
            : [];

        return {
            id: item.id || "",
            logical: item.name || item.id || "Unknown",

            physical,

            status: physical
                ? getInterfaceStatus(physical)
                : "unassigned",

            mac: physical
                ? getInterfaceMac(physical)
                : "-",

            addresses: addresses
                .filter(address => !address.internal)
                .map(address => ({
                    address: address.address,
                    family: address.family,
                    cidr: address.cidr
                }))
        };
    });

    // System resources
    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();

    const usedMemory = Math.max(
        0,
        totalMemory - freeMemory
    );

    const cpuList = os.cpus();

    return {

        // System information
        system: {
            hostname: os.hostname(),

            operatingSystem:
                `${os.type()} ${os.release()}`,

            architecture: os.arch(),

            uptime: formatUptime(os.uptime())
        },

        // Network interfaces
        interfaces: interfaceList,

        // CPU and memory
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
            message: "Unable to retrieve dashboard data"
        });
    }
});

module.exports = router;