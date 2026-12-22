const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { randomUUID } = require("crypto");

const { getInterfaces } = require("./interfaceService");

const execFileAsync = promisify(execFile);

// ==================================================
// CONFIGURATION
// ==================================================

const DATA_DIR = path.join(__dirname, "..", "data");
const RULES_FILE = path.join(DATA_DIR, "firewall-rules.json");
const TEMP_FILE = path.join(DATA_DIR, ".netwall-firewall-rules.nft");

const NFT_FAMILY = "inet";
const NFT_TABLE = "netwall_filter";
const NFT_CHAIN = "forward";

const VALID_ACTIONS = ["pass", "block", "reject"];

const VALID_PROTOCOLS = [
    "any",
    "tcp",
    "udp",
    "tcp-udp",
    "icmp",
    "icmpv6"
];

const VALID_FAMILIES = ["any", "ipv4", "ipv6"];
const VALID_DIRECTIONS = ["in", "out", "any"];

const VALID_ADDRESS_TYPES = [
    "any",
    "host",
    "network",
    "range"
];

let writeQueue = Promise.resolve();

// ==================================================
// ERRORS
// ==================================================

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

// ==================================================
// DEFAULT DATA
// ==================================================

function defaultRulesData() {
    return {
        floating: [],
        interfaces: {}
    };
}

// ==================================================
// REMOVE LEGACY PROPERTIES
// ==================================================

function removeLegacyProperties(rule) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        return rule;
    }

    const {
        quick,
        log,
        ...cleanRule
    } = rule;

    return cleanRule;
}

function cleanRulesData(data) {
    const floating = Array.isArray(data.floating)
        ? data.floating.map(removeLegacyProperties)
        : [];

    const interfaces = {};

    if (
        data.interfaces &&
        typeof data.interfaces === "object" &&
        !Array.isArray(data.interfaces)
    ) {
        for (const [name, rules] of Object.entries(data.interfaces)) {
            interfaces[name] = Array.isArray(rules)
                ? rules.map(removeLegacyProperties)
                : [];
        }
    }

    return {
        floating,
        interfaces
    };
}

// ==================================================
// WRITE JSON
// ==================================================

async function writeRulesData(data) {
    await fs.mkdir(DATA_DIR, { recursive: true });

    const tempPath =
        `${RULES_FILE}.${process.pid}.${randomUUID()}.tmp`;

    try {
        await fs.writeFile(
            tempPath,
            `${JSON.stringify(cleanRulesData(data), null, 4)}\n`,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

        await fs.rename(tempPath, RULES_FILE);
    } catch (error) {
        await fs.rm(tempPath, { force: true }).catch(() => {});
        throw error;
    }
}

// ==================================================
// ENSURE DATA FILE
// ==================================================

async function ensureDataFile() {
    await fs.mkdir(DATA_DIR, { recursive: true });

    try {
        await fs.access(RULES_FILE);
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }

        await writeRulesData(defaultRulesData());
    }
}

// ==================================================
// READ / WRITE JSON
// ==================================================

async function readRulesData() {
    await ensureDataFile();

    const content = await fs.readFile(RULES_FILE, "utf8");
    const data = JSON.parse(content);

    return cleanRulesData(data);
}

function queueWrite(operation) {
    const result = writeQueue.then(operation);

    writeQueue = result.catch(() => {});

    return result;
}

// ==================================================
// PHYSICAL INTERFACES
// ==================================================

async function getPhysicalInterfaceNames() {
    const interfaces = await getInterfaces();

    return interfaces
        .map(item => item.name)
        .filter(name => typeof name === "string" && name.length > 0);
}

// ==================================================
// IP HELPERS
// ==================================================

function validateAddress(value, family = "any") {
    const address = String(value || "").trim();

    if (!address) {
        throw validationError("Address is required.");
    }

    const parts = address.split("/");

    if (parts.length > 2) {
        throw validationError("Invalid IP address.");
    }

    const ip = parts[0];
    const version = net.isIP(ip);

    if (!version) {
        throw validationError("Invalid IP address.");
    }

    if (family === "ipv4" && version !== 4) {
        throw validationError("Expected an IPv4 address.");
    }

    if (family === "ipv6" && version !== 6) {
        throw validationError("Expected an IPv6 address.");
    }

    if (parts.length === 2) {
        const prefix = Number(parts[1]);
        const max = version === 4 ? 32 : 128;

        if (
            !Number.isInteger(prefix) ||
            prefix < 0 ||
            prefix > max
        ) {
            throw validationError("Invalid network prefix.");
        }
    }

    return {
        address,
        version,
        hasPrefix: parts.length === 2
    };
}

