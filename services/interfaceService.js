const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const YAML = require("yaml");
const { randomUUID } = require("crypto");

// ==========================================
// CONFIGURATION
// ==========================================

const CONFIG_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(CONFIG_DIR, "interfaces.json");

const NETPLAN_FILE =
    process.env.NETPLAN_FILE || "/etc/netplan/99-netwall.yaml";

const SYS_CLASS_NET = "/sys/class/net";

const VALID_IPV4_TYPES = ["none", "static", "dhcp"];
const VALID_IPV6_TYPES = ["none", "static", "dhcp6"];

let writeQueue = Promise.resolve();

// ==========================================
// DEFAULT CONFIGURATION
// ==========================================

function defaultInterfaceConfig() {
    return {
        description: "",
        enabled: true,
        macAddress: "",
        mtu: 1500,

        ipv4: {
            type: "none",
            address: "",
            prefix: 24,
            gateway: ""
        },

        ipv6: {
            type: "none",
            address: "",
            prefix: 64,
            gateway: "",
            acceptRa: false
        },

        dns: {
            addresses: []
        }
    };
}

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

// ==========================================
// PHYSICAL INTERFACES
// ==========================================

async function getInterfaces() {
    const names = await fs.readdir(SYS_CLASS_NET);
    const interfaces = [];

    for (const name of names) {
        if (name === "lo") continue;

        const interfacePath = path.join(SYS_CLASS_NET, name);

        try {
            await fs.access(path.join(interfacePath, "device"));
        } catch {
            continue;
        }

        let macAddress = "";
        let mtu = 1500;

        try {
            macAddress = (
                await fs.readFile(
                    path.join(interfacePath, "address"),
                    "utf8"
                )
            ).trim().toUpperCase();
        } catch {}

        try {
            mtu = Number(
                (
                    await fs.readFile(
                        path.join(interfacePath, "mtu"),
                        "utf8"
                    )
                ).trim()
            ) || 1500;
        } catch {}

        interfaces.push({
            name,
            macAddress,
            mtu
        });
    }

    return interfaces.sort((a, b) =>
        a.name.localeCompare(b.name)
    );
}

// ==========================================
// METADATA / PENDING CONFIG
// ==========================================

async function readRawConfig() {
    try {
        const content = await fs.readFile(CONFIG_FILE, "utf8");
        const data = JSON.parse(content);

        return {
            interfaces:
                data.interfaces &&
                typeof data.interfaces === "object"
                    ? data.interfaces
                    : {},

            pendingInterfaces:
                data.pendingInterfaces &&
                typeof data.pendingInterfaces === "object"
                    ? data.pendingInterfaces
                    : {}
        };
    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                interfaces: {},
                pendingInterfaces: {}
            };
        }

        throw error;
    }
}

