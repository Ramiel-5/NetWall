const express = require("express");
const router = express.Router();

const {
    getFirewallState,
    saveRules,
    applyNftRules
} = require("../services/firewallService");

const {
    getInterfaces
} = require("../services/interfaceService");

// --------------------------------------------------
// Firewall page
// --------------------------------------------------

router.get("/", async (req, res) => {
    try {
        const interfaces = await getInterfaces();

        res.render("firewall", {
            activePage: "firewall",
            interfaces
        });
    } catch (error) {
        console.error("Firewall page error:", error);
        res.status(500).send("Unable to load Firewall page.");
    }
});

// --------------------------------------------------
// Get firewall rules and counters
// --------------------------------------------------

router.get("/api", async (req, res) => {
    try {
        const data = await getFirewallState();

        res.set("Cache-Control", "no-store");

        res.json({
            success: true,
            data
        });
    } catch (error) {
        console.error("Firewall API error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

// --------------------------------------------------
// Save rules for tab
// --------------------------------------------------

router.put("/api/:tab", async (req, res) => {
    try {
        const tab = req.params.tab;
        const rules = req.body.rules;

        const saved = await saveRules(tab, rules);

        res.json({
            success: true,
            message: "Firewall rules saved.",
            rules: saved
        });
    } catch (error) {
        console.error("Firewall save error:", error);

        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message
        });
    }
});

// --------------------------------------------------
// Apply nftables rules
// --------------------------------------------------

router.post("/api/apply", async (req, res) => {
    try {
        const result = await applyNftRules();

        res.json(result);
    } catch (error) {
        console.error("Firewall apply error:", error);

        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

module.exports = router;