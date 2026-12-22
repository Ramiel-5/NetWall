const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const net = require("net");

const { execFile } = require("child_process");
const { promisify } = require("util");
const { randomUUID } = require("crypto");

const { readNatConfig } = require("./natService");
const { getInterfaces } = require("./interfaceService");

const execFileAsync = promisify(execFile);

// ==================================================
// CONFIGURATION
// ==================================================

const NFT_BIN = "/usr/sbin/nft";
const SYSCTL_BIN = "/usr/sbin/sysctl";

const TABLE_FAMILY = "ip";
const TABLE_NAME = "netwall_nat";

const TEMP_DIR = "/tmp";

const NAT_TABLE = `${TABLE_FAMILY} ${TABLE_NAME}`;

const PRIORITY_DSTNAT = -100;
const PRIORITY_SRCNAT = 100;

// ==================================================
// ERRORS
// ==================================================

function createError(
    message,
    code = "NAT_APPLY_FAILED",
    statusCode = 500
) {
    const error = new Error(message);

    error.code = code;
    error.statusCode = statusCode;

    return error;
}

// ==================================================
// COMMAND EXECUTION
// ==================================================

async function execute(command, args = [], options = {}) {
    try {
        return await execFileAsync(command, args, {
            encoding: "utf8",
            timeout: 30000,
            maxBuffer: 1024 * 1024,
            ...options
        });
    } catch (error) {
        const detail =
            error.stderr ||
            error.stdout ||
            error.message;

        throw createError(
            `${command} failed: ${String(detail).trim()}`
        );
    }
}

// ==================================================
// VALIDATION / NFT QUOTING
// ==================================================

function quote(value) {
    return `"${String(value)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')}"`;
}

function validInterface(name) {
    return (
        typeof name === "string" &&
        /^[a-zA-Z0-9_.:-]{1,32}$/.test(name)
    );
}

function validIPv4(address) {
    return (
        typeof address === "string" &&
        net.isIP(address) === 4
    );
}

function validNetwork(value) {
    if (value === "any") {
        return true;
    }

    if (typeof value !== "string") {
        return false;
    }

    const parts = value.split("/");

    if (parts.length !== 2) {
        return false;
    }

    const prefix = Number(parts[1]);

    return (
        validIPv4(parts[0]) &&
        Number.isInteger(prefix) &&
        prefix >= 0 &&
        prefix <= 32
    );
}

function validPort(value) {
    const port = Number(value);

    return (
        Number.isInteger(port) &&
        port >= 1 &&
        port <= 65535
    );
}

// ==================================================
// INTERFACE INFORMATION
// ==================================================

async function getPhysicalInterfaces() {
    return getInterfaces();
}

function ipv4ToNumber(address) {
    return address
        .split(".")
        .reduce(
            (result, part) =>
                ((result << 8) | Number(part)) >>> 0,
            0
        );
}

function numberToIPv4(number) {
    return [
        (number >>> 24) & 255,
        (number >>> 16) & 255,
        (number >>> 8) & 255,
        number & 255
    ].join(".");
}

function netmaskToPrefix(netmask) {
    if (!validIPv4(netmask)) {
        return null;
    }

    const number = ipv4ToNumber(netmask);

    let prefix = 0;
    let zeroFound = false;

    for (let bit = 31; bit >= 0; bit--) {
        const enabled = (number >>> bit) & 1;

        if (enabled) {
            if (zeroFound) {
                return null;
            }

            prefix++;
        } else {
            zeroFound = true;
        }
    }

    return prefix;
}

function getNetworkAddress(address, prefix) {
    const ip = ipv4ToNumber(address);

    const mask = prefix === 0
        ? 0
        : (0xFFFFFFFF << (32 - prefix)) >>> 0;

    return numberToIPv4((ip & mask) >>> 0);
}

function getIPv4Networks(interfaceName) {
    const interfaces = os.networkInterfaces();

    const entries = interfaces[interfaceName] || [];

    const networks = [];

    for (const entry of entries) {
        if (
            entry.family !== "IPv4" &&
            entry.family !== 4
        ) {
            continue;
        }

        if (
            entry.internal ||
            !validIPv4(entry.address)
        ) {
            continue;
        }

        const prefix = netmaskToPrefix(entry.netmask);

        if (prefix === null) {
            continue;
        }

        const octets = entry.address.split(".");

        const firstOctet = Number(octets[0]);
        const secondOctet = Number(octets[1]);

        if (firstOctet === 127) {
            continue;
        }

        if (
            firstOctet === 169 &&
            secondOctet === 254
        ) {
            continue;
        }

        const network = getNetworkAddress(
            entry.address,
            prefix
        );

        const cidr = `${network}/${prefix}`;

        if (!networks.some(item => item.network === cidr)) {
            networks.push({
                address: entry.address,
                prefix,
                network: cidr
            });
        }
    }

    return networks;
}

