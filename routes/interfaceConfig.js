const express = require("express");
const router = express.Router();

const {
    getInterfaces,
    getInterfaceConfig,
    saveInterfaceConfig
} = require("../services/interfaceService");

const {
    applyNetplan,
    confirmNetplan,
    rejectNetplan,
    getApplyStatus
} = require("../services/interfaceConfigService");

// ==========================================
// ERROR HANDLER
// ==========================================

function sendError(res, error) {
    console.error("Interface Configuration Error:", error);

    return res.status(error.statusCode || 500).json({
        success: false,
        error: error.message
    });
}

// ==========================================
// GET PHYSICAL INTERFACES
// ==========================================

router.get("/api", async (req, res) => {
    try {
        const interfaces = await getInterfaces();

        res.json({
            success: true,
            interfaces
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// APPLY STATUS
// ==========================================

router.get("/api/apply/status", (req, res) => {
    res.json({
        success: true,
        ...getApplyStatus()
    });
});

// ==========================================
// CONFIRM APPLY
// ==========================================

router.post("/api/apply/confirm", async (req, res) => {
    try {
        const result = await confirmNetplan();

        res.json({
            success: true,
            message: "Network configuration confirmed.",
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// REJECT APPLY / ROLLBACK
// ==========================================

router.post("/api/apply/reject", async (req, res) => {
    try {
        const result = await rejectNetplan();

        res.json({
            success: true,
            message: "Previous network configuration restored.",
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// GET INTERFACE CONFIGURATION
// ==========================================

router.get("/api/:name", async (req, res) => {
    try {
        const interfaceName = req.params.name;

        const config = await getInterfaceConfig(interfaceName);

        res.json({
            success: true,
            interface: interfaceName,
            config
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// SAVE INTERFACE CONFIGURATION
// ==========================================

router.put("/api/:name", async (req, res) => {
    try {
        const interfaceName = req.params.name;

        const saved = await saveInterfaceConfig(
            interfaceName,
            req.body
        );

        res.json({
            success: true,
            message: "Interface configuration saved successfully.",
            interface: interfaceName,
            config: saved
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// APPLY INTERFACE CONFIGURATION
// ==========================================

router.post("/api/:name/apply", async (req, res) => {
    try {
        const interfaceName = req.params.name;

        // First confirmation from the Apply confirmation form.
        if (req.body.confirmed !== true) {
            return res.status(400).json({
                success: false,
                error: "Confirmation is required before applying network configuration."
            });
        }

        // Ensure the interface exists and configuration can be read.
        await getInterfaceConfig(interfaceName);

        const result = await applyNetplan(interfaceName);

        res.json({
            success: true,
            interface: interfaceName,
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// RENDER INTERFACE CONFIGURATION PAGE
// ==========================================

router.get("/:name", async (req, res) => {
    try {
        const interfaceName = req.params.name;

        const interfaces = await getInterfaces();

        const interfaceItem = interfaces.find(
            item => item.name === interfaceName
        );

        if (!interfaceItem) {
            return res.status(404).send(
                "Network interface not found."
            );
        }

        const config = await getInterfaceConfig(interfaceName);

        res.render("interface-config", {
            activePage: "interfaces",
            interfaces,
            interfaceItem,
            config
        });

    } catch (error) {
        console.error(
            "Render interface configuration error:",
            error
        );

        res.status(error.statusCode || 500).send(error.message);
    }
});

module.exports = router;