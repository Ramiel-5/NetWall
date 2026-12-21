const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const { randomUUID } = require("crypto");

// ==================================================
// CONFIGURATION
// ==================================================

const DATA_DIR = path.join(__dirname, "..", "data");
const NAT_FILE = path.join(DATA_DIR, "nat.json");

const NAT_VERSION = 1;

const OUTBOUND_MODES = [
    "automatic",
    "hybrid",
    "manual",
    "disabled"
];

const PROTOCOLS = [
    "tcp",
    "udp",
    "tcp-udp"
];

let writeQueue = Promise.resolve();

// ==================================================
// DEFAULT CONFIGURATION
// ==================================================

const DEFAULT_CONFIG = {
    version: NAT_VERSION,

    wanInterface: "",

    oneToOne: [],

    portForward: [],

    outbound: {
        mode: "automatic",
        rules: []
    }
};

// ==================================================
// ERROR HANDLING
// ==================================================

function createError(
    message,
    code = "NAT_ERROR",
    statusCode = 400
) {
    const error = new Error(message);

    error.code = code;
    error.statusCode = statusCode;

    return error;
}

// ==================================================
// VALIDATION
// ==================================================

function isValidIPv4(value) {
    return (
        typeof value === "string" &&
        net.isIP(value.trim()) === 4
    );
}

function isValidIPv4Network(value) {
    if (typeof value !== "string") {
        return false;
    }

    const parts = value.trim().split("/");

    if (parts.length !== 2) {
        return false;
    }

    const [address, prefix] = parts;

    if (!isValidIPv4(address)) {
        return false;
    }

    if (!/^\d+$/.test(prefix)) {
        return false;
    }

    const prefixNumber = Number(prefix);

    return prefixNumber >= 0 && prefixNumber <= 32;
}

function isValidPort(value) {
    const port = Number(value);

    return (
        Number.isInteger(port) &&
        port >= 1 &&
        port <= 65535
    );
}

function isValidInterface(value) {
    return (
        typeof value === "string" &&
        /^[a-zA-Z0-9_.:-]{1,32}$/.test(value)
    );
}

function isValidDescription(value) {
    return (
        typeof value === "string" &&
        value.length <= 255
    );
}

// ==================================================
// NORMALIZATION HELPERS
// ==================================================

function normalizeString(value, fallback = "") {
    if (typeof value !== "string") {
        return fallback;
    }

    return value.trim();
}

function normalizeBoolean(value, fallback = true) {
    return typeof value === "boolean"
        ? value
        : fallback;
}

function normalizeId(value) {
    if (
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= 100
    ) {
        return value;
    }

    return randomUUID();
}

function validateInterface(value, fieldName) {
    const result = normalizeString(value);

    if (!isValidInterface(result)) {
        throw createError(
            `${fieldName} không hợp lệ`,
            "INVALID_NAT_INTERFACE"
        );
    }

    return result;
}

function validateIPv4(value, fieldName) {
    const result = normalizeString(value);

    if (!isValidIPv4(result)) {
        throw createError(
            `${fieldName} phải là địa chỉ IPv4 hợp lệ`,
            "INVALID_NAT_IP"
        );
    }

    return result;
}

function validateIPv4Network(value, fieldName) {
    const result = normalizeString(value);

    if (!isValidIPv4Network(result)) {
        throw createError(
            `${fieldName} phải là IPv4/CIDR hợp lệ`,
            "INVALID_NAT_NETWORK"
        );
    }

    return result;
}

function validatePort(value, fieldName) {
    if (!isValidPort(value)) {
        throw createError(
            `${fieldName} phải nằm trong khoảng 1-65535`,
            "INVALID_NAT_PORT"
        );
    }

    return Number(value);
}

function validateDescription(value) {
    const description = normalizeString(value);

    if (!isValidDescription(description)) {
        throw createError(
            "Description không được vượt quá 255 ký tự",
            "INVALID_NAT_DESCRIPTION"
        );
    }

    return description;
}

// ==================================================
// 1:1 NAT
// ==================================================

