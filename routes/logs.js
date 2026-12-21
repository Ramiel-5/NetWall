const express = require("express");

const {
    getOverviewLogs,
    getFirewallLogs,
    getSystemLogs
} = require("../services/logService");

const router = express.Router();

// ==================================================
// HELPERS
// ==================================================

function getOptions(query) {
    return {
        limit: query.limit,
        search: query.search,
        interface: query.interface,
        action: query.action,
        severity: query.severity,
        unit: query.unit
    };
}

function asyncHandler(handler) {
    return (req, res, next) => {
        Promise.resolve(handler(req, res, next))
            .catch(next);
    };
}

// ==================================================
// LOG PAGE
// ==================================================

router.get("/", (req, res) => {
    res.render("log", {
        activePage: "log"
    });
});

// ==================================================
// OVERVIEW API
// ==================================================

router.get(
    "/api/overview",
    asyncHandler(async (req, res) => {
        const logs = await getOverviewLogs(
            getOptions(req.query)
        );

        res.json({
            success: true,
            logs
        });
    })
);

// ==================================================
// FIREWALL LOG API
// ==================================================

router.get(
    "/api/firewall",
    asyncHandler(async (req, res) => {
        const logs = await getFirewallLogs(
            getOptions(req.query)
        );

        res.json({
            success: true,
            logs
        });
    })
);

// ==================================================
// SYSTEM LOG API
// ==================================================

router.get(
    "/api/system",
    asyncHandler(async (req, res) => {
        const logs = await getSystemLogs(
            getOptions(req.query)
        );

        res.json({
            success: true,
            logs
        });
    })
);

// ==================================================
// ERROR HANDLER
// ==================================================

router.use((error, req, res, next) => {
    console.error("[LOG ROUTER]", error);

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to retrieve logs."
    });
});

module.exports = router;