async function writeRawConfig(data) {
    await fs.mkdir(CONFIG_DIR, { recursive: true });

    const tempFile =
        `${CONFIG_FILE}.${process.pid}.${randomUUID()}.tmp`;

    try {
        await fs.writeFile(
            tempFile,
            `${JSON.stringify(data, null, 4)}\n`,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

        await fs.rename(tempFile, CONFIG_FILE);
    } catch (error) {
        await fs.rm(tempFile, { force: true }).catch(() => {});
        throw error;
    }
}

// ==========================================
// NETPLAN READER
// ==========================================

async function readNetplanDocument() {
    try {
        const content = await fs.readFile(NETPLAN_FILE, "utf8");
        return YAML.parse(content) || {};
    } catch (error) {
        if (error.code === "ENOENT") {
            return {};
        }

        throw error;
    }
}

function findDefaultGateway(routes, family) {
    if (!Array.isArray(routes)) return "";

    const destination = family === 4 ? "0.0.0.0/0" : "::/0";

    const route = routes.find(item =>
        item &&
        (item.to === "default" || item.to === destination) &&
        item.via
    );

    return route ? String(route.via) : "";
}

function parseAddresses(addresses, family) {
    if (!Array.isArray(addresses)) return null;

    for (const item of addresses) {
        if (typeof item !== "string") continue;

        const [address, prefixText] = item.split("/");
        const prefix = Number(prefixText);

        if (
            net.isIP(address) === family &&
            Number.isInteger(prefix)
        ) {
            return { address, prefix };
        }
    }

    return null;
}

// ==========================================
// DNS READER
// ==========================================

function parseDnsAddresses(nameservers) {
    const addresses = nameservers?.addresses;

    if (!Array.isArray(addresses)) {
        return [];
    }

    return addresses.filter(address =>
        typeof address === "string" &&
        net.isIP(address) !== 0
    );
}

// ==========================================
// PARSE NETPLAN INTERFACE
// ==========================================

function parseNetplanInterface(name, ethernet, physical, metadata) {
    const defaults = defaultInterfaceConfig();
    const routes = ethernet.routes || [];

    const ipv4Address = parseAddresses(ethernet.addresses, 4);
    const ipv6Address = parseAddresses(ethernet.addresses, 6);

    let ipv4Type = "none";
    let ipv6Type = "none";

    if (ethernet.dhcp4 === true) {
        ipv4Type = "dhcp";
    } else if (ipv4Address) {
        ipv4Type = "static";
    }

    if (ethernet.dhcp6 === true) {
        ipv6Type = "dhcp6";
    } else if (ipv6Address) {
        ipv6Type = "static";
    }

    return {
        ...defaults,

        description: metadata.description || "",

        enabled: ethernet["activation-mode"] !== "off",

        macAddress:
            ethernet.macaddress ||
            physical.macAddress ||
            "",

        mtu: Number(ethernet.mtu) || physical.mtu || 1500,

        ipv4: {
            type: ipv4Type,
            address: ipv4Address?.address || "",
            prefix: ipv4Address?.prefix ?? 24,
            gateway: findDefaultGateway(routes, 4)
        },

        ipv6: {
            type: ipv6Type,
            address: ipv6Address?.address || "",
            prefix: ipv6Address?.prefix ?? 64,
            gateway: findDefaultGateway(routes, 6),
            acceptRa: ethernet["accept-ra"] === true
        },

        dns: {
            addresses: parseDnsAddresses(
                ethernet.nameservers
            )
        }
    };
}

// ==========================================
// READ ALL INTERFACE CONFIGURATIONS
// ==========================================

async function readInterfaceConfig() {
    const [physicalInterfaces, document, savedData] =
        await Promise.all([
            getInterfaces(),
            readNetplanDocument(),
            readRawConfig()
        ]);

    const ethernets =
        document.network?.ethernets || {};

    const result = {};

    for (const physical of physicalInterfaces) {
        const ethernet = ethernets[physical.name] || {};

        result[physical.name] = parseNetplanInterface(
            physical.name,
            ethernet,
            physical,
            savedData.interfaces[physical.name] || {}
        );
    }

    return {
        interfaces: result
    };
}

// ==========================================
// READ SINGLE INTERFACE
// ==========================================

async function getInterfaceConfig(interfaceName) {
    if (
        typeof interfaceName !== "string" ||
        !/^[a-zA-Z0-9_.-]{1,15}$/.test(interfaceName)
    ) {
        throw validationError("Invalid interface name.");
    }

    const data = await readInterfaceConfig();
    const config = data.interfaces[interfaceName];

    if (!config) {
        throw validationError(
            `Interface ${interfaceName} does not exist.`,
            404
        );
    }

    return config;
}

// ==========================================
// VALIDATION
// ==========================================

function validateIPv4(config = {}) {
    const type = config.type || "none";

    if (!VALID_IPV4_TYPES.includes(type)) {
        throw validationError("Invalid IPv4 configuration type.");
    }

    if (type !== "static") {
        return {
            type,
            address: "",
            prefix: 24,
            gateway: ""
        };
    }

    const address = String(config.address || "").trim();
    const prefix = Number(config.prefix);
    const gateway = String(config.gateway || "").trim();

    if (net.isIP(address) !== 4) {
        throw validationError("Invalid IPv4 address.");
    }

    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
        throw validationError("Invalid IPv4 prefix.");
    }

    if (gateway && net.isIP(gateway) !== 4) {
        throw validationError("Invalid IPv4 gateway.");
    }

    return { type, address, prefix, gateway };
}

