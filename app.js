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

const session = require("express-session");
const SQLiteStore = require("better-sqlite3-session-store")(session);
const Database = require("better-sqlite3");

const os = require("os");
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
    requireAuth
} = require("./services/authLoginService");

const {
    readNatConfig
} = require("./services/natService");

const {
    readAssignments
} = require("./services/interfaceService");

// ==========================================
// DATABASE
// ==========================================

const dbPath = path.join(__dirname, "database", "users.db");

const db = new Database(dbPath);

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
const authRouter = require("./routes/auth");
const packetCaptureRouter = require("./routes/packetCapture");
// ==========================================
// EXPRESS CONFIGURATION
// ==========================================

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use(express.static(path.join(__dirname, "src")));

// ==========================================
// SESSION CONFIGURATION
// ==========================================

const sessionSecret = process.env.SESSION_SECRET;

if (!sessionSecret) {
    throw new Error(
        "SESSION_SECRET is not configured. Set it before starting NetWall."
    );
}

app.use(session({
    store: new SQLiteStore({
        client: db,
        expired: {
            clear: true,
            intervalMs: 15 * 60 * 1000
        }
    }),

    secret: sessionSecret,

    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 30 * 60 * 1000
    }
}));

// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

// Login and Logout do not require authentication.
app.use("/", authRouter);

// ==========================================
// PROTECTED ROUTES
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

    console.log(`Checking route: ${route}`);

    if (typeof requireAuth !== "function") {
        throw new Error("requireAuth is not a function");
    }

    if (typeof router !== "function") {
        throw new Error(
            `Invalid router at ${route}: ${typeof router}`
        );
    }

    app.use(route, requireAuth, router);
}

// ==========================================
// NETWORK CHECK
// ==========================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function isNetworkReady() {

    const assignments = await readAssignments();

    const interfaces = assignments.interfaces || [];

    const internalInterfaces = interfaces.filter(
        item =>
            ["LAN", "OPT"].includes(item.role) &&
            item.nic
    );

    if (internalInterfaces.length === 0) {
        return false;
    }

    for (const item of internalInterfaces) {

        try {

            const { stdout } = await execFileAsync(
                "ip",
                ["-j", "-4", "address", "show", "dev", item.nic]
            );

            const result = JSON.parse(stdout);

            const hasIPv4 = result.some(iface =>
                (iface.addr_info || []).some(address =>
                    address.family === "inet" &&
                    address.scope === "global" &&
                    address.local &&
                    !address.local.startsWith("169.254.")
                )
            );

            if (!hasIPv4) {
                return false;
            }

        } catch (error) {

            console.error(
                `Unable to check interface ${item.nic}:`,
                error.message
            );

            return false;
        }
    }

    return true;
}

// ==========================================
// APPLY NAT ON STARTUP
// ==========================================

async function initializeNAT() {

    try {

        const config = await readNatConfig();

        const mode = config.outbound.mode;

        if (mode === "disabled") {

            console.log("Outbound NAT is disabled.");

            return;
        }

        console.log(`Outbound NAT mode: ${mode}`);
        console.log("Waiting for network interfaces...");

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
                "Network interfaces are not ready. NAT was not applied."
            );

            return;
        }

        console.log("Network is ready. Applying Outbound NAT...");

        await applyOutboundNAT();

        console.log("Outbound NAT applied successfully.");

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