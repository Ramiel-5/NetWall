const express = require("express");
const router = express.Router();

const {
    getInterfaceConfig,
    saveInterfaceConfig,
    applyNetplan
} = require("../services/interfaceConfigService");

const { readAssignments } = require("../services/interfaceService");

// --------------------------------------------------
// Helpers
// --------------------------------------------------

async function getAssignments() {
    const data = await readAssignments();

    const assignments = Array.isArray(data)
        ? data
        : data?.interfaces;

    if (!Array.isArray(assignments)) {
        throw new Error("Invalid interface assignments");
    }

    return assignments;
}

// --------------------------------------------------
// Get interface configuration API
// --------------------------------------------------

router.get("/api/:id", async (req, res) => {
    try {
        const config = await getInterfaceConfig(req.params.id);

        res.json({
            success: true,
            config
        });

    } catch (error) {
        console.error("Get interface config error:", error);

        res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

// --------------------------------------------------
// Save and Apply API
// --------------------------------------------------

router.put("/api/:id", async (req, res) => {
    try {
        const id = req.params.id;

        // Save YAML
        const saved = await saveInterfaceConfig(id, req.body);

        // Apply Netplan
        const applied = await applyNetplan();

        res.json({
            success: true,
            message: "Configuration saved and applied successfully",
            saved,
            applied
        });

    } catch (error) {
        console.error("Save and apply error:", error);

        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// --------------------------------------------------
// Interface configuration page
// --------------------------------------------------

router.get("/:id", async (req, res) => {
    try {
        const id = req.params.id;
        const assignments = await getAssignments();

        const interfaceItem = assignments.find(
            item => item.id === id
        );

        if (!interfaceItem) {
            return res.status(404).send("Interface not found");
        }

        res.render("interface-config", {
            activePage: "interfaces",
            interfaces: assignments.filter(item => item.nic),
            interfaceItem
        });

    } catch (error) {
        console.error("Render interface config error:", error);

        res.status(500).send(error.message);
    }
});

module.exports = router;