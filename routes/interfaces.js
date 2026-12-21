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
// HELPERS
// ==========================================

async function getPhysicalInterfaces() {
    const interfaces = await getInterfaces();

    return interfaces.map(item =>
        typeof item === "string" ? item : item.name
    ).filter(Boolean);
}

function sendError(res, error) {
    console.error("[Interfaces]", error);

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Internal server error"
    });
}

// ==========================================
// MAIN PAGE
// GET /interfaces
// ==========================================

router.get("/", async (req, res) => {
    try {
        const physicalInterfaces = await getPhysicalInterfaces();

        const selectedInterface = physicalInterfaces[0] || null;

        const config = selectedInterface
            ? await getInterfaceConfig(selectedInterface)
            : null;

        res.render("interface", {
            activePage: "interfaces",
            interfaces: physicalInterfaces,
            selectedInterface,
            config
        });

    } catch (error) {
        console.error("[Interfaces Page]", error);

        res.status(500).send(
            "Unable to load Interfaces page."
        );
    }
});

// ==========================================
// LIST INTERFACES
// GET /interfaces/api
// ==========================================

router.get("/api", async (req, res) => {
    try {
        const interfaces = await getPhysicalInterfaces();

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
// GET /interfaces/api/apply/status
// ==========================================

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

// ==========================================
// CONFIRM APPLY
// POST /interfaces/api/apply/confirm
// ==========================================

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

// ==========================================
// REJECT APPLY
// POST /interfaces/api/apply/reject
// ==========================================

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

// ==========================================
// GET INTERFACE CONFIG
// GET /interfaces/api/:name
// ==========================================

router.get("/api/:name", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaces();

        if (!interfaces.includes(name)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found."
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

// ==========================================
// SAVE PENDING CONFIG
// PUT /interfaces/api/:name
// ==========================================

router.put("/api/:name", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaces();

        if (!interfaces.includes(name)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found."
            });
        }

        const config = await saveInterfaceConfig(
            name,
            req.body
        );

        res.json({
            success: true,
            message: "Interface configuration saved.",
            config
        });

    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// APPLY CONFIG
// POST /interfaces/api/:name/apply
// ==========================================

router.post("/api/:name/apply", async (req, res) => {
    try {
        const { name } = req.params;

        const interfaces = await getPhysicalInterfaces();

        if (!interfaces.includes(name)) {
            return res.status(404).json({
                success: false,
                message: "Physical interface not found."
            });
        }

        if (req.body.confirmed !== true) {
            return res.status(400).json({
                success: false,
                message: "Apply confirmation is required."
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