function getAllInternalNetworks(
    interfaceNames,
    wanInterface
) {
    const result = [];

    for (const interfaceName of interfaceNames) {
        if (interfaceName === wanInterface) {
            continue;
        }

        const networks = getIPv4Networks(interfaceName);

        for (const item of networks) {
            if (!result.includes(item.network)) {
                result.push(item.network);
            }
        }
    }

    return result;
}

// ==================================================
// INTERFACE VALIDATION
// ==================================================

function validateWanInterface(
    wanInterface,
    interfaceNames,
    required = true
) {
    if (!wanInterface && !required) {
        return;
    }

    if (!validInterface(wanInterface)) {
        throw createError(
            "WAN interface has not been configured.",
            "INVALID_WAN_INTERFACE",
            400
        );
    }

    if (!interfaceNames.includes(wanInterface)) {
        throw createError(
            `WAN interface "${wanInterface}" does not exist.`,
            "INVALID_WAN_INTERFACE",
            400
        );
    }
}

// ==================================================
// NFT RULE HELPERS
// ==================================================

function interfaceMatch(direction, interfaceName) {
    if (!validInterface(interfaceName)) {
        throw createError(
            "Invalid network interface.",
            "INVALID_NAT_INTERFACE",
            400
        );
    }

    // nftables uses iifname and oifname.
    const keyword = direction === "i"
        ? "iifname"
        : direction === "o"
            ? "oifname"
            : null;

    if (!keyword) {
        throw createError(
            "Invalid interface direction.",
            "INVALID_NAT_INTERFACE",
            400
        );
    }

    return `${keyword} ${quote(interfaceName)}`;
}

function protocolExpressions(protocol) {
    switch (protocol) {
        case "tcp":
            return ["tcp"];

        case "udp":
            return ["udp"];

        case "tcp-udp":
            return ["tcp", "udp"];

        default:
            throw createError(
                "Unsupported NAT protocol.",
                "INVALID_NAT_PROTOCOL",
                400
            );
    }
}

// ==================================================
// 1:1 NAT
// ==================================================

function buildOneToOneRules(rules, wanInterface) {
    const result = [];

    for (const rule of rules || []) {
        if (!rule.enabled) {
            continue;
        }

        const externalAddress = rule.externalAddress;
        const internalAddress = rule.internalAddress;

        if (
            !validIPv4(externalAddress) ||
            !validIPv4(internalAddress)
        ) {
            throw createError(
                "Invalid 1:1 NAT configuration.",
                "INVALID_ONE_TO_ONE_RULE",
                400
            );
        }

        result.push(
            `add rule ip ${TABLE_NAME} prerouting ` +
            `${interfaceMatch("i", wanInterface)} ` +
            `ip daddr ${externalAddress} ` +
            `dnat to ${internalAddress}`
        );

        result.push(
            `add rule ip ${TABLE_NAME} postrouting ` +
            `${interfaceMatch("o", wanInterface)} ` +
            `ip saddr ${internalAddress} ` +
            `snat to ${externalAddress}`
        );
    }

    return result;
}

// ==================================================
// PORT FORWARD
// ==================================================

function buildPortForwardRules(rules, wanInterface) {
    const result = [];

    for (const rule of rules || []) {
        if (!rule.enabled) {
            continue;
        }

        if (
            !validIPv4(rule.internalAddress) ||
            !validPort(rule.externalPort) ||
            !validPort(rule.internalPort)
        ) {
            throw createError(
                "Invalid Port Forward configuration.",
                "INVALID_PORT_FORWARD_RULE",
                400
            );
        }

        const protocols = protocolExpressions(rule.protocol);

        for (const protocol of protocols) {
            let expression =
                `${interfaceMatch("i", wanInterface)} `;

            if (rule.externalAddress !== "any") {
                if (!validIPv4(rule.externalAddress)) {
                    throw createError(
                        "Invalid external IP in Port Forward.",
                        "INVALID_PORT_FORWARD_RULE",
                        400
                    );
                }

                expression +=
                    `ip daddr ${rule.externalAddress} `;
            }

            expression +=
                `${protocol} dport ${rule.externalPort} ` +
                `dnat to ${rule.internalAddress}:${rule.internalPort}`;

            result.push(
                `add rule ip ${TABLE_NAME} prerouting ${expression}`
            );
        }
    }

    return result;
}

