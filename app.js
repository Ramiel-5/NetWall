// ==========================================
// ENVIRONMENT
// ==========================================


const express = require("express");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

// ==========================================
// APPLICATION
// ==========================================

const app = express();

const PORT = 80;
const HOST = "0.0.0.0";

// ==========================================
// ROUTERS
// ==========================================

const dashboardRouter = require("./routes/dashboard");
const routesRouter = require("./routes/routes");
const interfacesRouter = require("./routes/interfaces");
const firewallRouter = require("./routes/firewall");
const arpRouter = require("./routes/arp");
const natRouter = require("./routes/nat");
const logRouter = require("./routes/log");

// ==========================================
// SERVICES
// ==========================================

const {
    startLogService,
    stopLogService
} = require("./services/logService");


// ==========================================
// MIDDLEWARE
// ==========================================

app.set("view engine", "ejs");

app.set(
    "views",
    path.join(__dirname, "views")
);

app.use(express.json());

app.use(
    express.urlencoded({
        extended: false
    })
);

app.use(
    express.static(
        path.join(__dirname, "src")
    )
);

// ==========================================
// ROUTER REGISTRATION
// ==========================================

const routers = [
    ["/", dashboardRouter],
    ["/routes", routesRouter],
    ["/interfaces", interfacesRouter],
    ["/firewall", firewallRouter],
    ["/arp", arpRouter],
    ["/nat", natRouter],
    ["/log", logRouter]
];

for (const [route, router] of routers) {

    if (typeof router !== "function") {

        throw new Error(
            `Invalid router at ${route}: ${typeof router}`
        );

    }

    app.use(route, router);

}

// ==========================================
// NAT INITIALIZATION
// ==========================================

async function waitForDefaultRoute() {

    const MAX_RETRIES = 30;
    const RETRY_DELAY = 2000;

    console.log("Waiting for default IPv4 route...");

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {

        try {

            const { stdout } = await execFileAsync(
                "ip",
                ["-j", "-4", "route", "show", "default"]
            );

            const routes = JSON.parse(stdout);

            const defaultRoute = routes.find(
                route => route.dev
            );

            if (defaultRoute) {

                console.log(
                    `Default route detected: ${defaultRoute.dev}`
                );

                return true;

            }

        } catch (error) {

            console.error(
                "Default route check failed:",
                error.message
            );

        }

        console.log(
            `Waiting for network... (${attempt}/${MAX_RETRIES})`
        );

        await new Promise(resolve =>
            setTimeout(resolve, RETRY_DELAY)
        );

    }

    return false;

}

async function initializeNAT() {

    console.log("----------------------------------");
    console.log("Initializing NAT...");
    console.log("----------------------------------");

    try {

        // Read NAT configuration

        const config = await readNatConfig();

        if (
            !config ||
            !config.outbound ||
            config.outbound.mode === "disabled"
        ) {

            console.log("Outbound NAT is disabled.");

            return;

        }

        console.log(
            `Outbound NAT mode: ${config.outbound.mode}`
        );

        // Wait for network readiness

        const networkReady = await waitForDefaultRoute();

        if (!networkReady) {

            console.error(
                "NAT initialization skipped: Default route unavailable."
            );

            return;

        }

        // Apply NAT configuration

        console.log("Applying NAT configuration...");

        await applyOutboundNAT();

        console.log("NAT applied successfully.");

    } catch (error) {

        console.error(
            "[NAT INITIALIZATION ERROR]",
            error
        );

        // Do not prevent NetWall from starting
        // if NAT initialization fails.

    }

}

// ==========================================
// 404 HANDLER
// ==========================================

app.use((req, res) => {

    res.status(404).send("404 - Page Not Found");

});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use((error, req, res, next) => {

    console.error("[NETWALL ERROR]", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Internal Server Error"
    });

});

// ==========================================
// SERVER
// ==========================================

let server = null;
let shuttingDown = false;

// ==========================================
// SHUTDOWN
// ==========================================

async function shutdown(signal) {

    if (shuttingDown) return;

    shuttingDown = true;

    console.log(`${signal} received.`);
    console.log("Stopping NetWall...");

    try {

        // Stop accepting new HTTP connections

        if (server) {

            await new Promise(resolve => {
                server.close(resolve);
            });

        }

        // Stop log collectors

        await stopLogService();

        console.log("NetWall stopped successfully.");

        process.exit(0);

    } catch (error) {

        console.error(
            "Error while shutting down NetWall:",
            error
        );

        process.exit(1);

    }

}

// ==========================================
// START SERVER
// ==========================================

async function startServer() {

    try {

        console.log("Starting NetWall...");

       

        await startLogService();

        console.log("Log Service initialized.");



  

        server = app.listen(PORT, HOST, () => {

            console.log("----------------------------------");
            console.log("NetWall started successfully.");
            console.log(`Address: http://${HOST}:${PORT}`);
            console.log("Authentication: Disabled");
            console.log("Log Service: Running");
            console.log("----------------------------------");

        });

        server.on("error", async error => {

            console.error(
                "[HTTP SERVER ERROR]",
                error
            );

            await shutdown("SERVER_ERROR");

        });

    } catch (error) {

        console.error(
            "Failed to start NetWall:",
            error
        );

        try {

            await stopLogService();

        } catch (stopError) {

            console.error(stopError);

        }

        process.exit(1);

    }

}

// ==========================================
// PROCESS SIGNALS
// ==========================================

process.on("SIGINT", () => {
    shutdown("SIGINT");
});

process.on("SIGTERM", () => {
    shutdown("SIGTERM");
});

// ==========================================
// START APPLICATION
// ==========================================

startServer();