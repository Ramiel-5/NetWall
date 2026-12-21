const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const { randomUUID } = require("crypto");

// ==========================================
// CONFIGURATION
// ==========================================

const CONFIG_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(CONFIG_DIR, "interfaces.json");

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
        }
    };
}

// ==========================================
// VALIDATION ERROR
// ==========================================

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

// ==========================================
// READ RAW CONFIGURATION
// ==========================================

async function readRawConfig() {
    try {
        const content = await fs.readFile(CONFIG_FILE, "utf8");
        const data = JSON.parse(content);

        if (
            !data ||
            typeof data !== "object" ||
            Array.isArray(data) ||
            !data.interfaces ||
            typeof data.interfaces !== "object" ||
            Array.isArray(data.interfaces)
        ) {
            throw new Error("Invalid interfaces configuration.");
        }

        return data;

    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                interfaces: {}
            };
        }

        throw error;
    }
}

// ==========================================
// PHYSICAL INTERFACE DETECTION
// ==========================================

async function getInterfaces() {
    let names;

    try {
        names = await fs.readdir(SYS_CLASS_NET);
    } catch (error) {
        throw new Error(
            `Unable to read network interfaces: ${error.message}`
        );
    }

    const interfaces = [];

    for (const name of names) {

        // Exclude only the loopback interface.
        if (name === "lo") {
            continue;
        }

        const interfacePath = path.join(
            SYS_CLASS_NET,
            name
        );

        // Physical interfaces normally have a device entry.
        try {
            await fs.access(
                path.join(interfacePath, "device")
            );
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
// READ INTERFACE CONFIGURATION
// ==========================================

async function readInterfaceConfig() {
    const savedData = await readRawConfig();
    const physicalInterfaces = await getInterfaces();

    const result = {};

    for (const physical of physicalInterfaces) {

        const saved =
            savedData.interfaces[physical.name] || {};

        const defaults = defaultInterfaceConfig();

        result[physical.name] = {
            ...defaults,
            ...saved,

            macAddress:
                saved.macAddress || physical.macAddress,

            mtu:
                saved.mtu ?? physical.mtu,

            ipv4: {
                ...defaults.ipv4,
                ...(saved.ipv4 || {})
            },

            ipv6: {
                ...defaults.ipv6,
                ...(saved.ipv6 || {})
            }
        };
    }

    return {
        interfaces: result
    };
}

// ==========================================
// GET SINGLE INTERFACE CONFIGURATION
// ==========================================

async function getInterfaceConfig(interfaceName) {
    if (
        typeof interfaceName !== "string" ||
        !interfaceName.trim()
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
// VALIDATE IPv4
// ==========================================

function validateIPv4(config = {}) {
    const type = config.type || "none";

    if (!VALID_IPV4_TYPES.includes(type)) {
        throw validationError(
            "Invalid IPv4 configuration type."
        );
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

    if (
        !Number.isInteger(prefix) ||
        prefix < 0 ||
        prefix > 32
    ) {
        throw validationError("Invalid IPv4 prefix.");
    }

    if (gateway && net.isIP(gateway) !== 4) {
        throw validationError("Invalid IPv4 gateway.");
    }

    return {
        type,
        address,
        prefix,
        gateway
    };
}

// ==========================================
// VALIDATE IPv6
// ==========================================

function validateIPv6(config = {}) {
    const type = config.type || "none";

    if (!VALID_IPV6_TYPES.includes(type)) {
        throw validationError(
            "Invalid IPv6 configuration type."
        );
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

    if (
        !Number.isInteger(prefix) ||
        prefix < 0 ||
        prefix > 128
    ) {
        throw validationError("Invalid IPv6 prefix.");
    }

    if (gateway && net.isIP(gateway) !== 6) {
        throw validationError("Invalid IPv6 gateway.");
    }

    return {
        type,
        address,
        prefix,
        gateway,
        acceptRa
    };
}

// ==========================================
// VALIDATE INTERFACE CONFIGURATION
// ==========================================

function validateInterfaceConfig(config) {
    if (
        !config ||
        typeof config !== "object" ||
        Array.isArray(config)
    ) {
        throw validationError(
            "Invalid interface configuration."
        );
    }

    const defaults = defaultInterfaceConfig();

    const description = String(
        config.description ?? defaults.description
    ).trim();

    if (description.length > 100) {
        throw validationError(
            "Description must not exceed 100 characters."
        );
    }

    if (
        config.enabled !== undefined &&
        typeof config.enabled !== "boolean"
    ) {
        throw validationError(
            "Enable Interface must be a Boolean value."
        );
    }

    const macAddress = String(
        config.macAddress ?? ""
    ).trim().toUpperCase();

    if (
        macAddress &&
        !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(macAddress)
    ) {
        throw validationError("Invalid MAC address.");
    }

    const mtu = Number(
        config.mtu ?? defaults.mtu
    );

    if (
        !Number.isInteger(mtu) ||
        mtu < 68 ||
        mtu > 65535
    ) {
        throw validationError("Invalid MTU value.");
    }

    return {
        description,

        enabled:
            config.enabled ?? defaults.enabled,

        macAddress,

        mtu,

        ipv4: validateIPv4(config.ipv4 || {}),

        ipv6: validateIPv6(config.ipv6 || {})
    };
}

// ==========================================
// SAVE INTERFACE CONFIGURATION
// ==========================================

async function saveInterfaceConfig(interfaceName, config) {
    if (
        typeof interfaceName !== "string" ||
        !interfaceName.trim()
    ) {
        throw validationError("Invalid interface name.");
    }

    const physicalInterfaces = await getInterfaces();

    if (
        !physicalInterfaces.some(
            item => item.name === interfaceName
        )
    ) {
        throw validationError(
            `Interface ${interfaceName} does not exist.`,
            404
        );
    }

    const normalized = validateInterfaceConfig(config);

    // Queue writes to prevent concurrent file conflicts.
    const operation = writeQueue.then(async () => {

        // Read raw data to preserve configurations of
        // interfaces that are temporarily unavailable.
        const currentData = await readRawConfig();

        currentData.interfaces[interfaceName] = normalized;

        await fs.mkdir(CONFIG_DIR, {
            recursive: true
        });

        const tempFile = `${CONFIG_FILE}.${process.pid}.${randomUUID()}.tmp`;

        try {
            await fs.writeFile(
                tempFile,
                `${JSON.stringify(currentData, null, 4)}\n`,
                {
                    mode: 0o600
                }
            );

            await fs.rename(
                tempFile,
                CONFIG_FILE
            );

        } catch (error) {
            await fs.rm(tempFile, {
                force: true
            }).catch(() => {});

            throw error;
        }

        return normalized;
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
    defaultInterfaceConfig
};