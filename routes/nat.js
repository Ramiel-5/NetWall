const express = require("express");
const router = express.Router();

const natService = require("../services/natService");
const { applyOutboundNAT } = require("../services/natApplyService");

function sendError(res, error) {
    console.error("NAT error:", error);

    const status =
        error.code === "NAT_APPLY_FAILED" ? 500 :
        /not found/i.test(error.message) ? 404 :
        error.statusCode || 400;

    res.status(status).json({
        success: false,
        error: error.message || "NAT operation failed"
    });
}

// ------------------------------------------
// NAT PAGE
// ------------------------------------------

router.get("/", (req, res) => {
    res.render("nat", {
        activePage: "nat"
    });
});

// ------------------------------------------
// GET CONFIGURATION
// ------------------------------------------

router.get("/data", async (req, res) => {
    try {
        const config = await natService.getNatConfig();

        res.json({
            success: true,
            config
        });
    } catch (error) {
        sendError(res, error);
    }
});

// ------------------------------------------
// APPLY CONFIGURATION
// ------------------------------------------

router.post("/apply", async (req, res) => {
    let previousConfig;

    try {
        // Read current configuration for rollback.
        previousConfig = await natService.readNatConfig();

        // Validate and save the new configuration.
        const config = await natService.saveFullNatConfig(req.body);

        try {
            // Apply the new configuration to nftables.
            const result = await applyOutboundNAT();

            return res.json({
                success: true,
                message: result.message || "Outbound NAT applied successfully.",
                config
            });

        } catch (applyError) {
            // Restore previous configuration if applying fails.
            await natService.saveNatConfig(previousConfig);

            throw applyError;
        }

    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;