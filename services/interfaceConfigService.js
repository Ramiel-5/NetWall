const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const YAML = require("yaml");
const { execFile } = require("child_process");
const { promisify } = require("util");

const { readAssignments } = require("./interfaceService");

const execFileAsync = promisify(execFile);

const NETPLAN_DIR = process.env.NETPLAN_DIR || "/etc/netplan";
const FILE_PREFIX = "10-netwall-";

// --------------------------------------------------
// Helpers
// --------------------------------------------------

function getFilePath(id) {
    if (!/^LI\d+$/.test(id)) {
        throw new Error("Invalid Logical Interface ID");
    }

    return path.join(NETPLAN_DIR, `${FILE_PREFIX}${id}.yaml`);
}

async function getAssignment(id) {
    const data = await readAssignments();

    const assignments = Array.isArray(data)
        ? data
        : data?.interfaces;

    if (!Array.isArray(assignments)) {
        throw new Error("Invalid interface assignments");
    }

    const assignment = assignments.find(item => item.id === id);

    if (!assignment) {
        throw new Error(`Logical Interface ${id} not found`);
    }

    if (!assignment.nic) {
        throw new Error(`${id} has no assigned network interface`);
    }

    return assignment;
}

function parseAddress(address) {
    if (typeof address !== "string") {
        return { address: "", prefix: "" };
    }

    const index = address.lastIndexOf("/");

    if (index === -1) {
        return { address, prefix: "" };
    }

    return {
        address: address.slice(0, index),
        prefix: address.slice(index + 1)
    };
}

function validateConfig(config) {
    if (!config || typeof config !== "object") {
        throw new Error("Invalid configuration");
    }

    if (typeof config.enabled !== "boolean") {
        throw new Error("Invalid interface enabled state");
    }

    if (!config.ipv4 || typeof config.ipv4 !== "object") {
        throw new Error("IPv4 configuration is missing");
    }

    if (!config.ipv6 || typeof config.ipv6 !== "object") {
        throw new Error("IPv6 configuration is missing");
    }

    const validTypes = ["none", "static", "dhcp"];

    if (!validTypes.includes(config.ipv4.type)) {
        throw new Error("Invalid IPv4 configuration type");
    }

    if (!validTypes.includes(config.ipv6.type)) {
        throw new Error("Invalid IPv6 configuration type");
    }

    const mtu = Number(config.mtu);

    if (!Number.isInteger(mtu) || mtu < 576 || mtu > 9000) {
        throw new Error("MTU must be between 576 and 9000");
    }

    if (config.mac) {
        const macRegex = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;

        if (!macRegex.test(config.mac)) {
            throw new Error("Invalid MAC address");
        }
    }

    if (config.ipv4.type === "static") {
        const prefix = Number(config.ipv4.prefix);

        if (
            net.isIP(config.ipv4.address) !== 4 ||
            !Number.isInteger(prefix) ||
            prefix < 1 ||
            prefix > 32
        ) {
            throw new Error("Invalid static IPv4 configuration");
        }
    }

    if (config.ipv6.type === "static") {
        const prefix = Number(config.ipv6.prefix);

        if (
            net.isIP(config.ipv6.address) !== 6 ||
            !Number.isInteger(prefix) ||
            prefix < 1 ||
            prefix > 128
        ) {
            throw new Error("Invalid static IPv6 configuration");
        }
    }

    if (
        config.ipv6.acceptRa !== undefined &&
        typeof config.ipv6.acceptRa !== "boolean"
    ) {
        throw new Error("Invalid Router Advertisement setting");
    }
}

// --------------------------------------------------
// Read current Netplan configuration
// --------------------------------------------------

async function getInterfaceConfig(id) {
    const assignment = await getAssignment(id);
    const filePath = getFilePath(id);

    let yamlContent;

    try {
        yamlContent = await fs.readFile(filePath, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                configured: false,
                id,
                name: assignment.name || id,
                nic: assignment.nic,
                enabled: true,
                mac: "",
                mtu: 1500,
                ipv4: {
                    type: "none",
                    address: "",
                    prefix: ""
                },
                ipv6: {
                    type: "none",
                    address: "",
                    prefix: "",
                    acceptRa: false
                }
            };
        }

        throw error;
    }

    const document = YAML.parse(yamlContent);

    if (!document || typeof document !== "object") {
        throw new Error(`Invalid YAML file: ${filePath}`);
    }

    const ethernet = document.network?.ethernets?.[assignment.nic];

    if (!ethernet) {
        throw new Error(
            `NIC ${assignment.nic} not found in ${filePath}`
        );
    }

    const addresses = Array.isArray(ethernet.addresses)
        ? ethernet.addresses
        : [];

    const ipv4Address = addresses.find(address =>
        net.isIP(parseAddress(String(address)).address) === 4
    );

    const ipv6Address = addresses.find(address =>
        net.isIP(parseAddress(String(address)).address) === 6
    );

    const ipv4 = parseAddress(
        ipv4Address ? String(ipv4Address) : ""
    );

    const ipv6 = parseAddress(
        ipv6Address ? String(ipv6Address) : ""
    );

    const descriptionMatch = yamlContent.match(
        /^# NetWall description: (.*)$/m
    );

    return {
        configured: true,
        id,
        name: descriptionMatch?.[1] || assignment.name || id,
        nic: assignment.nic,

        enabled: ethernet["activation-mode"] !== "off",

        mac: ethernet.macaddress || "",
        mtu: ethernet.mtu || 1500,

        ipv4: {
            type: ethernet.dhcp4
                ? "dhcp"
                : ipv4Address
                    ? "static"
                    : "none",
            address: ipv4.address,
            prefix: ipv4.prefix
        },

        ipv6: {
            type: ethernet.dhcp6
                ? "dhcp"
                : ipv6Address
                    ? "static"
                    : "none",
            address: ipv6.address,
            prefix: ipv6.prefix,
            acceptRa: ethernet["accept-ra"] === true
        }
    };
}

