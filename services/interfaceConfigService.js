const fs = require("fs/promises");
const path = require("path");
const net = require("net");
const YAML = require("yaml");

const { execFile } = require("child_process");
const { promisify } = require("util");

const {
    getInterfaces,
    readInterfaceConfig,
    getPendingInterfaceConfig,
    clearPendingInterfaceConfig
} = require("./interfaceService");

const execFileAsync = promisify(execFile);

// ==========================================
// CONFIGURATION
// ==========================================

const NETPLAN_DIR =
    process.env.NETPLAN_DIR || "/etc/netplan";

const NETPLAN_FILE =
    process.env.NETPLAN_FILE ||
    path.join(NETPLAN_DIR, "99-netwall.yaml");

const APPLY_TIMEOUT = 120;
const GENERATE_TIMEOUT = 30000;
const APPLY_COMMAND_TIMEOUT = 60000;

let pendingApply = null;

// ==========================================
// HELPERS
// ==========================================

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function validateInterfaceName(name) {
    if (
        typeof name !== "string" ||
        !/^[a-zA-Z0-9_.-]{1,15}$/.test(name)
    ) {
        throw validationError("Invalid interface name.");
    }
}

async function execute(command, args, timeout) {
    return execFileAsync(command, args, {
        timeout,
        maxBuffer: 1024 * 1024
    });
}

// ==========================================
// DNS VALIDATION
// ==========================================

function normalizeDnsAddresses(dns) {
    const addresses = dns?.addresses ?? [];

    if (!Array.isArray(addresses)) {
        throw validationError(
            "DNS addresses must be an array."
        );
    }

    const result = [];

    for (const value of addresses) {
        if (typeof value !== "string") {
            throw validationError(
                "Invalid DNS address."
            );
        }

        const address = value.trim();

        // Ignore empty input fields.
        if (!address) continue;

        // Accept IPv4 and IPv6 only.
        if (net.isIP(address) === 0) {
            throw validationError(
                `Invalid DNS address: ${address}`
            );
        }

        // Remove duplicates.
        if (!result.includes(address)) {
            result.push(address);
        }
    }

    return result;
}

// ==========================================
// BUILD INTERFACE CONFIGURATION
// ==========================================

function buildInterfaceConfig(config) {
    const ethernet = {
        mtu: Number(config.mtu),
        dhcp4: config.ipv4.type === "dhcp",
        dhcp6: config.ipv6.type === "dhcp6",
        "accept-ra": config.ipv6.acceptRa === true
    };

    if (!config.enabled) {
        ethernet["activation-mode"] = "off";
    }

    if (config.macAddress) {
        ethernet.macaddress =
            config.macAddress.toLowerCase();
    }

    const addresses = [];
    const routes = [];

    // ======================================
    // IPv4
    // ======================================

    if (config.ipv4.type === "static") {
        addresses.push(
            `${config.ipv4.address}/${config.ipv4.prefix}`
        );

        if (config.ipv4.gateway) {
            routes.push({
                to: "default",
                via: config.ipv4.gateway
            });
        }
    }

    // ======================================
    // IPv6
    // ======================================

    if (config.ipv6.type === "static") {
        addresses.push(
            `${config.ipv6.address}/${config.ipv6.prefix}`
        );

        if (config.ipv6.gateway) {
            routes.push({
                to: "default",
                via: config.ipv6.gateway
            });
        }
    }

    if (addresses.length > 0) {
        ethernet.addresses = addresses;
    }

    if (routes.length > 0) {
        ethernet.routes = routes;
    }

    // ======================================
    // DNS
    // ======================================

    const dnsAddresses = normalizeDnsAddresses(
        config.dns
    );

    if (dnsAddresses.length > 0) {
        ethernet.nameservers = {
            addresses: dnsAddresses
        };
    }

    return ethernet;
}

// ==========================================
// FILE BACKUP
// ==========================================

async function readFileBackup() {
    try {
        const content = await fs.readFile(
            NETPLAN_FILE,
            "utf8"
        );

        const stat = await fs.stat(NETPLAN_FILE);

        return {
            exists: true,
            content,
            mode: stat.mode & 0o777
        };
    } catch (error) {
        if (error.code === "ENOENT") {
            return {
                exists: false,
                content: null,
                mode: null
            };
        }

        throw error;
    }
}

async function writeAtomic(content) {
    await fs.mkdir(NETPLAN_DIR, {
        recursive: true
    });

    const tempFile =
        `${NETPLAN_FILE}.${process.pid}.tmp`;

    try {
        await fs.writeFile(tempFile, content, {
            encoding: "utf8",
            mode: 0o600
        });

        await fs.rename(tempFile, NETPLAN_FILE);
    } catch (error) {
        await fs.rm(tempFile, {
            force: true
        }).catch(() => {});

        throw error;
    }
}

async function restoreFile(backup) {
    if (backup.exists) {
        await writeAtomic(backup.content);

        await fs.chmod(
            NETPLAN_FILE,
            backup.mode || 0o600
        );
    } else {
        await fs.rm(NETPLAN_FILE, {
            force: true
        });
    }

    await execute(
        "netplan",
        ["generate"],
        GENERATE_TIMEOUT
    );

    await execute(
        "netplan",
        ["apply"],
        APPLY_COMMAND_TIMEOUT
    );
}

// ==========================================
// BUILD SINGLE NETPLAN FILE
// ==========================================