function normalizeOneToOneRule(rule = {}) {
    if (
        !rule ||
        typeof rule !== "object" ||
        Array.isArray(rule)
    ) {
        throw createError(
            "1:1 NAT rule không hợp lệ",
            "INVALID_NAT_RULE"
        );
    }

    return {
        id: normalizeId(rule.id),

        enabled: normalizeBoolean(rule.enabled),

        interface: validateInterface(
            rule.interface,
            "Interface"
        ),

        externalAddress: validateIPv4(
            rule.externalAddress,
            "External Address"
        ),

        internalAddress: validateIPv4(
            rule.internalAddress,
            "Internal Address"
        ),

        description: validateDescription(
            rule.description
        )
    };
}

// ==================================================
// PORT FORWARD
// ==================================================

function normalizePortForwardRule(rule = {}) {
    if (
        !rule ||
        typeof rule !== "object" ||
        Array.isArray(rule)
    ) {
        throw createError(
            "Port Forward rule không hợp lệ",
            "INVALID_NAT_RULE"
        );
    }

    const externalAddress = normalizeString(
        rule.externalAddress,
        "any"
    );

    if (
        externalAddress !== "any" &&
        !isValidIPv4(externalAddress)
    ) {
        throw createError(
            "External Address không hợp lệ",
            "INVALID_NAT_IP"
        );
    }

    return {
        id: normalizeId(rule.id),

        enabled: normalizeBoolean(rule.enabled),

        interface: validateInterface(
            rule.interface,
            "Interface"
        ),

        protocol: validateProtocol(rule.protocol),

        externalAddress,

        externalPort: validatePort(
            rule.externalPort,
            "External Port"
        ),

        internalAddress: validateIPv4(
            rule.internalAddress,
            "Internal Address"
        ),

        internalPort: validatePort(
            rule.internalPort,
            "Internal Port"
        ),

        description: validateDescription(
            rule.description
        )
    };
}

// ==================================================
// OUTBOUND NAT
// ==================================================

function normalizeTranslationAddress(value) {
    const address = normalizeString(value);

    if (address === "interface") {
        return "interface";
    }

    return validateIPv4(
        address,
        "Translation Address"
    );
}

function normalizeOutboundRule(rule = {}) {
    if (
        !rule ||
        typeof rule !== "object" ||
        Array.isArray(rule)
    ) {
        throw createError(
            "Outbound NAT rule không hợp lệ",
            "INVALID_NAT_RULE"
        );
    }

    const source = normalizeString(rule.source);

    let normalizedSource;

    if (source === "any") {
        normalizedSource = "any";
    } else if (isValidIPv4(source)) {
        normalizedSource = `${source}/32`;
    } else {
        normalizedSource = validateIPv4Network(
            source,
            "Source"
        );
    }

    const destination = normalizeString(
        rule.destination,
        "any"
    );

    let normalizedDestination;

    if (destination === "any") {
        normalizedDestination = "any";
    } else if (isValidIPv4(destination)) {
        normalizedDestination = `${destination}/32`;
    } else {
        normalizedDestination = validateIPv4Network(
            destination,
            "Destination"
        );
    }

    return {
        id: normalizeId(rule.id),

        enabled: normalizeBoolean(rule.enabled),

        interface: validateInterface(
            rule.interface,
            "Interface"
        ),

        source: normalizedSource,

        destination: normalizedDestination,

        translationAddress: normalizeTranslationAddress(
            rule.translationAddress
        ),

        description: validateDescription(
            rule.description
        )
    };
}

function validateProtocol(value) {
    const protocol = normalizeString(value).toLowerCase();

    if (!PROTOCOLS.includes(protocol)) {
        throw createError(
            "Protocol không hợp lệ",
            "INVALID_NAT_PROTOCOL"
        );
    }

    return protocol;
}

// ==================================================
// CONFIG NORMALIZATION
// ==================================================

