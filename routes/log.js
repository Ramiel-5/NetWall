const express = require("express");

const {
    getOverviewLogs,
    getFirewallLogs,
    getSystemLogs
} = require("../services/logService");

const {
    getInterfaces
} = require("../services/interfaceService");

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
        protocol: query.protocol,
        rule: query.rule,

        severity: query.severity,
        unit: query.unit
    };

}

function asyncHandler(handler) {

    return (req, res, next) => {

        Promise.resolve(
            handler(req, res, next)
        ).catch(next);

    };

}

// ==================================================
// LOG PAGE
// ==================================================

router.get(
    "/",
    asyncHandler(async (req, res) => {

        const interfaces = await getInterfaces();

        res.render("log", {
            activePage: "log",
            interfaces
        });

    })
);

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

    console.error(
        "[LOG ROUTER]",
        error
    );

    if (res.headersSent) {
        return next(error);
    }

    res.status(error.statusCode || 500).json({

        success: false,

        message:
            error.message ||
            "Unable to retrieve logs."

    });

});

// ==================================================
// EXPORT
// ==================================================

module.exports = router;