function ipToBigInt(address) {
    const version = net.isIP(address);

    if (version === 4) {
        return address
            .split(".")
            .reduce(
                (result, part) =>
                    (result << 8n) | BigInt(Number(part)),
                0n
            );
    }

    if (version !== 6) {
        throw validationError("Invalid IP address.");
    }

    let ip = address.toLowerCase();

    if (ip.includes(".")) {
        const lastColon = ip.lastIndexOf(":");
        const ipv4 = ip.slice(lastColon + 1);

        const value = ipToBigInt(ipv4);

        const high = Number((value >> 16n) & 0xffffn);
        const low = Number(value & 0xffffn);

        ip = `${ip.slice(0, lastColon)}:${high.toString(16)}:${low.toString(16)}`;
    }

    const halves = ip.split("::");

    let groups;

    if (halves.length === 2) {
        const left = halves[0]
            ? halves[0].split(":")
            : [];

        const right = halves[1]
            ? halves[1].split(":")
            : [];

        const missing = 8 - left.length - right.length;

        if (missing < 1) {
            throw validationError("Invalid IPv6 address.");
        }

        groups = [
            ...left,
            ...Array(missing).fill("0"),
            ...right
        ];
    } else {
        groups = ip.split(":");
    }

    if (groups.length !== 8) {
        throw validationError("Invalid IPv6 address.");
    }

    return groups.reduce(
        (result, group) =>
            (result << 16n) | BigInt(parseInt(group, 16)),
        0n
    );
}

// ==================================================
// PORT VALIDATION
// ==================================================

function validatePort(value) {
    if (
        value === "" ||
        value === null ||
        value === undefined
    ) {
        return "";
    }

    const port = Number(value);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw validationError("Invalid port number.");
    }

    return port;
}

// ==================================================
// ADDRESS SELECTOR
// ==================================================

function normalizeAddress(input = {}, family = "any") {
    const type = input.type || "any";

    if (!VALID_ADDRESS_TYPES.includes(type)) {
        throw validationError("Invalid address type.");
    }

    if (type === "any") {
        return {
            type: "any",
            address: "",
            start: "",
            end: ""
        };
    }

    if (type === "host" || type === "network") {
        const result = validateAddress(input.address, family);

        if (type === "host" && result.hasPrefix) {
            throw validationError(
                "Host address must not contain a network prefix."
            );
        }

        if (type === "network" && !result.hasPrefix) {
            throw validationError(
                "Network address must include a prefix."
            );
        }

        return {
            type,
            address: result.address,
            start: "",
            end: ""
        };
    }

    const start = validateAddress(input.start, family);
    const end = validateAddress(input.end, family);

    if (start.hasPrefix || end.hasPrefix) {
        throw validationError(
            "Address range must contain individual IP addresses."
        );
    }

    if (start.version !== end.version) {
        throw validationError(
            "Address range must use the same IP family."
        );
    }

    if (
        ipToBigInt(start.address) >
        ipToBigInt(end.address)
    ) {
        throw validationError(
            "Range start must not be greater than range end."
        );
    }

    return {
        type: "range",
        address: "",
        start: start.address,
        end: end.address
    };
}

// ==================================================
// RULE NORMALIZATION
// ==================================================