function normalizeNatConfig(config = {}) {
    if (
        !config ||
        typeof config !== "object" ||
        Array.isArray(config)
    ) {
        throw createError(
            "NAT configuration không hợp lệ",
            "INVALID_NAT_CONFIG"
        );
    }

    const outboundInput = config.outbound || {};

    if (
        !outboundInput ||
        typeof outboundInput !== "object" ||
        Array.isArray(outboundInput)
    ) {
        throw createError(
            "Outbound NAT configuration không hợp lệ",
            "INVALID_NAT_CONFIG"
        );
    }

    const mode = normalizeString(
        outboundInput.mode,
        "automatic"
    ).toLowerCase();

    if (!OUTBOUND_MODES.includes(mode)) {
        throw createError(
            "Outbound NAT mode không hợp lệ",
            "INVALID_OUTBOUND_MODE"
        );
    }

    const wanInterface = normalizeString(
        config.wanInterface
    );

    if (
        wanInterface &&
        !isValidInterface(wanInterface)
    ) {
        throw createError(
            "WAN interface không hợp lệ",
            "INVALID_NAT_INTERFACE"
        );
    }

    const oneToOne = Array.isArray(config.oneToOne)
        ? config.oneToOne
        : [];

    const portForward = Array.isArray(config.portForward)
        ? config.portForward
        : [];

    const outboundRules = Array.isArray(outboundInput.rules)
        ? outboundInput.rules
        : [];

    return {
        version: NAT_VERSION,

        wanInterface,

        oneToOne: oneToOne.map(
            normalizeOneToOneRule
        ),

        portForward: portForward.map(
            normalizePortForwardRule
        ),

        outbound: {
            mode,

            rules: outboundRules.map(
                normalizeOutboundRule
            )
        }
    };
}

// ==================================================
// FILE OPERATIONS
// ==================================================

async function ensureDataDirectory() {
    await fs.mkdir(DATA_DIR, {
        recursive: true
    });
}

async function writeNatConfig(config) {
    await ensureDataDirectory();

    const normalized = normalizeNatConfig(config);

    const temporaryFile =
        `${NAT_FILE}.${process.pid}.${randomUUID()}.tmp`;

    try {
        await fs.writeFile(
            temporaryFile,
            `${JSON.stringify(normalized, null, 4)}\n`,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

        await fs.rename(
            temporaryFile,
            NAT_FILE
        );

    } catch (error) {
        await fs.rm(
            temporaryFile,
            { force: true }
        ).catch(() => {});

        throw error;
    }

    return normalized;
}

// ==================================================
// READ CONFIG
// ==================================================

async function readNatConfig() {
    await ensureDataDirectory();

    try {
        const content = await fs.readFile(
            NAT_FILE,
            "utf8"
        );

        const config = JSON.parse(content);

        return normalizeNatConfig(config);

    } catch (error) {
        if (error.code === "ENOENT") {
            return writeNatConfig(DEFAULT_CONFIG);
        }

        if (error instanceof SyntaxError) {
            throw createError(
                "File nat.json không chứa JSON hợp lệ",
                "INVALID_NAT_JSON",
                500
            );
        }

        throw error;
    }
}

// ==================================================
// SAVE CONFIG
// ==================================================

async function saveNatConfig(config) {
    const operation = writeQueue.then(async () => {
        return writeNatConfig(config);
    });

    writeQueue = operation.catch(() => {});

    return operation;
}

// ==================================================
// RESET CONFIG
// ==================================================

async function resetNatConfig() {
    return saveNatConfig(DEFAULT_CONFIG);
}

// ==================================================
// PUBLIC API
// ==================================================

async function getNatConfig() {
    return readNatConfig();
}

// ==================================================
// EXPORTS
// ==================================================

module.exports = {
    NAT_FILE,
    DEFAULT_CONFIG,
    OUTBOUND_MODES,
    PROTOCOLS,

    readNatConfig,
    getNatConfig,
    saveNatConfig,
    resetNatConfig,

    normalizeNatConfig,
    normalizeOneToOneRule,
    normalizePortForwardRule,
    normalizeOutboundRule,

    isValidIPv4,
    isValidIPv4Network,
    isValidPort,
    isValidInterface
};