const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const {
    readAssignments
} = require("./interfaceService");

const {
    readNatConfig
} = require("./natService");

const execFileAsync = promisify(execFile);

const TABLE_FAMILY = "ip";
const TABLE_NAME = "netwall_nat";

function nftQuote(value) {
    return `"${String(value)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')}"`;
}

function ipv4ToBigInt(address) {
    return address
        .split(".")
        .reduce(
            (result, octet) =>
                (result << 8n) | BigInt(Number(octet)),
            0n
        );
}

function bigIntToIPv4(value) {
    return [
        Number((value >> 24n) & 255n),
        Number((value >> 16n) & 255n),
        Number((value >> 8n) & 255n),
        Number(value & 255n)
    ].join(".");
}

function getNetworkCIDR(address, prefix) {
    const bits = 32n;
    const prefixBits = BigInt(prefix);

    const mask = prefixBits === 0n
        ? 0n
        : ((2n ** bits - 1n) << (bits - prefixBits)) &
          (2n ** bits - 1n);

    const network = ipv4ToBigInt(address) & mask;

    return `${bigIntToIPv4(network)}/${prefix}`;
}

async function getInterfaceIPv4Subnets(nic) {
    const { stdout } = await execFileAsync(
        "ip",
        ["-j", "-4", "address", "show", "dev", nic]
    );

    const interfaces = JSON.parse(stdout);

    const subnets = new Set();

    for (const iface of interfaces) {
        for (const addressInfo of iface.addr_info || []) {
            if (
                addressInfo.family !== "inet" ||
                addressInfo.scope !== "global"
            ) {
                continue;
            }

            const address = addressInfo.local;
            const prefix = Number(addressInfo.prefixlen);

            if (
                !address ||
                address.startsWith("127.") ||
                address.startsWith("169.254.") ||
                !Number.isInteger(prefix) ||
                prefix < 0 ||
                prefix > 32
            ) {
                continue;
            }

            subnets.add(getNetworkCIDR(address, prefix));
        }
    }

    return [...subnets];
}

async function getAutomaticRules(wanNic, internalInterfaces) {
    const rules = [];

    for (const item of internalInterfaces) {
        const subnets = await getInterfaceIPv4Subnets(item.nic);

        for (const subnet of subnets) {
            rules.push({
                source: subnet,
                nic: wanNic,
                interfaceId: item.id,
                role: item.role
            });
        }
    }

    return rules;
}

async function buildRuleset() {
    const [assignments, config] = await Promise.all([
        readAssignments(),
        readNatConfig()
    ]);

    const interfaces = assignments.interfaces || [];

    const wanInterfaces = interfaces.filter(
        item => item.role === "WAN" && item.nic
    );

    const internalInterfaces = interfaces.filter(
        item =>
            ["LAN", "OPT"].includes(item.role) &&
            item.nic
    );

    if (config.outbound.mode !== "disabled") {
        if (wanInterfaces.length !== 1) {
            throw new Error(
                "Outbound NAT requires exactly one assigned WAN interface."
            );
        }

        if (internalInterfaces.length === 0) {
            throw new Error(
                "Outbound NAT requires at least one LAN or OPT interface."
            );
        }
    }

    const lines = [
        `table ${TABLE_FAMILY} ${TABLE_NAME} {`,
        "    chain postrouting {",
        "        type nat hook postrouting priority srcnat; policy accept;"
    ];

    const mode = config.outbound.mode;

    if (mode === "automatic" || mode === "hybrid") {
        const wan = wanInterfaces[0];

        const automaticRules = await getAutomaticRules(
            wan.nic,
            internalInterfaces
        );

        for (const rule of automaticRules) {
            lines.push(
                `        ip saddr ${rule.source} oifname ${nftQuote(rule.nic)} masquerade`
            );
        }
    }

    if (mode === "manual" || mode === "hybrid") {
        const wan = wanInterfaces[0];

        const manualRules = config.outbound.rules || [];

        for (const rule of manualRules) {
            if (rule.enabled === false) {
                continue;
            }

            lines.push(
                `        ip saddr ${rule.source} oifname ${nftQuote(wan.nic)} masquerade`
            );
        }
    }

    lines.push("    }");
    lines.push("}");

    return `${lines.join("\n")}\n`;
}

async function ensureIPv4Forwarding() {
    // Enable IPv4 forwarding immediately.
    await execFileAsync("sysctl", [
        "-w",
        "net.ipv4.ip_forward=1"
    ]);

    // Persist the setting across reboots.
    const configPath =
        "/etc/sysctl.d/99-netwall-ip-forwarding.conf";

    await fs.writeFile(
        configPath,
        "net.ipv4.ip_forward=1\n",
        { mode: 0o644 }
    );
}

async function applyOutboundNAT() {
    const tempFile = path.join(
        os.tmpdir(),
        `netwall-nat-${process.pid}-${Date.now()}.nft`
    );

    try {
        const ruleset = await buildRuleset();

        await ensureIPv4Forwarding();

        let tableExists = false;

        try {
            await execFileAsync("nft", [
                "list",
                "table",
                TABLE_FAMILY,
                TABLE_NAME
            ]);

            tableExists = true;
        } catch (error) {
            if (error.code === "ENOENT") {
                throw new Error("nft command is not installed.");
            }

            if (
                !String(error.stderr || "").includes("No such file") &&
                error.code !== 1
            ) {
                throw error;
            }
        }

        const script = [
            tableExists
                ? `delete table ${TABLE_FAMILY} ${TABLE_NAME}`
                : "",
            ruleset
        ].filter(Boolean).join("\n");

        await fs.writeFile(tempFile, script, {
            mode: 0o600
        });

        await execFileAsync("nft", ["-c", "-f", tempFile]);
        await execFileAsync("nft", ["-f", tempFile]);

        return {
            success: true,
            message: "Outbound NAT applied successfully."
        };
    } catch (error) {
        const wrapped = new Error(
            error.stderr || error.message ||
            "Unable to apply Outbound NAT."
        );

        wrapped.code = "NAT_APPLY_FAILED";

        throw wrapped;
    } finally {
        await fs.rm(tempFile, { force: true }).catch(() => {});
    }
}

module.exports = {
    buildRuleset,
    applyOutboundNAT
};