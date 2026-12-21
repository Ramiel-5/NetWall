// ==========================================
// DEFINITION
// ==========================================

require("dotenv").config();

const express = require("express");
const app = express();

const PORT = 80;

// ==========================================
// DEPENDENCIES
// ==========================================

const path = require("path");

const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

// ==========================================
// SERVICES
// ==========================================

const {
    applyOutboundNAT
} = require("./services/natApplyService");

const {
    readNatConfig
} = require("./services/natService");

// ==========================================
// ROUTERS
// ==========================================

const dashboardRouter = require("./routes/dashboard");
const routesRouter = require("./routes/routes");
const interfacesRouter = require("./routes/interfaces");
const firewallRouter = require("./routes/firewall");
const arpRouter = require("./routes/arp");
const interfaceConfigRoutes = require("./routes/interfaceConfig");
const natRouter = require("./routes/nat");
const packetCaptureRouter = require("./routes/packetCapture");

// ==========================================
// EXPRESS CONFIGURATION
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
// ROUTES
// ==========================================

const routers = [
    ["/", dashboardRouter],
    ["/routes", routesRouter],
    ["/interfaces", interfacesRouter],
    ["/firewall", firewallRouter],
    ["/interface-config", interfaceConfigRoutes],
    ["/arp", arpRouter],
    ["/nat", natRouter],
    ["/packet-capture", packetCaptureRouter]
];

for (const [route, router] of routers) {

    console.log(`Registering route: ${route}`);

    if (typeof router !== "function") {
        throw new Error(
            `Invalid router at ${route}: ${typeof router}`
        );
    }

    app.use(route, router);
}

// ==========================================
// NETWORK CHECK
// ==========================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function isNetworkReady() {

    try {

        const { stdout } = await execFileAsync(
            "ip",
            ["-j", "-4", "route", "show", "default"]
        );

        const routes = JSON.parse(stdout);

        return routes.some(route =>
            route.dev
        );

    } catch (error) {

        console.error(
            "Unable to check network:",
            error.message
        );

        return false;
    }
}

// ==========================================
// APPLY NAT ON STARTUP
// ==========================================

async function initializeNAT() {

    try {

        const config = await readNatConfig();

        const mode = config.outbound.mode;

        if (mode === "disabled") {

            console.log(
                "Outbound NAT is disabled."
            );

            return;
        }

        console.log(
            `Outbound NAT mode: ${mode}`
        );

        console.log(
            "Waiting for network interfaces..."
        );

        let ready = false;

        for (let attempt = 1; attempt <= 30; attempt++) {

            ready = await isNetworkReady();

            if (ready) {
                break;
            }

            console.log(
                `Network not ready. Retry ${attempt}/30...`
            );

            await sleep(2000);
        }

        if (!ready) {

            console.error(
                "Network is not ready. NAT was not applied."
            );

            return;
        }

        console.log(
            "Network is ready. Applying Outbound NAT..."
        );

        await applyOutboundNAT();

        console.log(
            "Outbound NAT applied successfully."
        );

    } catch (error) {

        console.error(
            "Unable to initialize Outbound NAT:",
            error.message
        );
    }
}

// ==========================================
// START SERVER
// ==========================================

async function startServer() {

    await initializeNAT();

    app.listen(PORT, "0.0.0.0", () => {

        console.log(
            `NetWall running at http://localhost:${PORT}`
        );

    });
}

startServer();