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

    const page = Math.max(
        1,
        parseInt(query.page, 10) || 1
    );

    const limit = Math.min(
        2000,
        Math.max(
            1,
            parseInt(query.limit, 10) || 100
        )
    );

    return {
        page,
        limit,

        search: query.search || "",

        interface: query.interface || "",
        action: query.action || "",
        protocol: query.protocol || "",
        rule: query.rule || "",

        severity: query.severity || "",
        unit: query.unit || ""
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
// RESPONSE HELPER
// ==================================================

function sendLogResponse(res, result, options) {

    // Hỗ trợ cả kết quả dạng array cũ và object phân trang mới.
    if (Array.isArray(result)) {

        return res.json({
            success: true,
            logs: result,
            page: options.page,
            limit: options.limit,
            total: result.length,
            totalPages: Math.max(
                1,
                Math.ceil(result.length / options.limit)
            )
        });

    }

    const logs = Array.isArray(result?.logs)
        ? result.logs
        : [];

    const total = Number(result?.total) || 0;

    res.json({
        success: true,
        logs,
        page: Number(result?.page) || options.page,
        limit: Number(result?.limit) || options.limit,
        total,
        totalPages: Number(result?.totalPages) ||
            Math.max(1, Math.ceil(total / options.limit))
    });

}

// ==================================================
// OVERVIEW API
// ==================================================

router.get(
    "/api/overview",

    asyncHandler(async (req, res) => {

        const options = getOptions(req.query);

        const result = await getOverviewLogs(options);

        sendLogResponse(res, result, options);

    })
);

// ==================================================
// FIREWALL LOG API
// ==================================================

router.get(
    "/api/firewall",

    asyncHandler(async (req, res) => {

        const options = getOptions(req.query);

        const result = await getFirewallLogs(options);

        sendLogResponse(res, result, options);

    })
);

// ==================================================
// SYSTEM LOG API
// ==================================================

router.get(
    "/api/system",

    asyncHandler(async (req, res) => {

        const options = getOptions(req.query);

        const result = await getSystemLogs(options);

        sendLogResponse(res, result, options);

    })
);

// ==================================================
// ERROR HANDLER
// ==================================================

router.use((error, req, res, next) => {

    console.error("[LOG ROUTER]", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to retrieve logs."
    });

});

// ==================================================
// EXPORT
// ==================================================

module.exports = router;