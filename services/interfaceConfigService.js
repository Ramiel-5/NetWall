const fs = require("fs/promises");
const path = require("path");
const YAML = require("yaml");

const { spawn } = require("child_process");
const { execFile } = require("child_process");
const { promisify } = require("util");

const {
    getInterfaceConfig
} = require("./interfaceService");

const execFileAsync = promisify(execFile);

// ==========================================
// CONFIGURATION
// ==========================================

const NETPLAN_DIR = process.env.NETPLAN_DIR || "/etc/netplan";

const FILE_PREFIX = "99-netwall-";

const APPLY_TIMEOUT = 120;

const GENERATE_TIMEOUT = 30000;

let pendingApply = null;

// ==========================================
// HELPERS
// ==========================================

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function getFilePath(interfaceName) {
    if (
        typeof interfaceName !== "string" ||
        !/^[a-zA-Z0-9_.-]{1,15}$/.test(interfaceName)
    ) {
        throw validationError("Invalid network interface name.");
    }

    return path.join(
        NETPLAN_DIR,
        `${FILE_PREFIX}${interfaceName}.yaml`
    );
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================
// FILE OPERATIONS
// ==========================================

async function readFileBackup(filePath) {
    try {
        const content = await fs.readFile(filePath, "utf8");

        const stat = await fs.stat(filePath);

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

async function writeAtomic(filePath, content) {
    const tempPath = `${filePath}.${process.pid}.tmp`;

    try {
        await fs.writeFile(tempPath, content, {
            encoding: "utf8",
            mode: 0o600
        });

        await fs.rename(tempPath, filePath);

    } catch (error) {
        await fs.rm(tempPath, {
            force: true
        }).catch(() => {});

        throw error;
    }
}

async function restoreFile(filePath, backup) {
    if (backup.exists) {
        await fs.writeFile(filePath, backup.content, {
            encoding: "utf8",
            mode: backup.mode || 0o600
        });
    } else {
        await fs.rm(filePath, {
            force: true
        });
    }

    await execFileAsync(
        "netplan",
        ["generate"],
        {
            timeout: GENERATE_TIMEOUT
        }
    );
}

// ==========================================
// VALIDATE CONFIGURATION
// ==========================================

function validateConfig(config) {
    if (!config || typeof config !== "object") {
        throw validationError("Invalid interface configuration.");
    }

    if (typeof config.enabled !== "boolean") {
        throw validationError("Invalid interface enabled state.");
    }

    if (!config.ipv4 || !config.ipv6) {
        throw validationError("IPv4 or IPv6 configuration is missing.");
    }

    const validIPv4 = ["none", "static", "dhcp"];
    const validIPv6 = ["none", "static", "dhcp6"];

    if (!validIPv4.includes(config.ipv4.type)) {
        throw validationError("Invalid IPv4 configuration type.");
    }

    if (!validIPv6.includes(config.ipv6.type)) {
        throw validationError("Invalid IPv6 configuration type.");
    }

    const mtu = Number(config.mtu);

    if (
        !Number.isInteger(mtu) ||
        mtu < 68 ||
        mtu > 65535
    ) {
        throw validationError("Invalid MTU value.");
    }

    if (
        config.macAddress &&
        !/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(config.macAddress)
    ) {
        throw validationError("Invalid MAC address.");
    }

    if (config.ipv4.type === "static") {
        const prefix = Number(config.ipv4.prefix);

        if (
            require("net").isIP(config.ipv4.address) !== 4 ||
            !Number.isInteger(prefix) ||
            prefix < 0 ||
            prefix > 32
        ) {
            throw validationError("Invalid static IPv4 configuration.");
        }

        if (
            config.ipv4.gateway &&
            require("net").isIP(config.ipv4.gateway) !== 4
        ) {
            throw validationError("Invalid IPv4 gateway.");
        }
    }

    if (config.ipv6.type === "static") {
        const prefix = Number(config.ipv6.prefix);

        if (
            require("net").isIP(config.ipv6.address) !== 6 ||
            !Number.isInteger(prefix) ||
            prefix < 0 ||
            prefix > 128
        ) {
            throw validationError("Invalid static IPv6 configuration.");
        }

        if (
            config.ipv6.gateway &&
            require("net").isIP(config.ipv6.gateway) !== 6
        ) {
            throw validationError("Invalid IPv6 gateway.");
        }
    }

    if (typeof config.ipv6.acceptRa !== "boolean") {
        throw validationError("Invalid Router Advertisement setting.");
    }
}

// ==========================================
// BUILD NETPLAN CONFIGURATION
// ==========================================

function buildNetplanConfig(interfaceName, config) {
    validateConfig(config);

    const ethernet = {
        mtu: Number(config.mtu),

        dhcp4: config.ipv4.type === "dhcp",

        dhcp6: config.ipv6.type === "dhcp6",

        "accept-ra": config.ipv6.acceptRa
    };

    // Disable interface.
    if (!config.enabled) {
        ethernet["activation-mode"] = "off";
    }

    // MAC Address.
    if (config.macAddress) {
        ethernet.macaddress = config.macAddress.toLowerCase();
    }

    const addresses = [];
    const routes = [];

    // IPv4 Static.
    if (config.ipv4.type === "static") {
        addresses.push(
            `${config.ipv4.address}/${Number(config.ipv4.prefix)}`
        );

        if (config.ipv4.gateway) {
            routes.push({
                to: "0.0.0.0/0",
                via: config.ipv4.gateway
            });
        }
    }

    // IPv6 Static.
    if (config.ipv6.type === "static") {
        addresses.push(
            `${config.ipv6.address}/${Number(config.ipv6.prefix)}`
        );

        if (config.ipv6.gateway) {
            routes.push({
                to: "::/0",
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

    const document = {
        network: {
            version: 2,
            ethernets: {
                [interfaceName]: ethernet
            }
        }
    };

    return (
        `# Managed by NetWall\n` +
        `# Interface: ${interfaceName}\n` +
        YAML.stringify(document)
    );
}

// ==========================================
// GENERATE NETPLAN
// ==========================================

async function generateNetplan() {
    await execFileAsync(
        "netplan",
        ["generate"],
        {
            timeout: GENERATE_TIMEOUT
        }
    );
}

// ==========================================
// START NETPLAN TRY
// ==========================================

async function applyNetplan(interfaceName) {
    if (pendingApply) {
        throw validationError(
            "Another network configuration is currently being applied.",
            409
        );
    }

    const config = await getInterfaceConfig(interfaceName);

    const yamlContent = buildNetplanConfig(
        interfaceName,
        config
    );

    const filePath = getFilePath(interfaceName);

    await fs.mkdir(NETPLAN_DIR, {
        recursive: true
    });

    const backup = await readFileBackup(filePath);

    // Write new configuration.
    await writeAtomic(filePath, yamlContent);

    try {
        // Validate all Netplan configuration files.
        await generateNetplan();

    } catch (error) {
        await restoreFile(filePath, backup);

        throw new Error(
            `Netplan validation failed: ${error.message}`
        );
    }

    const child = spawn(
        "netplan",
        [
            "try",
            "--timeout",
            String(APPLY_TIMEOUT)
        ],
        {
            stdio: ["ignore", "pipe", "pipe"]
        }
    );

    const state = {
        interfaceName,
        filePath,
        backup,
        child,
        confirmed: false,
        finished: false,
        output: "",
        done: null,
        resolveDone: null
    };

    state.done = new Promise(resolve => {
        state.resolveDone = resolve;
    });

    pendingApply = state;

    child.stdout.on("data", data => {
        state.output += data.toString();
    });

    child.stderr.on("data", data => {
        state.output += data.toString();
    });

    child.on("error", async error => {
        try {
            await restoreFile(filePath, backup);
        } catch (restoreError) {
            console.error("Netplan restore error:", restoreError);
        }

        state.finished = true;

        if (pendingApply === state) {
            pendingApply = null;
        }

        state.resolveDone({
            success: false,
            error: error.message
        });
    });

    child.on("close", async (code, signal) => {
        let result;

        if (state.confirmed && code === 0) {
            result = {
                success: true,
                message: "Network configuration confirmed."
            };

        } else {
            try {
                await restoreFile(filePath, backup);

                result = {
                    success: false,
                    rolledBack: true,
                    message: "Network configuration was rolled back.",
                    exitCode: code,
                    signal
                };

            } catch (error) {
                result = {
                    success: false,
                    rolledBack: false,
                    error: error.message
                };
            }
        }

        state.finished = true;

        if (pendingApply === state) {
            pendingApply = null;
        }

        state.resolveDone(result);
    });

    // Wait until netplan try displays its confirmation prompt.
    const startTime = Date.now();

    while (Date.now() - startTime < 15000) {
        if (state.finished) {
            throw new Error(
                "Netplan try exited before configuration could be confirmed."
            );
        }

        if (
            /changes will revert|press enter|keep these settings/i.test(
                state.output
            )
        ) {
            return {
                success: true,
                pendingConfirmation: true,
                interface: interfaceName,
                timeout: APPLY_TIMEOUT,
                message: "Network configuration is temporarily applied. Confirm or reject it."
            };
        }

        await sleep(200);
    }

    // Do not leave an untracked network operation running.
    if (!state.finished) {
        child.kill("SIGINT");
        await state.done;
    }

    throw new Error(
        "Netplan try did not reach its confirmation stage."
    );
}

// ==========================================
// CONFIRM NETWORK CONFIGURATION
// ==========================================

async function confirmNetplan() {
    const state = pendingApply;

    if (!state || state.finished) {
        throw validationError(
            "No pending network configuration.",
            404
        );
    }

    state.confirmed = true;

    // SIGUSR1 tells Netplan to keep the new configuration.
    state.child.kill("SIGUSR1");

    const result = await state.done;

    if (!result.success) {
        throw new Error(
            result.error || result.message
        );
    }

    return result;
}

// ==========================================
// REJECT NETWORK CONFIGURATION
// ==========================================

async function rejectNetplan() {
    const state = pendingApply;

    if (!state || state.finished) {
        throw validationError(
            "No pending network configuration.",
            404
        );
    }

    // SIGINT tells Netplan to reject the temporary configuration.
    state.child.kill("SIGINT");

    const result = await state.done;

    if (!result.success && !result.rolledBack) {
        throw new Error(
            result.error || "Unable to restore previous configuration."
        );
    }

    return {
        success: true,
        rolledBack: true,
        message: "Previous network configuration restored."
    };
}

// ==========================================
// PENDING STATUS
// ==========================================

function getApplyStatus() {
    if (!pendingApply) {
        return {
            pending: false
        };
    }

    return {
        pending: true,
        interface: pendingApply.interfaceName,
        timeout: APPLY_TIMEOUT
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