function normalizeRule(input = {}, options = {}) {
    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        throw validationError("Invalid firewall rule.");
    }

    const action = String(input.action || "pass").toLowerCase();
    const protocol = String(input.protocol || "any").toLowerCase();
    const family = String(input.family || "any").toLowerCase();

    if (!VALID_ACTIONS.includes(action)) {
        throw validationError("Invalid firewall action.");
    }

    if (!VALID_PROTOCOLS.includes(protocol)) {
        throw validationError("Invalid protocol.");
    }

    if (!VALID_FAMILIES.includes(family)) {
        throw validationError("Invalid address family.");
    }

    const description = String(input.description || "").trim();

    if (description.length > 120) {
        throw validationError(
            "Description must not exceed 120 characters."
        );
    }

    const id = String(
        options.id || input.id || randomUUID()
    );

    if (
        id.length > 80 ||
        !/^[a-zA-Z0-9_-]+$/.test(id)
    ) {
        throw validationError("Invalid firewall rule ID.");
    }

    const source = normalizeAddress(input.source, family);
    const destination = normalizeAddress(input.destination, family);

    const sourceVersion = source.type === "range"
        ? net.isIP(source.start)
        : source.type === "any"
            ? 0
            : net.isIP(source.address.split("/")[0]);

    const destinationVersion = destination.type === "range"
        ? net.isIP(destination.start)
        : destination.type === "any"
            ? 0
            : net.isIP(destination.address.split("/")[0]);

    if (
        sourceVersion &&
        destinationVersion &&
        sourceVersion !== destinationVersion
    ) {
        throw validationError(
            "Source and destination must use the same IP family."
        );
    }

    const addressVersion = sourceVersion || destinationVersion;

    if (
        family === "ipv4" &&
        addressVersion === 6
    ) {
        throw validationError("Expected IPv4 addresses.");
    }

    if (
        family === "ipv6" &&
        addressVersion === 4
    ) {
        throw validationError("Expected IPv6 addresses.");
    }

    if (protocol === "icmp" && family === "ipv6") {
        throw validationError(
            "ICMP protocol requires IPv4 or Any family."
        );
    }

    if (protocol === "icmpv6" && family === "ipv4") {
        throw validationError(
            "ICMPv6 protocol requires IPv6 or Any family."
        );
    }

    const supportsPorts = [
        "tcp",
        "udp",
        "tcp-udp"
    ].includes(protocol);

    const sourcePort = supportsPorts
        ? validatePort(input.sourcePort)
        : "";

    const destinationPort = supportsPorts
        ? validatePort(input.destinationPort)
        : "";

    // Logging is always enabled.
    // The legacy input.log property is intentionally ignored.
    const rule = {
        id,
        enabled: input.enabled !== false,
        action,
        family,
        protocol,
        source,
        sourcePort,
        destination,
        destinationPort,
        description
    };

    if (options.floating) {
        const direction = String(
            input.direction || "in"
        ).toLowerCase();

        if (!VALID_DIRECTIONS.includes(direction)) {
            throw validationError("Invalid floating direction.");
        }

        const available = options.interfaces || [];

        const selected = Array.isArray(input.interfaces)
            ? [...new Set(input.interfaces)]
            : [];

        if (!selected.length) {
            throw validationError(
                "Select at least one interface for a floating rule."
            );
        }

        for (const name of selected) {
            if (!available.includes(name)) {
                throw validationError(
                    `Invalid interface: ${name}`
                );
            }
        }

        rule.direction = direction;
        rule.interfaces = selected;
    } else {
        rule.interface = options.interfaceName;
    }

    return rule;
}

// ==================================================
// GET FIREWALL CONFIG
// ==================================================

async function getFirewallConfig() {
    const [data, interfaceNames] = await Promise.all([
        readRulesData(),
        getPhysicalInterfaceNames()
    ]);

    const rules = {};

    for (const name of interfaceNames) {
        rules[name] = Array.isArray(data.interfaces[name])
            ? data.interfaces[name]
            : [];
    }

    return {
        interfaces: interfaceNames,
        floating: data.floating,
        rules
    };
}

// ==================================================
// SAVE RULES
// ==================================================

async function saveRules(tab, rules) {
    if (!Array.isArray(rules)) {
        throw validationError("Rules must be an array.");
    }

    const interfaceNames = await getPhysicalInterfaceNames();

    if (
        tab !== "floating" &&
        !interfaceNames.includes(tab)
    ) {
        throw validationError("Unknown interface.", 404);
    }

    const normalized = rules.map(rule => {
        if (tab === "floating") {
            return normalizeRule(rule, {
                floating: true,
                interfaces: interfaceNames
            });
        }

        return normalizeRule(rule, {
            interfaceName: tab
        });
    });

    const ids = normalized.map(rule => rule.id);

    if (new Set(ids).size !== ids.length) {
        throw validationError("Duplicate firewall rule ID.");
    }

    return queueWrite(async () => {
        const data = await readRulesData();

        if (tab === "floating") {
            data.floating = normalized;
        } else {
            data.interfaces[tab] = normalized;
        }

        await writeRulesData(data);

        return normalized;
    });
}

// ==================================================
// NFT STRING HELPERS
// ==================================================

function nftQuote(value) {
    return `"${String(value)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "")
        .replace(/\r/g, "")}"`;
}

// ==================================================
// ADDRESS EXPRESSIONS
// ==================================================