function validateIPv6(config = {}) {
    const type = config.type || "none";

    if (!VALID_IPV6_TYPES.includes(type)) {
        throw validationError("Invalid IPv6 configuration type.");
    }

    const acceptRa = config.acceptRa === true;

    if (type !== "static") {
        return {
            type,
            address: "",
            prefix: 64,
            gateway: "",
            acceptRa
        };
    }

    const address = String(config.address || "").trim();
    const prefix = Number(config.prefix);
    const gateway = String(config.gateway || "").trim();

    if (net.isIP(address) !== 6) {
        throw validationError("Invalid IPv6 address.");
    }

    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) {
        throw validationError("Invalid IPv6 prefix.");
    }

    if (gateway && net.isIP(gateway) !== 6) {
        throw validationError("Invalid IPv6 gateway.");
    }

    return { type, address, prefix, gateway, acceptRa };
}

// ==========================================
// DNS VALIDATION
// ==========================================

function validateDNS(config = {}) {
    const addresses = config.addresses ?? [];

    if (!Array.isArray(addresses)) {
        throw validationError(
            "DNS addresses must be an array."
        );
    }

    const normalized = [];

    for (const value of addresses) {
        if (typeof value !== "string") {
            throw validationError("Invalid DNS address.");
        }

        const address = value.trim();

        // Ignore empty input fields.
        if (!address) continue;

        if (net.isIP(address) === 0) {
            throw validationError(
                `Invalid DNS address: ${address}`
            );
        }

        // Prevent duplicate DNS entries.
        if (!normalized.includes(address)) {
            normalized.push(address);
        }
    }

    return {
        addresses: normalized
    };
}

// ==========================================
// VALIDATE INTERFACE CONFIGURATION
// ==========================================

function validateInterfaceConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
        throw validationError("Invalid interface configuration.");
    }

    const description = String(config.description || "").trim();

    if (description.length > 100) {
        throw validationError(
            "Description must not exceed 100 characters."
        );
    }

    if (
        config.enabled !== undefined &&
        typeof config.enabled !== "boolean"
    ) {
        throw validationError("Invalid interface enabled state.");
    }

    const macAddress = String(config.macAddress || "")
        .trim()
        .toUpperCase();

    if (
        macAddress &&
        !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(macAddress)
    ) {
        throw validationError("Invalid MAC address.");
    }

    const mtu = Number(config.mtu ?? 1500);

    if (!Number.isInteger(mtu) || mtu < 68 || mtu > 65535) {
        throw validationError("Invalid MTU value.");
    }

    return {
        description,
        enabled: config.enabled ?? true,
        macAddress,
        mtu,

        ipv4: validateIPv4(config.ipv4 || {}),
        ipv6: validateIPv6(config.ipv6 || {}),

        dns: validateDNS(config.dns || {})
    };
}

// ==========================================
// SAVE PENDING CONFIGURATION
// ==========================================

async function saveInterfaceConfig(interfaceName, config) {
    if (
        typeof interfaceName !== "string" ||
        !/^[a-zA-Z0-9_.-]{1,15}$/.test(interfaceName)
    ) {
        throw validationError("Invalid interface name.");
    }

    const physicalInterfaces = await getInterfaces();

    if (!physicalInterfaces.some(item => item.name === interfaceName)) {
        throw validationError(
            `Interface ${interfaceName} does not exist.`,
            404
        );
    }

    const normalized = validateInterfaceConfig(config);

    const operation = writeQueue.then(async () => {
        const data = await readRawConfig();

        data.interfaces[interfaceName] = {
            description: normalized.description
        };

        data.pendingInterfaces[interfaceName] = normalized;

        await writeRawConfig(data);

        return normalized;
    });

    writeQueue = operation.catch(() => {});

    return operation;
}

// ==========================================
// READ PENDING CONFIGURATION
// ==========================================

async function getPendingInterfaceConfig(interfaceName) {
    const data = await readRawConfig();

    return data.pendingInterfaces[interfaceName] || null;
}

// ==========================================
// CLEAR PENDING CONFIGURATION
// ==========================================

async function clearPendingInterfaceConfig(interfaceName) {
    const operation = writeQueue.then(async () => {
        const data = await readRawConfig();

        delete data.pendingInterfaces[interfaceName];

        await writeRawConfig(data);
    });

    writeQueue = operation.catch(() => {});

    return operation;
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
    getInterfaces,
    readInterfaceConfig,
    getInterfaceConfig,
    saveInterfaceConfig,
    getPendingInterfaceConfig,
    clearPendingInterfaceConfig,
    defaultInterfaceConfig,
    validateInterfaceConfig,
    readNetplanDocument
};