const express = require("express");
const router = express.Router();

const natService = require("../services/natService");
const natApplyService = require("../services/natApplyService");
const interfaceService = require("../services/interfaceService");

// ==========================================
// ERROR HANDLER
// ==========================================

function sendError(res, error) {
    console.error("[NetWall NAT]", error);

    const status =
        error.statusCode ||
        (error.code === "NAT_APPLY_FAILED" ? 500 : 400);

    res.status(status).json({
        success: false,
        error: error.message || "NAT operation failed"
    });
}

// ==========================================
// GET PHYSICAL INTERFACES
// ==========================================

async function getAvailableInterfaces() {
    const interfaces = await interfaceService.getInterfaces();

    return interfaces.map((iface) => ({
        name: iface.name,
        macAddress: iface.macAddress,
        mtu: iface.mtu
    }));
}

// ==========================================
// VALIDATE INTERFACE SELECTIONS
// ==========================================

function validateInterfaceSelections(config, interfaces) {
    const available = new Set(
        interfaces.map((iface) => iface.name)
    );

    if (
        config.wanInterface &&
        !available.has(config.wanInterface)
    ) {
        const error = new Error(
            `WAN interface "${config.wanInterface}" does not exist.`
        );

        error.statusCode = 400;
        throw error;
    }

    const ruleGroups = [
        config.oneToOne || [],
        config.portForward || [],
        config.outbound?.rules || []
    ];

    for (const rules of ruleGroups) {
        for (const rule of rules) {
            if (
                rule.interface &&
                !available.has(rule.interface)
            ) {
                const error = new Error(
                    `Interface "${rule.interface}" does not exist.`
                );

                error.statusCode = 400;
                throw error;
            }
        }
    }
}

// ==========================================
// NAT PAGE
// ==========================================

router.get("/", async (req, res) => {
    try {
        const interfaces = await getAvailableInterfaces();

        res.render("nat", {
            activePage: "nat",
            interfaces
        });
    } catch (error) {
        console.error(
            "[NetWall NAT] Unable to load NAT page:",
            error
        );

        res.status(500).send("Unable to load NAT page");
    }
});

// ==========================================
// GET NAT CONFIGURATION
// ==========================================

router.get("/data", async (req, res) => {
    try {
        const [config, interfaces] = await Promise.all([
            natService.readNatConfig(),
            getAvailableInterfaces()
        ]);

        res.json({
            success: true,
            config,
            interfaces
        });
    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// SAVE NAT CONFIGURATION
// ==========================================

router.put("/data", async (req, res) => {
    try {
        const interfaces = await getAvailableInterfaces();

        const config = natService.normalizeNatConfig(
            req.body
        );

        validateInterfaceSelections(
            config,
            interfaces
        );

        const savedConfig = await natService.saveNatConfig(
            config
        );

        res.json({
            success: true,
            message: "NAT configuration saved.",
            config: savedConfig
        });
    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// APPLY NAT CONFIGURATION
// ==========================================

router.post("/apply", async (req, res) => {
    try {
        const config = await natService.readNatConfig();
        const interfaces = await getAvailableInterfaces();

        validateInterfaceSelections(
            config,
            interfaces
        );

        const result = await natApplyService.applyNat();

        res.json({
            success: true,
            message: result?.message ||
                "NAT configuration applied successfully."
        });
    } catch (error) {
        sendError(res, error);
    }
});

// ==========================================
// RESET NAT CONFIGURATION
// ==========================================

router.post("/reset", async (req, res) => {
    try {
        const config = await natService.resetNatConfig();

        res.json({
            success: true,
            message: "NAT configuration reset.",
            config
        });
    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;