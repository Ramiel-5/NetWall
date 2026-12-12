const os = require("os");
const path = require("path");
const fs = require("fs/promises");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const CONFIG_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(CONFIG_DIR, "interfaces.json");

// ==========================================
// Physical Interface Detection
// ==========================================

// Exclude loopback interfaces
function isLoopback(name) {
    const interfaceName = name.toLowerCase();

    return interfaceName === "lo" ||
        /^lo\d*$/.test(interfaceName) ||
        interfaceName.includes("loopback");
}

// Get network interfaces using Node.js
// Keep this function synchronous for compatibility
// with existing routes.
function getInterfaces() {
    const interfaces = os.networkInterfaces() || {};

    return Object.fromEntries(
        Object.entries(interfaces).filter(([name]) => {
            return !isLoopback(name);
        })
    );
}

// Detect physical/network interfaces using Linux ip command
async function detectPhysicalInterfaces() {
    try {
        const { stdout } = await execFileAsync(
            "ip",
            ["-j", "address", "show"],
            { timeout: 10000, maxBuffer: 1024 * 1024 }
        );

        const interfaces = JSON.parse(stdout);

        return interfaces
            .filter(item => !isLoopback(item.ifname))
            .map(item => ({
                name: item.ifname,
                mac: item.address || "",
                state: item.operstate || "UNKNOWN",
                mtu: item.mtu || 1500,
                addresses: (item.addr_info || []).map(address => ({
                    family: address.family,
                    address: address.local,
                    prefix: address.prefixlen,
                    scope: address.scope
                }))
            }));

    } catch (error) {
        throw new Error(
            `Unable to detect network interfaces: ${error.message}`
        );
    }
}

// ==========================================
// Default Configuration
// ==========================================

function createDefaultAssignments() {
    return {
        interfaces: [
            {
                id: "WAN",
                name: "WAN",
                nic: "",
                enabled: true,

                ipv4Type: "dhcp",
                ipv4Address: "",
                ipv4Prefix: "",

                ipv6Type: "none",
                ipv6Address: "",
                ipv6Prefix: "",

                mtu: 1500
            },
            {
                id: "LAN",
                name: "LAN",
                nic: "",
                enabled: true,

                ipv4Type: "none",
                ipv4Address: "",
                ipv4Prefix: "",

                ipv6Type: "none",
                ipv6Address: "",
                ipv6Prefix: "",

                mtu: 1500
            }
        ]
    };
}

// ==========================================
// Configuration Migration
// ==========================================

// Convert old configuration fields to new structure
function normalizeInterface(item) {
    return {
        ...item,

        id: item.id,
        name: item.name || item.id,
        nic: item.nic || "",
        enabled: item.enabled !== false,

        ipv4Type: item.ipv4Type || "none",

        ipv4Address:
            item.ipv4Address ?? item.address ?? "",

        ipv4Prefix:
            item.ipv4Prefix ?? item.prefix ?? "",

        ipv6Type: item.ipv6Type || "none",
        ipv6Address: item.ipv6Address || "",
        ipv6Prefix: item.ipv6Prefix || "",

        mtu: Number(item.mtu) || 1500
    };
}

// ==========================================
// Read Configuration
// ==========================================

async function readRawConfig() {
    try {
        const content = await fs.readFile(
            CONFIG_FILE,
            "utf8"
        );

        const config = JSON.parse(content);

        if (!config || !Array.isArray(config.interfaces)) {
            throw new Error("Invalid interface configuration");
        }

        return {
            physicalInterfaces: Array.isArray(config.physicalInterfaces)
                ? config.physicalInterfaces
                : [],

            interfaces: config.interfaces.map(normalizeInterface)
        };

    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                physicalInterfaces: [],
                ...createDefaultAssignments()
            };
        }

        throw error;
    }
}

async function readAssignments() {
    const config = await readRawConfig();

    return config;
}

// ==========================================
// Save Configuration
// ==========================================

async function writeConfig(config) {
    await fs.mkdir(CONFIG_DIR, {
        recursive: true,
        mode: 0o700
    });

    const tempFile = `${CONFIG_FILE}.${process.pid}.tmp`;

    try {
        await fs.writeFile(
            tempFile,
            JSON.stringify(config, null, 4),
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

        await fs.rename(tempFile, CONFIG_FILE);

    } catch (error) {
        await fs.unlink(tempFile).catch(() => {});
        throw error;
    }
}

// Save logical interface assignments.
// Preserve physical interface information.
async function saveAssignments(assignments) {
    if (!Array.isArray(assignments)) {
        throw new Error("Invalid assignments data");
    }

    const currentConfig = await readRawConfig();

    const normalizedAssignments = assignments.map(
        normalizeInterface
    );

    const config = {
        physicalInterfaces: currentConfig.physicalInterfaces,
        interfaces: normalizedAssignments
    };

    await writeConfig(config);

    return config;
}

// ==========================================
// Refresh Physical Interfaces
// ==========================================

// Detect NICs and update physicalInterfaces.
// Do not overwrite logical interface settings.
async function refreshPhysicalInterfaces() {
    const physicalInterfaces = await detectPhysicalInterfaces();

    const config = await readRawConfig();

    config.physicalInterfaces = physicalInterfaces;

    await writeConfig(config);

    return physicalInterfaces;
}

// ==========================================
// Get Configuration
// ==========================================

async function getInterfaceConfiguration(interfaceId) {
    const config = await readAssignments();

    const interfaceItem = config.interfaces.find(
        item => item.id === interfaceId
    );

    if (!interfaceItem) {
        throw new Error("Interface not found");
    }

    return interfaceItem;
}

module.exports = {
    getInterfaces,
    detectPhysicalInterfaces,
    refreshPhysicalInterfaces,

    createDefaultAssignments,

    readAssignments,
    saveAssignments,

    getInterfaceConfiguration
};