// --------------------------------------------------
// Build Netplan YAML
// --------------------------------------------------

function buildNetplanConfig(id, nic, config) {
    validateConfig(config);

    const ethernet = {
        mtu: Number(config.mtu),
        dhcp4: config.ipv4.type === "dhcp",
        dhcp6: config.ipv6.type === "dhcp",
        "accept-ra": config.ipv6.acceptRa === true
    };

    if (!config.enabled) {
        ethernet["activation-mode"] = "off";
    }

    if (config.mac) {
        ethernet.macaddress = config.mac.toLowerCase();
    }

    const addresses = [];

    if (config.ipv4.type === "static") {
        addresses.push(
            `${config.ipv4.address}/${Number(config.ipv4.prefix)}`
        );
    }

    if (config.ipv6.type === "static") {
        addresses.push(
            `${config.ipv6.address}/${Number(config.ipv6.prefix)}`
        );
    }

    if (addresses.length) {
        ethernet.addresses = addresses;
    }

    const document = {
        network: {
            version: 2,
            renderer: "networkd",
            ethernets: {
                [nic]: ethernet
            }
        }
    };

    const description = String(config.description || id)
        .replace(/[\r\n]/g, " ")
        .trim();

    return (
        `# NetWall description: ${description}\n` +
        YAML.stringify(document)
    );
}

// --------------------------------------------------
// Save and validate configuration
// --------------------------------------------------

async function saveInterfaceConfig(id, config) {
    const assignment = await getAssignment(id);
    const filePath = getFilePath(id);

    const yamlContent = buildNetplanConfig(
        id,
        assignment.nic,
        config
    );

    await fs.mkdir(NETPLAN_DIR, { recursive: true });

    const tempPath = `${filePath}.tmp`;
    const backupPath = `${filePath}.backup`;

    let previousContent = null;

    try {
        previousContent = await fs.readFile(filePath, "utf8");
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    try {
        await fs.writeFile(tempPath, yamlContent, {
            encoding: "utf8",
            mode: 0o600
        });

        await fs.rename(tempPath, filePath);

        // Validate all Netplan configuration files.
        await execFileAsync("netplan", ["generate"]);

        return {
            success: true,
            id,
            nic: assignment.nic,
            file: filePath
        };

    } catch (error) {
        await fs.rm(tempPath, { force: true });

        if (previousContent !== null) {
            await fs.writeFile(backupPath, previousContent, {
                encoding: "utf8",
                mode: 0o600
            });

            await fs.rename(backupPath, filePath);
        } else {
            await fs.rm(filePath, { force: true });
        }

        throw new Error(
            `Failed to save Netplan configuration: ${error.message}`
        );
    }
}

// --------------------------------------------------
// Apply Netplan
// --------------------------------------------------

async function applyNetplan() {
    try {
        await execFileAsync("netplan", ["generate"]);
        await execFileAsync("netplan", ["apply"]);

        return {
            success: true,
            message: "Netplan configuration applied successfully"
        };

    } catch (error) {
        throw new Error(
            `Failed to apply Netplan: ${error.message}`
        );
    }
}

// --------------------------------------------------
// Delete interface configuration
// --------------------------------------------------

async function deleteInterfaceConfig(id) {
    const filePath = getFilePath(id);

    try {
        await fs.unlink(filePath);

        await execFileAsync("netplan", ["generate"]);

        return {
            success: true,
            id
        };

    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                success: true,
                id,
                message: "Configuration file does not exist"
            };
        }

        throw new Error(
            `Failed to delete interface configuration: ${error.message}`
        );
    }
}

module.exports = {
    getInterfaceConfig,
    saveInterfaceConfig,
    applyNetplan,
    deleteInterfaceConfig
};