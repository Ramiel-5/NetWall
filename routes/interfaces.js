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

// --------------------------------------------------
// Helpers
// --------------------------------------------------

async function getPhysicalInterfaceNames() {
    const result = await getInterfaces();

    if (!Array.isArray(result)) {
        return [];
    }

    return result
        .map(item => {
            if (typeof item === "string") {
                return item;
            }

            return item?.name || item?.interface || item?.device;
        })
        .filter(Boolean);
}

function isValidInterfaceName(name, interfaces) {
    return interfaces.includes(name);
}

function sendError(res, error) {
    console.error("[Interface Route]", error);

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Internal server error"
    });
}

// --------------------------------------------------
// Main Interfaces Page
// GET /interfaces
// --------------------------------------------------

router.get("/", async (req, res) => {
    try {
        const interfaces = await getPhysicalInterfaceNames();

        const selectedInterface = interfaces[0] || null;

        let config = null;

        if (selectedInterface) {
            config = await getInterfaceConfig(selectedInterface);
        }

        res.render("interface", {
            activePage: "interfaces",
            interfaces,
            selectedInterface,
            config
        });

    } catch (error) {
        console.error("Failed to render Interfaces page:", error);

        res.status(500).send("Unable to load Interfaces page");
    }
});

// --------------------------------------------------
// API: List Physical Interfaces
// GET /interfaces/api
// --------------------------------------------------

router.get("/api", async (req, res) => {
    try {
        const interfaces = await getPhysicalInterfaceNames();

        res.json({
            success: true,
            interfaces
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Apply Status
// GET /interfaces/api/apply/status
// --------------------------------------------------

router.get("/api/apply/status", (req, res) => {
    try {
        res.json({
            success: true,
            status: getApplyStatus()
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Confirm Netplan Apply
// POST /interfaces/api/apply/confirm
// --------------------------------------------------

router.post("/api/apply/confirm", async (req, res) => {
    try {
        const result = await confirmNetplan();

        res.json({
            success: true,
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Reject Netplan Apply
// POST /interfaces/api/apply/reject
// --------------------------------------------------

router.post("/api/apply/reject", async (req, res) => {
    try {
        const result = await rejectNetplan();

        res.json({
            success: true,
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Get Interface Configuration
// GET /interfaces/api/:name
// --------------------------------------------------

router.get("/api/:name", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaceNames();

        if (!isValidInterfaceName(name, interfaces)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found"
            });
        }

        const config = await getInterfaceConfig(name);

        res.json({
            success: true,
            interface: name,
            config
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Save Interface Configuration
// PUT /interfaces/api/:name
// --------------------------------------------------

router.put("/api/:name", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaceNames();

        if (!isValidInterfaceName(name, interfaces)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found"
            });
        }

        await saveInterfaceConfig(name, req.body);

        res.json({
            success: true,
            message: "Interface configuration saved"
        });

    } catch (error) {
        sendError(res, error);
    }
});

// --------------------------------------------------
// API: Apply Interface Configuration
// POST /interfaces/api/:name/apply
// --------------------------------------------------

router.post("/api/:name/apply", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaceNames();

        if (!isValidInterfaceName(name, interfaces)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found"
            });
        }

        if (req.body.confirmed !== true) {
            return res.status(400).json({
                success: false,
                message: "Apply confirmation is required"
            });
        }

        const result = await applyNetplan(name);

        res.json({
            success: true,
            result
        });

    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;