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

router.get("/", async (req, res) => {
    try {
        res.render("nat", {
            activePage: "nat"
        });
    } catch (error) {
        console.error("Unable to load NAT page:", error);
        res.status(500).send("Unable to load NAT page");
    }
});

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

router.put("/outbound/mode", async (req, res) => {
    try {
        const config = await natService.setOutboundMode(
            req.body.mode
        );

        res.json({
            success: true,
            message: "Outbound NAT mode saved.",
            config
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.post("/outbound/rules", async (req, res) => {
    try {
        const rule = await natService.addOutboundRule(req.body);

        res.status(201).json({
            success: true,
            message: "Outbound NAT rule added.",
            rule
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.put("/outbound/rules/:id", async (req, res) => {
    try {
        const rule = await natService.updateOutboundRule(
            req.params.id,
            req.body
        );

        res.json({
            success: true,
            message: "Outbound NAT rule updated.",
            rule
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.delete("/outbound/rules/:id", async (req, res) => {
    try {
        await natService.deleteOutboundRule(req.params.id);

        res.json({
            success: true,
            message: "Outbound NAT rule deleted."
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.patch("/outbound/rules/:id/toggle", async (req, res) => {
    try {
        const rule = await natService.toggleOutboundRule(
            req.params.id
        );

        res.json({
            success: true,
            message: "Outbound NAT rule status updated.",
            rule
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.post("/apply", async (req, res) => {
    try {
        const result = await applyOutboundNAT();

        res.json({
            success: true,
            message: result.message
        });
    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;
