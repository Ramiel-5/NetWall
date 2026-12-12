const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { readAssignments } = require("./interfaceService");

const CONFIG_FILE = path.join(__dirname, "..", "data", "firewall-rules.json");

async function readFirewallConfig() {
    try {
        const raw = await fs.readFile(CONFIG_FILE, "utf8");
        const config = JSON.parse(raw);
        return { rules: Array.isArray(config.rules) ? config.rules : [] };
    } catch (error) {
        if (error.code === "ENOENT") return { rules: [] };
        throw error;
    }
}

const execFileAsync = promisify(execFile);
const TABLE_FAMILY = "inet";
const TABLE_NAME = "netwall";

function nftQuote(value) {
    return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function parseNetwork(value) {
    if (!value) return null;
    const [address, prefix] = value.split("/");
    const family = address.includes(":") ? "ip6" : "ip";
    return { family, address: prefix === undefined ? address : `${address}/${prefix}` };
}

function buildMatches(rule) {
    const matches = [];
    const source = parseNetwork(rule.source);
    const destination = parseNetwork(rule.destination);

    if (source) matches.push(`${source.family} saddr ${source.address}`);
    if (destination) matches.push(`${destination.family} daddr ${destination.address}`);

    if (rule.protocol === "tcp" || rule.protocol === "udp") {
        matches.push(`meta l4proto ${rule.protocol}`);
        if (rule.sourcePort) matches.push(`${rule.protocol} sport ${Number(rule.sourcePort)}`);
        if (rule.destinationPort) matches.push(`${rule.protocol} dport ${Number(rule.destinationPort)}`);
    } else if (rule.protocol === "icmp") {
        matches.push("meta l4proto icmp");
    } else if (rule.protocol === "icmpv6") {
        matches.push("meta l4proto ipv6-icmp");
    }
    return matches;
}

function buildRuleLine(rule, nic) {
    const matches = [];
    if (nic) matches.push(`iifname ${nftQuote(nic)}`);
    matches.push(...buildMatches(rule));
    const action = rule.action === "ACCEPT"
        ? "accept"
        : rule.action === "DROP"
            ? "drop"
            : (rule.protocol === "tcp" ? "reject with tcp reset" : "reject");
    return `        ${matches.length ? `${matches.join(" ")} ` : ""}${action}`;
}

async function buildRuleset() {
    const [config, assignments] = await Promise.all([readFirewallConfig(), readAssignments()]);
    const interfaces = assignments.interfaces || [];
    const nicById = new Map(
        interfaces
            .filter(item => item.nic && item.enabled !== false)
            .map(item => [String(item.id).toUpperCase(), item.nic])
    );

    const rules = (config.rules || [])
        .filter(rule => rule.enabled !== false)
        .sort((a, b) => (a.position || 0) - (b.position || 0));

    const lines = [
        `table ${TABLE_FAMILY} ${TABLE_NAME} {`,
        "    chain input {",
        "        type filter hook input priority filter; policy accept;",
        "        ct state invalid drop"
    ];

    for (const rule of rules) {
        const id = String(rule.interface || "").toUpperCase();
        if (id === "FLOATING") {
            lines.push(buildRuleLine(rule, null));
        } else {
            const nic = nicById.get(id);
            if (nic) lines.push(buildRuleLine(rule, nic));
        }
    }

    lines.push("        ct state established,related accept");
    lines.push("    }");
    lines.push("    chain forward {");
    lines.push("        type filter hook forward priority filter; policy accept;");
    lines.push("        ct state invalid drop");

    for (const rule of rules) {
        const id = String(rule.interface || "").toUpperCase();
        if (id === "FLOATING") {
            lines.push(buildRuleLine(rule, null));
        } else {
            const nic = nicById.get(id);
            if (nic) lines.push(buildRuleLine(rule, nic));
        }
    }

    lines.push("        ct state established,related accept");
    lines.push("    }");
    lines.push("}");
    return `${lines.join("\n")}\n`;
}

async function applyFirewallRules() {
    const ruleset = await buildRuleset();
    const tempFile = path.join(os.tmpdir(), `netwall-${process.pid}-${Date.now()}.nft`);
    try {
        let deleteExisting = false;
        try {
            await execFileAsync("nft", ["list", "table", TABLE_FAMILY, TABLE_NAME]);
            deleteExisting = true;
        } catch (error) {
            if (error.code !== 1 && !String(error.stderr || "").includes("No such file")) {
                // A missing table is expected; other errors should not be hidden.
                if (error.code === "ENOENT") throw new Error("nft command is not installed");
            }
        }

        const script = `${deleteExisting ? `delete table ${TABLE_FAMILY} ${TABLE_NAME}\n` : ""}${ruleset}`;
        await fs.writeFile(tempFile, script, { mode: 0o600 });
        await execFileAsync("nft", ["-c", "-f", tempFile]);
        await execFileAsync("nft", ["-f", tempFile]);
        return { success: true, message: "Firewall rules applied successfully" };
    } catch (error) {
        const wrapped = new Error(error.stderr || error.message || "Unable to apply nftables rules");
        wrapped.code = "FIREWALL_APPLY_FAILED";
        throw wrapped;
    } finally {
        await fs.rm(tempFile, { force: true }).catch(() => {});
    }
}

module.exports = { applyFirewallRules, buildRuleset };
