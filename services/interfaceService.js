const os = require("os");
const fs = require("fs/promises");
const path = require("path");

// ---------------------------------
// CONFIGURATION
// ---------------------------------

const CONFIG_DIR = path.join(__dirname, "..", "data");

const CONFIG_FILE = path.join(CONFIG_DIR, "interfaces.json");

// ---------------------------------
// GET PHYSICAL INTERFACES
// ---------------------------------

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

// ---------------------------------
// READ ASSIGNMENTS
// ---------------------------------

async function readAssignments() {

    try {

        const content = await fs.readFile(CONFIG_FILE, "utf8");

        const data = JSON.parse(content);

        if (!Array.isArray(data.interfaces)) {
            throw new Error("Invalid interfaces configuration");
        }

        return data;

    } catch (error) {

        if (error.code === "ENOENT") {

            return {
                interfaces: []
            };
        }

        throw error;
    }
}

// ---------------------------------
// VALIDATION ERROR
// ---------------------------------

function validationError(message, statusCode = 400) {

    const error = new Error(message);

    error.statusCode = statusCode;

    return error;
}

// ---------------------------------
// SAVE ASSIGNMENTS
// ---------------------------------

async function saveAssignments(assignments) {

    // Get current physical interfaces
    const physicalInterfaces = getInterfaces();

    // Check PI count
    if (assignments.length > physicalInterfaces.length) {

        throw validationError(
            "Logical interfaces cannot exceed physical interfaces."
        );
    }

    // Validate interface data
    const normalizedAssignments = assignments.map((item, index) => {

        if (!item || typeof item.nic !== "string") {

            throw validationError(
                `Invalid data for LI${index + 1}.`
            );
        }

        return {
            id: `LI${index + 1}`,
            nic: item.nic.trim()
        };
    });

    // Check empty network ports
    for (const item of normalizedAssignments) {

        if (!item.nic) {

            throw validationError(
                `${item.id} has no network port assigned.`
            );
        }
    }

    // Check whether selected PI exists
    for (const item of normalizedAssignments) {

        if (!physicalInterfaces.includes(item.nic)) {

            throw validationError(
                `Physical interface ${item.nic} does not exist.`
            );
        }
    }

    // Check duplicate PI
    const usedInterfaces = new Set();

    for (const item of normalizedAssignments) {

        if (usedInterfaces.has(item.nic)) {

            throw validationError(
                `Physical Interface ${item.nic} is assigned to multiple Logical Interfaces.`
            );
        }

        usedInterfaces.add(item.nic);
    }

    // Create configuration directory
    await fs.mkdir(CONFIG_DIR, {
        recursive: true
    });

    // Prepare JSON
    const data = {
        interfaces: normalizedAssignments
    };

    // Write temporary file first
    const tempFile = `${CONFIG_FILE}.tmp`;

    try {

        await fs.writeFile(
            tempFile,
            JSON.stringify(data, null, 4),
            "utf8"
        );

        // Replace configuration atomically
        await fs.rename(tempFile, CONFIG_FILE);

    } catch (error) {

        await fs.unlink(tempFile).catch(() => {});

        throw error;
    }

    return data;
}

// ---------------------------------
// EXPORT
// ---------------------------------

module.exports = {
    getInterfaces,
    readAssignments,
    saveAssignments
};