// ==================================================
// OUTBOUND AUTOMATIC
// ==================================================

function buildAutomaticOutboundRules(
    interfaceNames,
    wanInterface
) {
    const result = [];

    const networks = getAllInternalNetworks(
        interfaceNames,
        wanInterface
    );

    for (const network of networks) {
        result.push(
            `add rule ip ${TABLE_NAME} postrouting ` +
            `${interfaceMatch("o", wanInterface)} ` +
            `ip saddr ${network} masquerade`
        );
    }

    return result;
}

// ==================================================
// OUTBOUND MANUAL
// ==================================================

function buildManualOutboundRules(rules, wanInterface) {
    const result = [];

    for (const rule of rules || []) {
        if (!rule.enabled) {
            continue;
        }

        if (!validNetwork(rule.source)) {
            throw createError(
                "Invalid Outbound NAT source.",
                "INVALID_OUTBOUND_SOURCE",
                400
            );
        }

        if (!validNetwork(rule.destination)) {
            throw createError(
                "Invalid Outbound NAT destination.",
                "INVALID_OUTBOUND_DESTINATION",
                400
            );
        }

        let expression =
            `${interfaceMatch("o", wanInterface)} `;

        if (rule.source !== "any") {
            expression += `ip saddr ${rule.source} `;
        }

        if (rule.destination !== "any") {
            expression += `ip daddr ${rule.destination} `;
        }

        if (rule.translationAddress === "interface") {
            expression += "masquerade";
        } else {
            if (!validIPv4(rule.translationAddress)) {
                throw createError(
                    "Invalid Outbound NAT translation address.",
                    "INVALID_TRANSLATION_ADDRESS",
                    400
                );
            }

            expression +=
                `snat to ${rule.translationAddress}`;
        }

        result.push(
            `add rule ip ${TABLE_NAME} postrouting ${expression}`
        );
    }

    return result;
}

// ==================================================
// OUTBOUND MODE
// ==================================================

function buildOutboundRules(
    config,
    interfaceNames,
    wanInterface
) {
    const outbound = config.outbound || {};

    const mode = outbound.mode || "automatic";

    const manualRules = outbound.rules || [];

    switch (mode) {
        case "automatic":
            return buildAutomaticOutboundRules(
                interfaceNames,
                wanInterface
            );

        case "hybrid":
            return [
                ...buildAutomaticOutboundRules(
                    interfaceNames,
                    wanInterface
                ),
                ...buildManualOutboundRules(
                    manualRules,
                    wanInterface
                )
            ];

        case "manual":
            return buildManualOutboundRules(
                manualRules,
                wanInterface
            );

        case "disabled":
            return [];

        default:
            throw createError(
                "Unsupported Outbound NAT mode.",
                "INVALID_OUTBOUND_MODE",
                400
            );
    }
}

// ==================================================
// WAN REQUIREMENT
// ==================================================

function hasEnabledRules(rules) {
    return (rules || []).some(rule => rule.enabled);
}

function needsWanInterface(config, interfaceNames) {
    const hasOneToOne = hasEnabledRules(config.oneToOne);

    const hasPortForward = hasEnabledRules(config.portForward);

    const outboundMode = config.outbound?.mode || "automatic";

    const hasManualRules = hasEnabledRules(
        config.outbound?.rules
    );

    const hasAutomaticNetworks =
        getAllInternalNetworks(
            interfaceNames,
            config.wanInterface
        ).length > 0;

    if (hasOneToOne || hasPortForward) {
        return true;
    }

    if (outboundMode === "manual" && hasManualRules) {
        return true;
    }

    if (
        outboundMode === "automatic" ||
        outboundMode === "hybrid"
    ) {
        return hasAutomaticNetworks || hasManualRules;
    }

    return false;
}

// ==================================================
// BUILD NFT RULESET
// ==================================================

function buildNatRuleset(
    config,
    interfaceNames,
    wanInterface
) {
    const requiresWan = needsWanInterface(
        config,
        interfaceNames
    );

    if (requiresWan) {
        validateWanInterface(
            wanInterface,
            interfaceNames,
            true
        );
    }

    const rules = [];

    if (requiresWan) {
        rules.push(
            ...buildOneToOneRules(
                config.oneToOne,
                wanInterface
            )
        );

        rules.push(
            ...buildPortForwardRules(
                config.portForward,
                wanInterface
            )
        );

        rules.push(
            ...buildOutboundRules(
                config,
                interfaceNames,
                wanInterface
            )
        );
    }

    const lines = [
        `add table ip ${TABLE_NAME}`,

        `add chain ip ${TABLE_NAME} prerouting { ` +
        `type nat hook prerouting priority ${PRIORITY_DSTNAT}; ` +
        `policy accept; }`,

        `add chain ip ${TABLE_NAME} postrouting { ` +
        `type nat hook postrouting priority ${PRIORITY_SRCNAT}; ` +
        `policy accept; }`,

        ...rules
    ];

    return `${lines.join("\n")}\n`;
}

