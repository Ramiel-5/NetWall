const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const { randomUUID } = require("crypto");

const DATA_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(DATA_DIR, "nat.json");

const VALID_MODES = [
    "automatic",
    "hybrid",
    "manual",
    "disabled"
];

let writeQueue = Promise.resolve();

function defaultConfig() {
    return {
        outbound: {
            mode: "automatic",
            rules: []
        }
    };
}

async function readNatConfig() {
    try {
        const raw = await fs.readFile(CONFIG_FILE, "utf8");
        const config = JSON.parse(raw);

        if (
            !config ||
            !config.outbound ||
            !Array.isArray(config.outbound.rules)
        ) {
            throw new Error("Invalid nat.json configuration");
        }

        return {
            outbound: {
                mode: VALID_MODES.includes(config.outbound.mode)
                    ? config.outbound.mode
                    : "automatic",
                rules: config.outbound.rules
            }
        };
    } catch (error) {
        if (error.code === "ENOENT") {
            return defaultConfig();
        }

        throw error;
    }
}

async function saveNatConfig(config) {
    const run = async () => {
        await fs.mkdir(DATA_DIR, { recursive: true });

        const tempFile =
            `${CONFIG_FILE}.${process.pid}.${randomUUID()}.tmp`;

        try {
            await fs.writeFile(
                tempFile,
                `${JSON.stringify(config, null, 4)}\n`,
                { mode: 0o600 }
            );

            await fs.rename(tempFile, CONFIG_FILE);
        } finally {
            await fs.rm(tempFile, { force: true }).catch(() => {});
        }
    };

    const current = writeQueue.then(run, run);
    writeQueue = current.catch(() => {});

    return current;
}

function validIPv4Network(value) {
    if (typeof value !== "string" || !value) {
        return false;
    }

    const parts = value.split("/");

    if (parts.length > 2 || net.isIP(parts[0]) !== 4) {
        return false;
    }

    if (parts.length === 1) {
        return true;
    }

    if (!/^\d+$/.test(parts[1])) {
        return false;
    }

    const prefix = Number(parts[1]);

    return prefix >= 0 && prefix <= 32;
}

function normalizeRule(data, existing = {}) {
    return {
        id: existing.id || data.id || randomUUID(),
        enabled: data.enabled === undefined
            ? existing.enabled !== false
            : data.enabled !== false,
        source: String(data.source ?? existing.source ?? "").trim(),
        description: String(
            data.description ?? existing.description ?? ""
        ).trim()
    };
}

function validateRule(rule) {
    if (!validIPv4Network(rule.source)) {
        throw new Error(
            "Source must be a valid IPv4 address or CIDR."
        );
    }

    if (rule.description.length > 200) {
        throw new Error(
            "Description must be 200 characters or fewer."
        );
    }
}

function validateNatConfig(config) {
    if (!config || !config.outbound) {
        throw new Error("Invalid NAT configuration.");
    }

    if (!VALID_MODES.includes(config.outbound.mode)) {
        throw new Error("Invalid Outbound NAT mode.");
    }

    if (!Array.isArray(config.outbound.rules)) {
        throw new Error("Outbound NAT rules must be an array.");
    }

    const ids = new Set();

    config.outbound.rules = config.outbound.rules.map(data => {
        const rule = normalizeRule(data);

        validateRule(rule);

        if (ids.has(rule.id)) {
            throw new Error("Duplicate Outbound NAT rule ID.");
        }

        ids.add(rule.id);

        return rule;
    });

    return config;
}

async function getNatConfig() {
    return readNatConfig();
}

async function saveFullNatConfig(data) {
    const config = validateNatConfig({
        outbound: {
            mode: String(data?.outbound?.mode || "").toLowerCase(),
            rules: data?.outbound?.rules
        }
    });

    await saveNatConfig(config);

    return config;
}

async function setOutboundMode(mode) {
    const config = await readNatConfig();

    config.outbound.mode = String(mode || "").toLowerCase();

    validateNatConfig(config);

    await saveNatConfig(config);

    return config;
}

async function addOutboundRule(data) {
    const config = await readNatConfig();
    const rule = normalizeRule(data);

    validateRule(rule);

    config.outbound.rules.push(rule);

    await saveNatConfig(config);

    return rule;
}

async function updateOutboundRule(id, data) {
    const config = await readNatConfig();

    const index = config.outbound.rules.findIndex(
        item => item.id === id
    );

    if (index < 0) {
        throw new Error("Outbound NAT rule not found.");
    }

    const updated = normalizeRule(data, config.outbound.rules[index]);

    validateRule(updated);

    config.outbound.rules[index] = updated;

    await saveNatConfig(config);

    return updated;
}

async function deleteOutboundRule(id) {
    const config = await readNatConfig();

    const previousLength = config.outbound.rules.length;

    config.outbound.rules = config.outbound.rules.filter(
        item => item.id !== id
    );

    if (config.outbound.rules.length === previousLength) {
        throw new Error("Outbound NAT rule not found.");
    }

    await saveNatConfig(config);
}

async function toggleOutboundRule(id) {
    const config = await readNatConfig();

    const rule = config.outbound.rules.find(
        item => item.id === id
    );

    if (!rule) {
        throw new Error("Outbound NAT rule not found.");
    }

    rule.enabled = rule.enabled === false;

    await saveNatConfig(config);

    return rule;
}

module.exports = {
    getNatConfig,
    readNatConfig,
    saveNatConfig,
    saveFullNatConfig,
    validateNatConfig,
    setOutboundMode,
    addOutboundRule,
    updateOutboundRule,
    deleteOutboundRule,
    toggleOutboundRule
};