function addressExpression(selector, side) {
    if (!selector || selector.type === "any") {
        return [];
    }

    const address = selector.type === "range"
        ? `${selector.start}-${selector.end}`
        : selector.address;

    const ip = selector.type === "range"
        ? selector.start
        : address.split("/")[0];

    const nftFamily = net.isIP(ip) === 6 ? "ip6" : "ip";

    return [
        `${nftFamily} ${side} ${address}`
    ];
}

// ==================================================
// PROTOCOL EXPRESSIONS
// ==================================================

function protocolExpression(protocol) {
    switch (protocol) {
        case "tcp":
            return ["meta l4proto tcp"];

        case "udp":
            return ["meta l4proto udp"];

        case "tcp-udp":
            return ["meta l4proto { tcp, udp }"];

        case "icmp":
            return ["meta l4proto icmp"];

        case "icmpv6":
            return ["meta l4proto ipv6-icmp"];

        default:
            return [];
    }
}

// ==================================================
// LOGGING EXPRESSIONS
// ==================================================

function actionLogName(action) {
    switch (action) {
        case "pass":
            return "ACCEPT";

        case "block":
            return "DROP";

        case "reject":
            return "REJECT";

        default:
            return "UNKNOWN";
    }
}

function buildLogExpression(rule, interfaceNames, direction) {
    const action = actionLogName(rule.action);

    const interfaceName = interfaceNames.length
        ? interfaceNames.join(",")
        : "unknown";

    const prefix = [
        "NETWALL:",
        `RULE=${rule.id}`,
        `ACTION=${action}`,
        `IFACE=${interfaceName}`,
        `DIR=${direction.toUpperCase()}`
    ].join(" ");

    return `log prefix ${nftQuote(`${prefix} `)} level info`;
}

// ==================================================
// BUILD ONE NFT RULE
// ==================================================

function buildNftRule(rule, interfaceNames, direction) {
    if (!rule.enabled) {
        return "";
    }

    const expressions = [];

    if (direction === "in") {
        if (interfaceNames.length === 1) {
            expressions.push(
                `iifname ${nftQuote(interfaceNames[0])}`
            );
        } else {
            expressions.push(
                `iifname { ${interfaceNames.map(nftQuote).join(", ")} }`
            );
        }
    }

    if (direction === "out") {
        if (interfaceNames.length === 1) {
            expressions.push(
                `oifname ${nftQuote(interfaceNames[0])}`
            );
        } else {
            expressions.push(
                `oifname { ${interfaceNames.map(nftQuote).join(", ")} }`
            );
        }
    }

    if (rule.family === "ipv4") {
        expressions.push("meta nfproto ipv4");
    } else if (rule.family === "ipv6") {
        expressions.push("meta nfproto ipv6");
    }

    expressions.push(
        ...protocolExpression(rule.protocol)
    );

    expressions.push(
        ...addressExpression(rule.source, "saddr")
    );

    expressions.push(
        ...addressExpression(rule.destination, "daddr")
    );

    if (rule.sourcePort) {
        expressions.push(`th sport ${rule.sourcePort}`);
    }

    if (rule.destinationPort) {
        expressions.push(`th dport ${rule.destinationPort}`);
    }

    // ALWAYS LOG MATCHING PACKETS.
    // Logging is placed before the verdict.
    expressions.push(
        buildLogExpression(rule, interfaceNames, direction)
    );

    // Packet and byte counters.
    expressions.push("counter");

    if (rule.action === "pass") {
        expressions.push("accept");
    } else if (rule.action === "block") {
        expressions.push("drop");
    } else {
        expressions.push(
            "reject with icmpx type admin-prohibited"
        );
    }

    return `add rule ${NFT_FAMILY} ${NFT_TABLE} ${NFT_CHAIN} ${expressions.join(" ")} comment ${nftQuote(`netwall:${rule.id}`)}`;
}

// ==================================================
// BUILD FLOATING RULES
// ==================================================

function buildFloatingRules(rule) {
    if (!rule.enabled) {
        return [];
    }

    const lines = [];

    if (
        rule.direction === "in" ||
        rule.direction === "any"
    ) {
        const line = buildNftRule(
            rule,
            rule.interfaces,
            "in"
        );

        if (line) {
            lines.push(line);
        }
    }

    if (
        rule.direction === "out" ||
        rule.direction === "any"
    ) {
        const line = buildNftRule(
            rule,
            rule.interfaces,
            "out"
        );

        if (line) {
            lines.push(line);
        }
    }

    return lines;
}

// ==================================================
// BUILD COMPLETE RULESET
// ==================================================