// ==================================================
// TABLE MANAGEMENT
// ==================================================

async function tableExists() {
    try {
        await execute(NFT_BIN, [
            "list",
            "table",
            TABLE_FAMILY,
            TABLE_NAME
        ]);

        return true;
    } catch (error) {
        const message = error.message.toLowerCase();

        if (
            message.includes("no such file or directory") ||
            message.includes("does not exist") ||
            message.includes("not found")
        ) {
            return false;
        }

        throw error;
    }
}

async function applyRuleset(ruleset) {
    const temporaryFile = path.join(
        TEMP_DIR,
        `netwall-nat-${process.pid}-${randomUUID()}.nft`
    );

    try {
        const exists = await tableExists();

        let finalRuleset = ruleset;

        if (exists) {
            finalRuleset =
                `delete table ${NAT_TABLE}\n${ruleset}`;
        }

        await fs.writeFile(
            temporaryFile,
            finalRuleset,
            {
                encoding: "utf8",
                mode: 0o600
            }
        );

        await execute(NFT_BIN, [
            "-c",
            "-f",
            temporaryFile
        ]);

        await execute(NFT_BIN, [
            "-f",
            temporaryFile
        ]);
    } finally {
        await fs.rm(
            temporaryFile,
            { force: true }
        ).catch(() => {});
    }
}

// ==================================================
// IPV4 FORWARDING
// ==================================================

async function ensureIPv4Forwarding() {
    const sysctlFile =
        "/etc/sysctl.d/99-netwall-ip-forwarding.conf";

    await fs.writeFile(
        sysctlFile,
        "net.ipv4.ip_forward=1\n",
        {
            encoding: "utf8",
            mode: 0o644
        }
    );

    await execute(SYSCTL_BIN, [
        "-w",
        "net.ipv4.ip_forward=1"
    ]);
}

// ==================================================
// WAN CONFIGURATION
// ==================================================

function getWanInterface(config) {
    return config.wanInterface || "";
}

// ==================================================
// APPLY NAT
// ==================================================

async function applyNat() {
    const [config, physicalInterfaces] = await Promise.all([
        readNatConfig(),
        getPhysicalInterfaces()
    ]);

    const interfaceNames = physicalInterfaces.map(
        item => item.name
    );

    const wanInterface = getWanInterface(config);

    const requiresWan = needsWanInterface(
        config,
        interfaceNames
    );

    if (requiresWan) {
        validateWanInterface(
            wanInterface,
            interfaceNames,
            true
        );
    }

    const ruleset = buildNatRuleset(
        config,
        interfaceNames,
        wanInterface
    );

    const hasOneToOne = hasEnabledRules(
        config.oneToOne
    );

    const hasPortForward = hasEnabledRules(
        config.portForward
    );

    const outboundMode = config.outbound?.mode || "automatic";

    const hasOutboundRules = hasEnabledRules(
        config.outbound?.rules
    );

    const hasAutomaticNetworks =
        getAllInternalNetworks(
            interfaceNames,
            wanInterface
        ).length > 0;

    const needsForwarding =
        hasOneToOne ||
        hasPortForward ||
        (
            outboundMode === "automatic" &&
            hasAutomaticNetworks
        ) ||
        (
            outboundMode === "hybrid" &&
            (hasAutomaticNetworks || hasOutboundRules)
        ) ||
        (
            outboundMode === "manual" &&
            hasOutboundRules
        );

    if (needsForwarding) {
        await ensureIPv4Forwarding();
    }

    await applyRuleset(ruleset);

    return {
        success: true,
        message: "NAT configuration applied successfully.",
        wanInterface,
        outboundMode
    };
}

// ==================================================
// EXPORTS
// ==================================================

module.exports = {
    applyNat,
    applyOutboundNAT: applyNat,

    buildNatRuleset,

    buildOneToOneRules,
    buildPortForwardRules,

    buildAutomaticOutboundRules,
    buildManualOutboundRules,
    buildOutboundRules,

    getPhysicalInterfaces,
    getIPv4Networks,
    getAllInternalNetworks,

    ensureIPv4Forwarding
};