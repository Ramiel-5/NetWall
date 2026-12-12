const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const { randomUUID } = require("crypto");
const { readAssignments } = require("./interfaceService");
const { applyFirewallRules } = require("./firewallApplyService");

const DATA_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(DATA_DIR, "firewall-rules.json");
const VALID_ACTIONS = ["ACCEPT", "DROP", "REJECT"];
const VALID_PROTOCOLS = ["tcp", "udp", "icmp", "icmpv6", "all"];
const VALID_STATE_TYPES = ["keep"];
let transactionQueue = Promise.resolve();

async function readConfig() {
    try {
        const raw = await fs.readFile(CONFIG_FILE, "utf8");
        const config = JSON.parse(raw);
        if (!config || !Array.isArray(config.rules)) {
            throw new Error("Invalid firewall-rules.json: expected a rules array");
        }
        return { rules: config.rules };
    } catch (error) {
        if (error.code === "ENOENT") return { rules: [] };
        throw error;
    }
}

async function saveConfig(config) {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tempFile = `${CONFIG_FILE}.${process.pid}.${randomUUID()}.tmp`;
    try {
        await fs.writeFile(tempFile, `${JSON.stringify(config, null, 4)}\n`, { mode: 0o600 });
        await fs.rename(tempFile, CONFIG_FILE);
    } finally {
        await fs.rm(tempFile, { force: true }).catch(() => {});
    }
}

function normalizeRule(rule, existing = {}) {
    const protocol = String(rule.protocol ?? existing.protocol ?? "all").toLowerCase();
    const stateType = String(rule.stateType ?? existing.stateType ?? "keep").toLowerCase();

    return {
        id: existing.id || rule.id || randomUUID(),
        position: Number.isInteger(existing.position) ? existing.position : Number(rule.position) || 0,
        enabled: rule.enabled === undefined ? (existing.enabled !== false) : rule.enabled !== false,
        interface: String(rule.interface ?? existing.interface ?? "").trim().toUpperCase(),
        action: String(rule.action ?? existing.action ?? "ACCEPT").toUpperCase(),
        protocol,
        stateType,
        source: String(rule.source ?? existing.source ?? "").trim(),
        sourcePort: String(rule.sourcePort ?? existing.sourcePort ?? "").trim(),
        destination: String(rule.destination ?? existing.destination ?? "").trim(),
        destinationPort: String(rule.destinationPort ?? existing.destinationPort ?? "").trim(),
        description: String(rule.description ?? existing.description ?? "").trim()
    };
}

function validAddress(value) {
    if (!value) return true;
    const parts = value.split("/");
    if (parts.length > 2) return false;
    const family = net.isIP(parts[0]);
    if (!family) return false;
    if (parts.length === 1) return true;
    if (!/^\d+$/.test(parts[1])) return false;
    const prefix = Number(parts[1]);
    return prefix >= 0 && prefix <= (family === 4 ? 32 : 128);
}

function validPort(value) {
    if (!value) return true;
    if (!/^\d+$/.test(value)) return false;
    const port = Number(value);
    return port >= 1 && port <= 65535;
}

async function validateRule(rule) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        throw new Error("Invalid firewall rule");
    }
    if (!VALID_ACTIONS.includes(rule.action)) throw new Error("Invalid action");
    if (!VALID_PROTOCOLS.includes(rule.protocol)) throw new Error("Invalid protocol");
    if (!VALID_STATE_TYPES.includes(rule.stateType)) {
        throw new Error("Only Keep State is currently supported");
    }
    if (!rule.interface) throw new Error("Interface is required");

    const assignments = await readAssignments();
    const assigned = (assignments.interfaces || []).filter(item => item.nic);
    const validInterfaces = assigned.map(item => String(item.id).toUpperCase());
    validInterfaces.push("FLOATING");
    if (!validInterfaces.includes(rule.interface)) {
        throw new Error("Selected interface is not assigned to a network adapter");
    }

    if (!validAddress(rule.source)) throw new Error("Source must be a valid IPv4/IPv6 address or CIDR");
    if (!validAddress(rule.destination)) throw new Error("Destination must be a valid IPv4/IPv6 address or CIDR");

    if (rule.sourcePort && !["tcp", "udp"].includes(rule.protocol)) {
        throw new Error("Source port can only be used with TCP or UDP");
    }
    if (rule.destinationPort && !["tcp", "udp"].includes(rule.protocol)) {
        throw new Error("Destination port can only be used with TCP or UDP");
    }
    if (!validPort(rule.sourcePort) || !validPort(rule.destinationPort)) {
        throw new Error("Ports must be between 1 and 65535");
    }
    if (rule.protocol === "icmp" && [rule.source, rule.destination].some(v => v && net.isIP(v.split("/")[0]) === 6)) {
        throw new Error("ICMP rules require IPv4 addresses; use ICMPv6 for IPv6");
    }
    if (rule.protocol === "icmpv6" && [rule.source, rule.destination].some(v => v && net.isIP(v.split("/")[0]) === 4)) {
        throw new Error("ICMPv6 rules require IPv6 addresses");
    }
    if (rule.description.length > 200) throw new Error("Description must be 200 characters or fewer");
}