async function buildNetplanDocument(
    interfaceName,
    pendingConfig
) {
    const [
        physicalInterfaces,
        currentData
    ] = await Promise.all([
        getInterfaces(),
        readInterfaceConfig()
    ]);

    const ethernets = {};

    for (const physical of physicalInterfaces) {
        const name = physical.name;

        let config = currentData.interfaces[name];

        // Replace the selected interface with pending config.
        if (name === interfaceName) {
            config = pendingConfig;
        }

        if (!config) continue;

        ethernets[name] =
            buildInterfaceConfig(config);
    }

    return {
        network: {
            version: 2,
            renderer: "networkd",
            ethernets
        }
    };
}

function serializeNetplan(document) {
    return (
        "# NetWall managed configuration\n" +
        "# Do not edit this file manually while NetWall is running.\n\n" +
        YAML.stringify(document)
    );
}

// ==========================================
// APPLY NETPLAN
// ==========================================

async function applyNetplan(interfaceName) {
    validateInterfaceName(interfaceName);

    if (pendingApply) {
        throw validationError(
            "Another network configuration is awaiting confirmation.",
            409
        );
    }

    const interfaces = await getInterfaces();

    if (
        !interfaces.some(
            item => item.name === interfaceName
        )
    ) {
        throw validationError(
            `Interface ${interfaceName} does not exist.`,
            404
        );
    }

    const pendingConfig =
        await getPendingInterfaceConfig(interfaceName);

    if (!pendingConfig) {
        throw validationError(
            "No saved configuration found for this interface."
        );
    }

    const document = await buildNetplanDocument(
        interfaceName,
        pendingConfig
    );

    const yamlContent =
        serializeNetplan(document);

    const backup = await readFileBackup();

    // ======================================
    // WRITE CONFIGURATION
    // ======================================

    await writeAtomic(yamlContent);

    // ======================================
    // VALIDATE CONFIGURATION
    // ======================================

    try {
        await execute(
            "netplan",
            ["generate"],
            GENERATE_TIMEOUT
        );
    } catch (error) {
        try {
            await restoreFile(backup);
        } catch (restoreError) {
            console.error(
                "Netplan restore failed:",
                restoreError.message
            );
        }

        await clearPendingInterfaceConfig(
            interfaceName
        );

        throw new Error(
            `Netplan validation failed: ${error.message}`
        );
    }

    // ======================================
    // APPLY CONFIGURATION
    // ======================================

    try {
        await execute(
            "netplan",
            ["apply"],
            APPLY_COMMAND_TIMEOUT
        );
    } catch (error) {
        try {
            await restoreFile(backup);
        } catch (restoreError) {
            console.error(
                "Netplan rollback failed:",
                restoreError.message
            );
        }

        await clearPendingInterfaceConfig(
            interfaceName
        );

        throw new Error(
            `Netplan apply failed: ${error.message}`
        );
    }

    // ======================================
    // START ROLLBACK TIMER
    // ======================================

    const state = {
        interfaceName,
        backup,
        startedAt: Date.now(),
        expiresAt:
            Date.now() + APPLY_TIMEOUT * 1000,
        timer: null,
        rollingBack: false
    };

    state.timer = setTimeout(async () => {
        if (pendingApply !== state) return;

        state.rollingBack = true;

        try {
            await restoreFile(state.backup);

            await clearPendingInterfaceConfig(
                state.interfaceName
            );

            console.log(
                `Netplan configuration for ${state.interfaceName} rolled back.`
            );
        } catch (error) {
            console.error(
                "Automatic Netplan rollback failed:",
                error.message
            );
        } finally {
            if (pendingApply === state) {
                pendingApply = null;
            }
        }
    }, APPLY_TIMEOUT * 1000);

    pendingApply = state;

    return {
        success: true,
        pendingConfirmation: true,
        interface: interfaceName,
        timeout: APPLY_TIMEOUT,
        message:
            "Network configuration applied. Confirm within 120 seconds."
    };
}

// ==========================================
// CONFIRM CONFIGURATION
// ==========================================

async function confirmNetplan() {
    const state = pendingApply;

    if (!state || state.rollingBack) {
        throw validationError(
            "No pending network configuration.",
            404
        );
    }

    clearTimeout(state.timer);

    await clearPendingInterfaceConfig(
        state.interfaceName
    );

    pendingApply = null;

    return {
        success: true,
        confirmed: true,
        message: "Network configuration confirmed."
    };
}

// ==========================================
// REJECT CONFIGURATION
// ==========================================

async function rejectNetplan() {
    const state = pendingApply;

    if (!state || state.rollingBack) {
        throw validationError(
            "No pending network configuration.",
            404
        );
    }

    clearTimeout(state.timer);
    state.rollingBack = true;

    try {
        await restoreFile(state.backup);

        await clearPendingInterfaceConfig(
            state.interfaceName
        );

        pendingApply = null;

        return {
            success: true,
            rolledBack: true,
            message:
                "Previous network configuration restored."
        };
    } catch (error) {
        state.rollingBack = false;

        state.timer = setTimeout(async () => {
            try {
                await restoreFile(state.backup);

                await clearPendingInterfaceConfig(
                    state.interfaceName
                );
            } catch (rollbackError) {
                console.error(
                    "Netplan rollback failed:",
                    rollbackError.message
                );
            } finally {
                pendingApply = null;
            }
        }, 5000);

        throw new Error(
            `Unable to restore previous configuration: ${error.message}`
        );
    }
}

// ==========================================
// APPLY STATUS
// ==========================================

function getApplyStatus() {
    if (!pendingApply) {
        return {
            pending: false
        };
    }

    const remaining = Math.max(
        0,
        Math.ceil(
            (pendingApply.expiresAt - Date.now()) / 1000
        )
    );

    return {
        pending: true,
        interface: pendingApply.interfaceName,
        timeout: APPLY_TIMEOUT,
        remaining
    };
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
    applyNetplan,
    confirmNetplan,
    rejectNetplan,
    getApplyStatus
};