function buildRuleset(data, interfaceNames) {
    const lines = [
        `add table ${NFT_FAMILY} ${NFT_TABLE}`,

        `add chain ${NFT_FAMILY} ${NFT_TABLE} ${NFT_CHAIN} { type filter hook forward priority filter; policy accept; }`
    ];

    for (const rule of data.floating) {
        lines.push(...buildFloatingRules(rule));
    }

    for (const name of interfaceNames) {
        const rules = data.interfaces[name] || [];

        for (const rule of rules) {
            const line = buildNftRule(
                rule,
                [name],
                "in"
            );

            if (line) {
                lines.push(line);
            }
        }
    }

    return `${lines.join("\n")}\n`;
}

// ==================================================
// NFT TABLE CHECK
// ==================================================

async function nftExists() {
    try {
        await execFileAsync("nft", [
            "list",
            "table",
            NFT_FAMILY,
            NFT_TABLE
        ]);

        return true;
    } catch (error) {
        if (error.code === "ENOENT") {
            throw new Error("nft command is not installed.");
        }

        return false;
    }
}

// ==================================================
// APPLY NFT RULES
// ==================================================

async function applyNftRules() {
    const [data, interfaceNames] = await Promise.all([
        readRulesData(),
        getPhysicalInterfaceNames()
    ]);

    const exists = await nftExists();

    const ruleset = buildRuleset(
        data,
        interfaceNames
    );

    const script = exists
        ? `delete table ${NFT_FAMILY} ${NFT_TABLE}\n${ruleset}`
        : ruleset;

    await fs.mkdir(DATA_DIR, { recursive: true });

    try {
        await fs.writeFile(TEMP_FILE, script, {
            encoding: "utf8",
            mode: 0o600
        });

        await execFileAsync(
            "nft",
            ["-c", "-f", TEMP_FILE],
            {
                timeout: 15000,
                maxBuffer: 1024 * 1024
            }
        );

        await execFileAsync(
            "nft",
            ["-f", TEMP_FILE],
            {
                timeout: 15000,
                maxBuffer: 1024 * 1024
            }
        );

        return {
            success: true,
            message: "Firewall rules applied successfully."
        };
    } catch (error) {
        const detail = error.stderr || error.message;

        throw new Error(
            `Failed to apply nftables rules: ${detail}`
        );
    } finally {
        await fs.rm(TEMP_FILE, {
            force: true
        }).catch(() => {});
    }
}

// ==================================================
// READ NFT COUNTERS
// ==================================================

async function getRuleCounters() {
    try {
        const { stdout } = await execFileAsync(
            "nft",
            [
                "-j",
                "list",
                "chain",
                NFT_FAMILY,
                NFT_TABLE,
                NFT_CHAIN
            ],
            {
                timeout: 10000,
                maxBuffer: 1024 * 1024
            }
        );

        const result = JSON.parse(stdout);
        const counters = {};

        for (const item of result.nftables || []) {
            const rule = item.rule;

            if (!rule) {
                continue;
            }

            const comment = rule.comment || "";
            const match = comment.match(/^netwall:(.+)$/);

            if (!match) {
                continue;
            }

            const id = match[1];

            let packets = 0;
            let bytes = 0;

            for (const expression of rule.expr || []) {
                if (expression.counter) {
                    packets += Number(
                        expression.counter.packets || 0
                    );

                    bytes += Number(
                        expression.counter.bytes || 0
                    );
                }
            }

            if (!counters[id]) {
                counters[id] = {
                    packets: 0,
                    bytes: 0
                };
            }

            counters[id].packets += packets;
            counters[id].bytes += bytes;
        }

        return counters;
    } catch {
        return {};
    }
}

// ==================================================
// COMPLETE FIREWALL STATE
// ==================================================

async function getFirewallState() {
    const config = await getFirewallConfig();
    const counters = await getRuleCounters();

    function attachCounters(rules) {
        return rules.map(rule => ({
            ...rule,
            packets: counters[rule.id]?.packets || 0,
            bytes: counters[rule.id]?.bytes || 0
        }));
    }

    const rules = {};

    for (const [name, items] of Object.entries(config.rules)) {
        rules[name] = attachCounters(items);
    }

    return {
        interfaces: config.interfaces,
        floating: attachCounters(config.floating),
        rules
    };
}

// ==================================================
// EXPORTS
// ==================================================

module.exports = {
    getFirewallConfig,
    getFirewallState,
    saveRules,
    applyNftRules,
    getRuleCounters
};