function sortRules(rules) {
    return [...rules].sort((a, b) => (a.position || 0) - (b.position || 0));
}

async function getFirewallRules(interfaceId = null) {
    const { rules } = await readConfig();
    const sorted = sortRules(rules);
    if (!interfaceId) return sorted;
    return sorted.filter(rule => rule.interface === String(interfaceId).toUpperCase());
}

async function addFirewallRule(data) {
    const rule = normalizeRule(data);
    await validateRule(rule);
    const config = await readConfig();
    rule.position = config.rules.length
        ? Math.max(...config.rules.map(item => Number(item.position) || 0)) + 1
        : 1;
    config.rules.push(rule);
    await saveConfig(config);
    return rule;
}

async function updateFirewallRule(id, data) {
    const config = await readConfig();
    const index = config.rules.findIndex(item => item.id === id);
    if (index < 0) throw new Error("Firewall rule not found");
    const updated = normalizeRule(data, config.rules[index]);
    updated.id = config.rules[index].id;
    updated.position = config.rules[index].position;
    await validateRule(updated);
    config.rules[index] = updated;
    await saveConfig(config);
    return updated;
}

async function deleteFirewallRule(id) {
    const config = await readConfig();
    const before = config.rules.length;
    config.rules = config.rules.filter(item => item.id !== id);
    if (config.rules.length === before) throw new Error("Firewall rule not found");
    config.rules = sortRules(config.rules).map((rule, index) => ({ ...rule, position: index + 1 }));
    await saveConfig(config);
}

async function toggleFirewallRule(id) {
    const config = await readConfig();
    const rule = config.rules.find(item => item.id === id);
    if (!rule) throw new Error("Firewall rule not found");
    rule.enabled = rule.enabled === false;
    await saveConfig(config);
    return rule;
}

async function reorderFirewallRules(ids) {
    if (!Array.isArray(ids)) throw new Error("Rule IDs must be an array");
    const config = await readConfig();
    if (ids.length !== config.rules.length || new Set(ids).size !== ids.length) {
        throw new Error("Invalid rule order");
    }
    const byId = new Map(config.rules.map(rule => [rule.id, rule]));
    if (ids.some(id => !byId.has(id))) throw new Error("Invalid rule order");
    config.rules = ids.map((id, index) => ({ ...byId.get(id), position: index + 1 }));
    await saveConfig(config);
    return sortRules(config.rules);
}

async function runFirewallTransaction(operation) {
    const run = async () => {
        const previous = await readConfig();
        try {
            const result = await operation();
            await applyFirewallRules();
            return result;
        } catch (error) {
            await saveConfig(previous);
            try {
                await applyFirewallRules();
            } catch (rollbackError) {
                error.message += `; rollback apply also failed: ${rollbackError.message}`;
            }
            throw error;
        }
    };
    const current = transactionQueue.then(run, run);
    transactionQueue = current.catch(() => {});
    return current;
}

module.exports = {
    getFirewallRules,
    addFirewallRule,
    updateFirewallRule,
    deleteFirewallRule,
    toggleFirewallRule,
    reorderFirewallRules,
    runFirewallTransaction,
    readConfig
};
