const os = require("os");
const fs = require("fs/promises");
const path = require("path");

const CONFIG_DIR = path.join(__dirname, "..", "data");
const CONFIG_FILE = path.join(CONFIG_DIR, "interfaces.json");

const VALID_ROLES = ["WAN", "LAN", "OPT"];

function getInterfaces() {
    const interfaces = os.networkInterfaces() || {};

    return Object.keys(interfaces).filter(name => {
        const interfaceName = name.toLowerCase();

        return (
            interfaceName !== "lo" &&
            !interfaceName.startsWith("lo") &&
            !interfaceName.includes("loopback")
        );
    });
}

function validationError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

async function readAssignments() {
    try {
        const content = await fs.readFile(CONFIG_FILE, "utf8");
        const data = JSON.parse(content);

        if (!data || !Array.isArray(data.interfaces)) {
            throw new Error("Invalid interfaces configuration");
        }

        return {
            interfaces: data.interfaces.map((item, index) => ({
                id: `LI${index + 1}`,
                role: VALID_ROLES.includes(String(item.role || "").toUpperCase())
                    ? String(item.role).toUpperCase()
                    : "OPT",
                nic: typeof item.nic === "string" ? item.nic : ""
            }))
        };
    } catch (error) {
        if (error.code === "ENOENT") {
            return { interfaces: [] };
        }

        throw error;
    }
}

async function saveAssignments(assignments) {
    if (!Array.isArray(assignments)) {
        throw validationError("Assignments must be an array.");
    }

    const physicalInterfaces = getInterfaces();

    if (assignments.length > physicalInterfaces.length) {
        throw validationError(
            "Logical interfaces cannot exceed physical interfaces."
        );
    }

    const normalized = assignments.map((item, index) => {
        if (!item || typeof item !== "object") {
            throw validationError(`Invalid data for LI${index + 1}.`);
        }

        const nic = typeof item.nic === "string" ? item.nic.trim() : "";
        const role = String(item.role || "").trim().toUpperCase();

        if (!VALID_ROLES.includes(role)) {
            throw validationError(`Invalid role for LI${index + 1}.`);
        }

        if (!nic) {
            throw validationError(`LI${index + 1} has no network port assigned.`);
        }

        if (!physicalInterfaces.includes(nic)) {
            throw validationError(
                `Physical interface ${nic} does not exist.`
            );
        }

        return {
            id: `LI${index + 1}`,
            role,
            nic
        };
    });

    const wanInterfaces = normalized.filter(item => item.role === "WAN");
    const lanInterfaces = normalized.filter(item => item.role === "LAN");

    if (normalized.length > 0 && wanInterfaces.length !== 1) {
        throw validationError("Exactly one WAN interface is required.");
    }

    if (normalized.length > 0 && lanInterfaces.length !== 1) {
        throw validationError("Exactly one LAN interface is required.");
    }

    const usedInterfaces = new Set();

    for (const item of normalized) {
        if (usedInterfaces.has(item.nic)) {
            throw validationError(
                `Physical Interface ${item.nic} is assigned more than once.`
            );
        }

        usedInterfaces.add(item.nic);
    }

    await fs.mkdir(CONFIG_DIR, { recursive: true });

    const data = {
        interfaces: normalized
    };

    const tempFile = `${CONFIG_FILE}.${process.pid}.tmp`;

    try {
        await fs.writeFile(
            tempFile,
            `${JSON.stringify(data, null, 4)}\n`,
            { mode: 0o600 }
        );

        await fs.rename(tempFile, CONFIG_FILE);
    } catch (error) {
        await fs.rm(tempFile, { force: true }).catch(() => {});
        throw error;
    }

    return data;
}

async function getWanInterface() {
    const data = await readAssignments();

    return data.interfaces.find(item =>
        item.role === "WAN" && item.nic
    ) || null;
}

async function getInternalInterfaces() {
    const data = await readAssignments();

    return data.interfaces.filter(item =>
        ["LAN", "OPT"].includes(item.role) && item.nic
    );
}

module.exports = {
    getInterfaces,
    readAssignments,
    saveAssignments,
    getWanInterface,
    getInternalInterfaces,
    VALID_ROLES
};